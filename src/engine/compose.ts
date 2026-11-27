import {
  drawnOver,
  heldAmong,
  poseFor,
  onNearArm,
  type PartPick,
  renderActor,
  renderArchery,
  renderShadow,
  renderSoil,
  sideOf,
  SHADOW_DEFS,
} from './actor.js';
import { DAYLIGHT, type Light } from './shade.js';
import { swayLayer } from './sway.js';
import {
  castLights,
  CAST_DEFS,
  type CastLight,
  castShadowSvg,
  shadowFloor,
  throwOf,
} from './cast.js';
import { applySprings } from './springs.js';
import {
  impactsAt,
  overForeground,
  renderImpacts,
  renderPrints,
  renderWake,
  wakeAt,
} from './impact.js';
import { bubbleSvg, wrapText, textWidth } from './bubble.js';
import { bubblePlace, bubbleSpec } from './place.js';
import { needsShaping, shapedText } from './glyphs.js';
import { clamp01, easeInOut } from './easing.js';
import { cullOffFrame, IDENTITY, type Affine } from './cull.js';
import { escapeXml, liftGroups, n, scopeIds } from './svg.js';
import { defaultGround, isPortrait, safeInsets, uiScale } from './format.js';
import { floorY, resolveFrame, turnBy, verseRows, verseTop, type FrameState } from './timeline.js';
import type { Character, Project, Scene, Shot, StillFile, View, Weather } from './types.js';
import {
  effectsSvg,
  fireLights,
  standingEffects,
  type EffectLayer,
  type FireLight,
} from './effects.js';
import { airOf, hazeAt, type Air } from './depth.js';
import { middleY } from './area.js';
import type { Pose } from './motion.js';
import { rigOf } from './rigs.js';
import type { ActorState } from './timeline.js';
import { flashFilter, mix, weatherAt, weatherView, type Span } from './weather.js';

export interface ComposeOptions {
  /** Draw anchor markers and actor feet points. */
  debug?: boolean;
  /** Leave out the words: speech bubbles and captions (a banner sets its own). */
  quiet?: boolean;
  /**
   * A shot's sketch at an instant, as the href of a picture the frame's size (render/
   * sketch.ts runs the code; the engine never does), and whether it is drawn in screen
   * space, the camera already applied. Without it a sketch draws nothing.
   */
  canvas?: (shot: Shot, t: number) => { href: string; screen: boolean } | undefined;
}

/**
 * Where a still's picture is: its file, with its version so a repainted picture is not
 * taken from a cache, under a host that never resolves. render/sketch.ts reads the file for
 * resvg; the engine never does. (resvg loads a file:// href itself, and quietly draws
 * nothing when it cannot.)
 */
export const STILL_HOST = 'https://still.talekit.invalid';
export const stillHref = (f: StillFile): string =>
  `${STILL_HOST}${encodeURI(f.file)}?v=${f.version}`;

/** How fast the far and near layers move with the camera, the stage being 1. */
export const PARALLAX = { far: 0.5, near: 1.4 };
/** Past this zoom the frame's edges darken, more as it closes in, to hold the eye. */
const VIGNETTE_FROM = 1.3;
const VIGNETTE_FULL = 1.9;

const FRAME_DEFS =
  SHADOW_DEFS +
  CAST_DEFS +
  "<radialGradient id='tk-vignette' cx='0.5' cy='0.5' r='0.72'>" +
  "<stop offset='0.55' stop-color='#000' stop-opacity='0'/>" +
  "<stop offset='1' stop-color='#000' stop-opacity='0.5'/></radialGradient>";

/**
 * The camera as seen from a layer at depth factor `p`: the stage is 1 and moves with the
 * camera exactly, 0 does not move at all. Zoom scales geometrically (zoom^p), so a far
 * layer behind a clamped stage view always covers the frame too.
 */
export function layerTransform(c: View, W: number, H: number, p: number): string {
  const zoom = Math.pow(c.zoom, p);
  const x = W / 2 + p * (c.x - W / 2);
  const y = H / 2 + p * (c.y - H / 2);
  return `translate(${W / 2} ${H / 2}) scale(${n(zoom)}) translate(${n(-x)} ${n(-y)})`;
}

function captionSvg(
  text: string,
  style: 'title' | 'narration',
  opacity: number,
  slide: number,
  W: number,
  H: number,
  font: string,
  k: number,
  top = false
): string {
  const fontSize = (style === 'title' ? 54 : 28) * k;
  const lineHeight = fontSize * 1.25;
  // Clear of a reel app's overlays, equal on both sides. A reel's narration goes at the top
  // (above the app's caption it would sit on the cast's feet); a film's only when at the
  // bottom it would cover faces (narrationBox).
  const safe = safeInsets({ width: W, height: H });
  const side = Math.max(safe.left, safe.right);
  const lines = wrapText(text, Math.min(W * 0.8, W - 2 * side), fontSize, true);
  const blockH = lines.length * lineHeight;
  const cy =
    style === 'title'
      ? (safe.top + H - safe.bottom) / 2
      : isPortrait({ width: W, height: H })
        ? safe.top + 20 * k + blockH / 2
        : top
          ? 28 * k + blockH / 2
          : H - 28 * k - blockH / 2;
  const w = Math.max(...lines.map((l) => textWidth(l, fontSize, true))) + 40 * k;
  const bg =
    style === 'narration'
      ? `<rect x='${n(W / 2 - w / 2)}' y='${n(cy - blockH / 2 - 10 * k)}' width='${n(w)}' height='${n(blockH + 20 * k)}' rx='${12 * k}' fill='#000' fill-opacity='0.55'/>`
      : '';
  const fill = '#fff';
  const stroke =
    style === 'title'
      ? ` stroke='#222' stroke-width='${n(fontSize * 0.08)}' paint-order='stroke'`
      : '';
  const texts = lines
    .map((l, i) => {
      const y = cy - blockH / 2 + lineHeight * (i + 0.8);
      return needsShaping(l)
        ? shapedText(l, {
            x: W / 2,
            y,
            fontSize,
            fill,
            bold: true,
            stroke: style === 'title' ? { color: '#222', width: fontSize * 0.08 } : undefined,
          })
        : `<text x='${W / 2}' y='${n(y)}' text-anchor='middle' font-family="${escapeXml(font)}" font-size='${fontSize}' font-weight='bold' fill='${fill}'${stroke}>${escapeXml(l)}</text>`;
    })
    .join('');
  // Narration rises into place from just below; a title drifts up less.
  const dy = slide * (style === 'title' ? 10 : 18) * k;
  const tf = dy ? ` transform='translate(0 ${n(dy)})'` : '';
  return `<g opacity='${n(opacity)}'${tf}>${bg}${texts}</g>`;
}

/**
 * A poem's lines across the bottom of the picture (the top in a reel, or where the bottom
 * would cover a face), over a shade that fades into the picture, so the scene still reads
 * behind it. Lines read are white, the line being read gold, those to come dimmed: a child
 * can follow along.
 */
function verseSvg(
  text: string,
  meaning: string | undefined,
  opacity: number,
  slide: number,
  line: number,
  W: number,
  H: number,
  font: string,
  k: number,
  top = false,
  paper = false
): string {
  const size = { width: W, height: H };
  const { rows, height } = verseRows(text, meaning, size);
  const y0 = verseTop(size, height, top);
  const up = top || isPortrait(size);
  const pad = 46 * k;
  const [b0, b1] = up ? [0, y0 + height + pad] : [y0 - pad, H];
  const id = `tk-verse-${up ? 'up' : 'down'}`;
  const [g0, g1] = up ? ['0.62', '0'] : ['0', '0.62'];
  // On a still the verse is ink on the page: the picture leaves it pale room, which a dark
  // shade would only turn stormy. Elsewhere the words are light over a shade.
  const shade = paper
    ? ''
    : `<defs><linearGradient id='${id}' x1='0' y1='0' x2='0' y2='1'>` +
      `<stop offset='0' stop-color='#000' stop-opacity='${g0}'/>` +
      `<stop offset='0.5' stop-color='#000' stop-opacity='0.5'/>` +
      `<stop offset='1' stop-color='#000' stop-opacity='${g1}'/></linearGradient></defs>` +
      `<rect x='0' y='${n(b0)}' width='${W}' height='${n(b1 - b0)}' fill='url(#${id})'/>`;
  const ink = paper ? '#fbf3e2' : '#1b1206';
  const texts = rows
    .map((r) => {
      const y = y0 + r.y;
      const verse = r.line >= 0;
      // The meaning: softer than the verse, not bold, a little see-through, so the verse leads.
      const fill = paper
        ? !verse
          ? '#4a3420'
          : r.line === line
            ? '#c0480f'
            : '#2e1d0e'
        : !verse
          ? '#f4ecd8'
          : r.line === line
            ? '#ffd54a'
            : '#fff';
      const width = r.size * (verse ? 0.1 : 0.16) * (paper ? 1.6 : 1);
      const drawn = needsShaping(r.text)
        ? shapedText(r.text, {
            x: W / 2,
            y,
            fontSize: r.size,
            fill,
            bold: verse,
            stroke: { color: ink, width },
          })
        : `<text x='${W / 2}' y='${n(y)}' text-anchor='middle' font-family="${escapeXml(font)}" font-size='${n(r.size)}'${verse ? " font-weight='bold'" : ''} fill='${fill}' stroke='${ink}' stroke-width='${n(width)}' paint-order='stroke'>${escapeXml(r.text)}</text>`;
      // Lines to come dimmed, not greyed: on bright grass or sand a grey line all but vanishes.
      const dim = !verse ? 0.9 : line >= 0 && r.line > line ? 0.78 : 1;
      return dim < 1 ? `<g opacity='${dim}'>${drawn}</g>` : drawn;
    })
    .join('');
  const dy = slide * 14 * k * (up ? -1 : 1);
  const tf = dy ? ` transform='translate(0 ${n(dy)})'` : '';
  return `<g opacity='${n(opacity)}'>${shade}<g${tf}>${texts}</g></g>`;
}

/**
 * The band a raised picture leaves along the bottom, `lift` high: the scenery's lowest strip
 * stretched down over it, so the ground goes on under the verse, and blurred across, so the
 * strip's marks read as the ground's colours and not as streaks. It is widened too, so the
 * blur has ground to draw on past the frame's sides and does not fade to black there. (Not
 * over a sharp copy: resvg 2.6 panics on the two together over a sketch's picture.)
 */
function groundBand(scenery: string, lift: number, W: number, H: number): string {
  const strip = 12;
  const wide = 1.4;
  const fit =
    `translate(${n(W / 2)} ${H - lift}) scale(${wide} ${n(lift / strip)}) ` +
    `translate(${n(-W / 2)} ${strip - H})`;
  return (
    `<defs><clipPath id='tk-band'><rect x='0' y='${H - lift}' width='${W}' height='${lift}'/></clipPath>` +
    // The filter's region reaches past the frame: a blur sees nothing outside its region.
    `<filter id='tk-band-blur' filterUnits='userSpaceOnUse' x='${n(-W / 4)}' y='${H - lift}' width='${n(1.5 * W)}' height='${lift}'>` +
    `<feGaussianBlur stdDeviation='40 0'/></filter></defs>` +
    `<g clip-path='url(#tk-band)'><g filter='url(#tk-band-blur)'><g transform='${fit}'>${scenery}</g></g></g>`
  );
}

/** Compose one frame of a shot as a complete SVG document. */
export function composeFrame(
  project: Project,
  shot: Shot,
  t: number,
  opts: ComposeOptions = {}
): string {
  const frame = resolveFrame(project, shot, t);
  const dissolve = Math.min(shot.crossfade, shot.duration);
  const prev = t < dissolve ? previousShot(project, shot) : undefined;
  if (!prev) return frameDocument(project, frameBody(project, frame, opts));
  // A dissolve: the previous shot carries on past its end underneath while this one fades up.
  // Its ids are its own, or an actor's shadow or bent knee in it would be drawn with the
  // incoming frame's.
  const under = scopeIds(
    frameBody(project, resolveFrame(project, prev, prev.duration + t), opts),
    'tk-out-'
  );
  const { width: W, height: H } = project.meta;
  // Faded with a filter over the frame, not group opacity: resvg 2.6 panics on an opacity
  // group that holds another one (a translucent cloud) beside a layer pushed wholly off
  // the frame (the near layer of a close-up). The id names the slope, a second guard beside
  // svg.ts `scopeIds` where frames share one picture.
  const slope = n(easeInOut(t / dissolve));
  const id = `tk-dissolve-${slope.replace('.', '_')}`;
  const fade =
    `<filter id='${id}' filterUnits='userSpaceOnUse' x='0' y='0' width='${W}' height='${H}' color-interpolation-filters='sRGB'>` +
    `<feComponentTransfer><feFuncA type='linear' slope='${slope}'/></feComponentTransfer></filter>`;
  return frameDocument(
    project,
    under + `<defs>${fade}</defs><g filter='url(#${id})'>${frameBody(project, frame, opts)}</g>`
  );
}

/** Where a character with a `shelter` keeps the rain off, in the scene, as it is now. */
function actorShelter(actor: ActorState, pose: Pose): Span[] {
  const spans = actor.character.shelter;
  if (!spans || !actor.visible || actor.opacity <= 0) return [];
  const rig = rigOf(actor.character);
  const s = (actor.character.height / rig.height) * actor.scale;
  const side = sideOf(actor);
  const at = (bx: number) => actor.x + s * side * (pose.sx * (bx - rig.width / 2) + pose.dx);
  const variants = Object.values(pose.face);
  return (Array.isArray(spans) ? spans : [spans]).flatMap((sh, i) => {
    if (sh.when && !variants.includes(sh.when)) return [];
    const y = actor.y + s * (pose.sy * (sh.y - rig.height) + pose.dy);
    // Tipped in the hand (swung, or leaned by the wind): the span between its turned ends.
    const a = turnBy(actor.tilt, { x: at(sh.x), y });
    const b = turnBy(actor.tilt, { x: at(sh.x + sh.width), y });
    return [
      {
        x0: Math.min(a.x, b.x),
        x1: Math.max(a.x, b.x),
        y: (a.y + b.y) / 2,
        key: `${actor.id}:${i}`,
      },
    ];
  });
}

/** The warm colour a fire throws, per channel, and its glow. */
const FIRE_RGB = [1, 0.72, 0.42];
const FIRE_GLOW = '#ff9a3c';

/**
 * How much firelight reaches a point, 0..~1, falling off to nothing at each fire's reach,
 * and the way to it: the unit vector toward the fires, each weighted by what it gives.
 */
function fireAt(
  fires: FireLight[],
  x: number,
  y: number
): { warm: number; toward: [number, number] } {
  let sum = 0;
  let vx = 0;
  let vy = 0;
  for (const f of fires) {
    const len = Math.hypot(x - f.x, y - f.y);
    const d = len / f.radius;
    if (d >= 1) continue;
    const g = f.strength * (1 - d) * (1 - d);
    sum += g;
    vx += (g * (f.x - x)) / (len || 1);
    vy += (g * (f.y - y)) / (len || 1);
  }
  const v = Math.hypot(vx, vy) || 1;
  return { warm: Math.min(1, sum), toward: [vx / v, vy / v] };
}

/** The lit side of an actor by a fire: its rim colour. */
const FIRE_RIM = '#ffb45a';

/**
 * The light an actor stands in: by day from the sun or high left; by a fire, a warm rim on
 * its side and the shadow swung away, more so the darker the scene. Colours are tinted
 * toward `weather.light` (characters are drawn in daylight) by a per-channel filter.
 */
function lightOf(
  actor: ActorState,
  w: Weather,
  fires: FireLight[],
  sky?: CastLight,
  air?: Air,
  depth = actor.perspective
) {
  const amount = w.light?.amount ?? 0;
  const tint = w.light ? mix('#ffffff', w.light.color, amount) : '#ffffff';
  const middle = actor.y - (actor.character.height * actor.scale) / 2;
  const fire = fireAt(fires, actor.x, middle);
  const warm = fire.warm * (0.3 + 0.7 * amount);
  const slopes = [1, 3, 5].map((i, ch) =>
    Math.min(1.12, parseInt(tint.slice(i, i + 2), 16) / 255 + warm * FIRE_RGB[ch] * 0.45)
  );
  const swing = clamp01(3 * warm);
  // By day the light comes from the sun where the scene has one, else from high to the left.
  const [dx, dy] = sky ? towardSky(sky, actor.x, middle) : DAYLIGHT.toward;
  const tx = dx + (fire.toward[0] - dx) * swing;
  const ty = dy + (fire.toward[1] - dy) * swing;
  const len = Math.hypot(tx, ty) || 1;
  const light: Light = {
    toward: [tx / len, ty / len],
    shade: DAYLIGHT.shade + 0.12 * swing,
    rim:
      warm > 0.03
        ? { toward: fire.toward, color: FIRE_RIM, amount: Math.min(0.85, 2.4 * warm) }
        : undefined,
  };
  // The air between: further back, a little of the way toward its colour (depth.ts), each
  // colour lit as above and then mixed with the air's, lighter and lower in contrast.
  const haze = hazeAt(air, depth);
  const tone: Tone = {
    slopes: slopes.map((v) => v * (1 - haze)),
    offsets: air ? air.rgb.map((c) => c * haze) : [0, 0, 0],
  };
  return { light, tone };
}

/** A filter's colour change per channel: out = in × slope + offset. */
interface Tone {
  slopes: number[];
  offsets: number[];
}

/** The way to a light in the sky from a point, never lower than a little above level. */
function towardSky(sky: CastLight, x: number, y: number): [number, number] {
  const vx = sky.x - x;
  const vy = Math.min(sky.y - y, -0.35 * Math.abs(vx));
  const len = Math.hypot(vx, vy) || 1;
  return [vx / len, vy / len];
}

/** An actor through the channel filter of `lightOf`, or as it is when that does nothing. */
function lit(svg: string, id: string, { slopes, offsets }: Tone): string {
  if (
    !svg ||
    (slopes.every((v) => Math.abs(v - 1) < 0.01) && offsets.every((v) => Math.abs(v) < 0.004))
  )
    return svg;
  const fn = (c: string, i: number) =>
    `<feFunc${c} type='linear' slope='${n(slopes[i])}'${offsets[i] >= 0.004 ? ` intercept='${n(offsets[i])}'` : ''}/>`;
  return (
    `<defs><filter id='${id}' color-interpolation-filters='sRGB'><feComponentTransfer>` +
    `${fn('R', 0)}${fn('G', 1)}${fn('B', 2)}</feComponentTransfer></filter></defs>` +
    `<g filter='url(#${id})'>${svg}</g>`
  );
}

/**
 * A mount's near wing, spread: drawn over whoever sits astride it. Folded, it lies along the
 * flank under the rider's leg.
 */
function nearWing(character: Character, pose: Pose, part: string): boolean {
  return (
    !!character.flaps?.includes(part) &&
    !!character.hangs?.[part]?.front &&
    pose.face[part] !== 'folded'
  );
}

/** Whoever an actor's depth comes from: itself, or whoever carries it or it stands on. */
function rootOf(byId: Map<string, ActorState>, a: ActorState): ActorState {
  for (let i = 0; i < 8; i++) {
    const next = byId.get(a.heldBy ?? a.nockedOn ?? a.on ?? '');
    if (!next) break;
    a = next;
  }
  return a;
}

/**
 * How far back an actor is, for the order it goes in among what stands on the stage (fires,
 * solids drawn by depth): its root's floor, as timeline.ts sorts the cast (`floorY`).
 */
function floorOf(byId: Map<string, ActorState>, a: ActorState): number {
  return floorY(rootOf(byId, a));
}

const STAGES = new WeakMap<Scene, { stage: string; solids: { y: number; svg: string }[] }>();

/**
 * A scene's stage art without its solids drawn by depth, and each of those with the floor y
 * it stands at (the middle of its footprint), back to front.
 */
function stageOf(scene: Scene): { stage: string; solids: { y: number; svg: string }[] } {
  let got = STAGES.get(scene);
  if (!got) {
    const ids = Object.entries(scene.solids ?? {}).filter(([, s]) => s.layer === 'depth');
    const { rest, groups } = liftGroups(
      scene.svg,
      ids.map(([id]) => id)
    );
    const solids = ids
      .filter(([id]) => groups.has(id))
      .map(([id, s]) => ({ y: middleY(s.area), svg: groups.get(id)! }))
      .sort((a, b) => a.y - b.y);
    STAGES.set(scene, (got = { stage: rest, solids }));
  }
  return got;
}

/**
 * Everything standing on the stage that is drawn in depth order with the actors, back to
 * front: the fires on it and the solids drawn by depth, swayed for now.
 */
function standingOn(
  scene: Scene,
  t: number,
  wind: number,
  W: number,
  H: number
): { y: number; svg: string }[] {
  const solids = stageOf(scene).solids.map(({ y, svg }) => ({
    y,
    svg: `<g class='solid'>${swayLayer(svg, scene.sway, t, wind)}</g>`,
  }));
  return [...standingEffects(scene.effects, t, wind, W, H), ...solids].sort((a, b) => a.y - b.y);
}

/**
 * The glow each fire spreads over what is around it, actors included: a warm pool blended
 * as light (screen), stronger the darker the scene, pulsing with the flames.
 */
function firelight(fires: FireLight[], w: Weather): string {
  if (!fires.length) return '';
  const amount = w.light?.amount ?? 0;
  const pools = fires
    .map(
      (f) =>
        `<circle cx='${n(f.x)}' cy='${n(f.y)}' r='${n(f.radius)}' fill='url(#tk-firelight)' fill-opacity='${n((0.2 + 0.5 * amount) * f.strength)}'/>`
    )
    .join('');
  return (
    `<defs><radialGradient id='tk-firelight'><stop offset='0' stop-color='${FIRE_GLOW}' stop-opacity='0.9'/>` +
    `<stop offset='0.5' stop-color='${FIRE_GLOW}' stop-opacity='0.35'/><stop offset='1' stop-color='${FIRE_GLOW}' stop-opacity='0'/></radialGradient></defs>` +
    `<g class='firelight' style='mix-blend-mode:screen'>${pools}</g>`
  );
}

/**
 * Every actor's shadow from every light (cast.ts), all on the floor before any actor is
 * drawn, as the ground shadows are.
 */
function castShadows(
  posed: { actor: ActorState; pose: Pose }[],
  lights: CastLight[],
  w: Weather,
  W: number,
  H: number
): string {
  if (!lights.length) return '';
  const byId = new Map(posed.map((p) => [p.actor.id, p.actor]));
  let out = '';
  for (const [i, { actor, pose }] of posed.entries()) {
    const under = actor.heldBy ?? (actor.astride ? actor.on : undefined);
    const gy = shadowFloor(actor, under ? byId.get(under) : undefined);
    if (gy === undefined) continue;
    const height = actor.character.height * actor.scale;
    lights.forEach((light, j) => {
      const th = throwOf(light, actor.x, gy, height, W, H, w);
      if (th) out += castShadowSvg(actor, pose, gy, th, `tk-cast-${i}-${j}`);
    });
  }
  return out;
}

function previousShot(project: Project, shot: Shot): Shot | undefined {
  const i = project.shots.findIndex((s) => s.id === shot.id);
  return i > 0 ? project.shots[i - 1] : undefined;
}

const frameDocument = (project: Project, body: string) =>
  svgDocument(project.meta.width, project.meta.height, body);

/** A w×h SVG document with the frame's shared definitions. */
const svgDocument = (w: number, h: number, body: string) =>
  `<svg xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'>` +
  `<defs>${FRAME_DEFS}</defs>${body}</svg>`;

/**
 * A mask of one frame for the sight checks (project/sight.ts), at the frame's size, where
 * only what is drawn (its alpha) counts. With `only`, that actor alone. Otherwise what is
 * drawn over the actors: the scene's foreground and its near layer, as swayed now (art
 * only: rain, smoke and the like come and go), and with `over`, everyone drawn in front of
 * that actor as well. With `over` or `front`, also what stands on the stage in front of
 * that actor: the fires (effects.ts `standsAmong`), whose flames are drawn over it, and the
 * solids drawn by depth. Drawn `zoom` times the frame's size, of the part of it in `crop`
 * (frame pixels) if given. `part` narrows `only` to that one part of the actor, and adds to
 * `over` the actor's own parts drawn over that part (a tail behind its owner's legs).
 */
export function maskDocument(
  project: Project,
  frame: FrameState,
  which: { only: string; part?: string } | { over?: string; front?: string; part?: string },
  zoom = 1,
  crop?: { x: number; y: number; w: number; h: number }
): string {
  const { width: W, height: H } = project.meta;
  const c = frame.camera;
  const scene = frame.scene;
  const weather = weatherAt(scene, frame.shot, frame.t);
  const sway = (layer: string | undefined) =>
    swayLayer(layer, scene.sway, frame.t, weather.wind ?? 0);
  const drawn = (actor: ActorState, parts?: (pose: Pose) => (name: string) => boolean) => {
    const pose = poseFor(actor, frame.t);
    applySprings(project, frame.shot, actor, pose, frame.t);
    if (parts) return renderActor(actor, frame.t, pose, DAYLIGHT, parts(pose));
    return renderActor(actor, frame.t, pose) + renderArchery(actor);
  };
  const part = which.part;
  let world = '';
  let near = '';
  if ('only' in which) {
    const actor = frame.actors.find((a) => a.id === which.only);
    if (actor) world = drawn(actor, part ? () => (name) => name === part : undefined);
  } else {
    // In draw order already (timeline.ts sorts them by their feet).
    const i = which.over ? frame.actors.findIndex((a) => a.id === which.over) : -1;
    if (i >= 0)
      world =
        (part
          ? drawn(frame.actors[i], (pose) => drawnOver(frame.actors[i].character, pose, part))
          : '') +
        frame.actors
          .slice(i + 1)
          .map((a) => drawn(a))
          .join('');
    const front = which.over ?? which.front;
    const me = front ? frame.actors.find((a) => a.id === front) : undefined;
    if (me) {
      const byId = new Map(frame.actors.map((a) => [a.id, a]));
      const y = floorOf(byId, me);
      for (const f of standingOn(scene, frame.t, weather.wind ?? 0, W, H))
        if (f.y > y) world += f.svg;
    }
    if (scene.foreground) world += sway(scene.foreground);
    near = sway(scene.near);
  }
  const layer = (svg: string, p: number) =>
    `<g transform='${layerTransform(c, W, H, p)}'>${svg}</g>`;
  let picture =
    (world ? layer(world, 1) : '') +
    (near ? layer(near, scene.parallax?.near ?? PARALLAX.near) : '');
  // Drawn `zoom` times over, of the part of the frame in `crop`: culled against that canvas,
  // since resvg panics on shapes far outside the one it draws (cull.ts).
  const { x, y, w, h } = crop ?? { x: 0, y: 0, w: W, h: H };
  const pw = Math.max(1, Math.round(w * zoom));
  const ph = Math.max(1, Math.round(h * zoom));
  const m: Affine = [zoom, 0, 0, zoom, -x * zoom, -y * zoom];
  picture = cullOffFrame(
    `<g transform='matrix(${m.map(n).join(' ')})'>${picture}</g>`,
    IDENTITY,
    pw,
    ph,
    FRAME_DEFS
  );
  return svgDocument(pw, ph, picture);
}

/** How much of a bow is drawn over its archer as it comes up (`Pose.bow.raise`), faded so it never jumps sides. */
function bowOver(raise: number): number {
  return clamp01((raise - 0.15) / 0.35);
}

/** Everything in one frame, back to front, without the document around it. */
function frameBody(project: Project, frame: FrameState, opts: ComposeOptions): string {
  const { width: W, height: H, font } = project.meta;
  const k = uiScale(project.meta); // text is the same relative size at any resolution
  const c = frame.camera;
  const scene = frame.scene;
  const layer = (cls: string, svg: string, p: number) =>
    `<g class='${cls}' transform='${layerTransform(c, W, H, p)}'>${svg}</g>`;
  const farP = scene.parallax?.far ?? PARALLAX.far;
  const nearP = scene.parallax?.near ?? PARALLAX.near;

  // Poses first: the shadows all go down before any actor, so one never lies across another.
  const posed = frame.actors.map((actor) => {
    const pose = poseFor(actor, frame.t);
    applySprings(project, frame.shot, actor, pose, frame.t);
    return { actor, pose };
  });
  // The shot's weather or the scene's, as `weather` actions have turned it by now.
  const w = weatherAt(scene, frame.shot, frame.t);
  const shelters: Span[] = [
    ...scene.shelters.map((s) => ({ x0: s.x, x1: s.x + s.width, y: s.y })),
    ...posed.flatMap(({ actor, pose }) => actorShelter(actor, pose)),
  ];
  // Where the carried shelters were earlier in the shot, for the drops already falling.
  const sheltersAt = (t: number) => {
    const at = Math.max(0, t);
    return resolveFrame(project, frame.shot, at).actors.flatMap((a) =>
      actorShelter(a, poseFor(a, at))
    );
  };
  // Always asked, even in fair weather: a `lightning` action strikes in any sky.
  const sky = weatherView(
    w,
    frame.shot,
    c,
    W,
    H,
    frame.t,
    scene.ground ?? defaultGround(project.meta),
    shelters,
    sheltersAt
  );
  // Each plane zooms as its layer does (layerTransform), for lines kept fine on screen.
  const planeZoom = (plane: EffectLayer) =>
    Math.pow(c.zoom, plane === 'far' ? farP : plane === 'near' ? nearP : 1);
  // A fire on the stage stands among the actors: its glow goes on the floor with the stage
  // effects, the fire itself in depth order with them, as do the solids drawn by depth.
  const fx = (plane: EffectLayer) =>
    effectsSvg(scene.effects, plane, frame.t, w.wind ?? 0, W, H, {
      zoom: planeZoom(plane),
      among: true,
    });
  const standing = standingOn(scene, frame.t, w.wind ?? 0, W, H);
  const fires = fireLights(scene.effects, frame.t, W, H);
  // The air between the camera and whoever stands further back (depth.ts).
  const air = airOf(scene, w, scene.ground ?? defaultGround(project.meta));
  const byId = new Map(posed.map((p) => [p.actor.id, p.actor]));
  // The scenery that sways in the air, turned for now (and further in a wind).
  const sway = (layer: string | undefined) => swayLayer(layer, scene.sway, frame.t, w.wind ?? 0);
  const canvas = frame.shot.sketch ? opts.canvas?.(frame.shot, frame.t) : undefined;
  const sketch = canvas
    ? `<image class='sketch' width='${W}' height='${H}' preserveAspectRatio='none' href='${canvas.href}'/>`
    : '';
  const still = frame.shot.still && project.stills?.[frame.shot.still];
  let world =
    (still
      ? `<image class='still' width='${W}' height='${H}' preserveAspectRatio='xMidYMid slice' href='${stillHref(still)}'/>`
      : '') +
    (canvas?.screen ? '' : sketch) +
    `<g class='scene'>${sway(stageOf(scene).stage)}</g>` +
    fx('stage') +
    sky.stage;
  // Footprints in sand or snow lie on the floor, under the shadows.
  world += renderPrints(project, frame.shot, frame.t);
  world += posed.map(({ actor, pose }) => renderShadow(actor, pose)).join('');
  const lights = castLights(scene, fires);
  const sun = lights.find((l) => l.kind === 'sky');
  world += castShadows(posed, lights, w, W, H);
  // A bow in the far hand is drawn behind its archer (timeline.ts); raised, it fades in over
  // him too, under his near arm on the string. Mid hand-over it is drawn in front, fading out.
  const overArcher = new Map<string, number[]>();
  for (const [i, { actor }] of posed.entries()) {
    const archer = actor.nockedOn ?? (actor.behind && actor.bowstring ? actor.heldBy : undefined);
    if (archer) overArcher.set(archer, [...(overArcher.get(archer) ?? []), i]);
  }
  // A rider astride: its far leg goes behind its mount, and the mount's near wing, spread,
  // over the rider (and what the rider holds), drawn once the last of them is.
  const riders = new Map<string, number[]>();
  for (const [i, { actor }] of posed.entries())
    if (actor.astride && actor.on) riders.set(actor.on, [...(riders.get(actor.on) ?? []), i]);
  let overMount: { after: number; svg: string } | undefined;
  const keep = (actor: ActorState, pose: Pose): ((part: string) => boolean) | undefined => {
    if (actor.astride) return (part) => part !== 'legL';
    if (!riders.has(actor.id)) return undefined;
    return (part) => !nearWing(actor.character, pose, part);
  };
  // An instrument being played (`Pose.pluck`) is drawn with its player, over the body and
  // under the hand on its strings.
  const played = new Map<number, number>();
  for (const [i, { actor, pose }] of posed.entries()) {
    if (!pose.pluck) continue;
    const j = posed.findIndex((o) => o.actor.heldBy === actor.id && !!o.actor.character.strings);
    if (j >= 0) played.set(i, j);
  }
  const playedBy = new Set(played.values());
  // A prop in a hand goes in among its holder's parts where that hand is drawn (heldAmong):
  // between the palm and the fingers drawn apart round it, or behind the body of a hand
  // drawn behind it. Drawn in its holder's turn (each hand's, back to front), not its own.
  // Not a bow, whose hand changes and which an archer draws round the string, nor anything
  // an archer or a player holds, drawn in passes of their own.
  type Grip = { j: number; arm: string; fingers: boolean; front: boolean };
  const grips = new Map<string, Grip[]>();
  const withHolder = new Set<number>();
  for (const [j, { actor }] of posed.entries()) {
    const h = actor.heldBy ? posed.findIndex((p) => p.actor.id === actor.heldBy) : -1;
    const holder = posed[h];
    const behind = actor.behind ?? 0;
    if (!holder || actor.bowstring || actor.onBack || (behind && behind < 1)) continue;
    if (holder.actor.character.ends || holder.pose.bow || played.has(h)) continue;
    const among = heldAmong(holder.actor.character, holder.pose, !!actor.heldFar);
    if (!among) continue;
    const held = grips.get(holder.actor.id) ?? [];
    grips.set(holder.actor.id, [...held, { j, ...among }]);
    withHolder.add(j);
  }
  const bubbles: string[] = [];
  // The near side of a splash or ring on a waterline, over the water's foreground band.
  let onWater = '';
  let stood = 0;
  for (const [i, { actor, pose }] of posed.entries()) {
    // What stands further back than this actor (and what it carries) goes down first; a fire
    // standing just where it does (a flare cast at the fire's own spot) behind it.
    const floor = floorOf(byId, actor);
    while (stood < standing.length && standing[stood].y <= floor) world += standing[stood++].svg;
    const depth = rootOf(byId, actor).perspective;
    const { light, tone } = lightOf(actor, w, fires, sun, air, depth);
    const onIt = overArcher.get(actor.id) ?? [];
    const bow = onIt.map((j) => posed[j]).find((o) => !o.actor.nockedOn);
    const passing = bow ? 1 - bow.actor.behind! : 0;
    const up = pose.bow ? Math.max(bowOver(pose.bow.raise), passing) : 0;
    // The dust, splashes and rings it has raised: the far side of each ring behind it.
    // And the far arm of the wake it trails through the water.
    const impacts = actor.visible ? impactsAt(project, frame.shot, actor.id, frame.t) : [];
    const wake = actor.visible ? wakeAt(project, frame.shot, actor.id, frame.t) : undefined;
    world += renderImpacts(impacts, 'back', scene.surface) + renderWake(wake, 'back');
    const kept = keep(actor, pose);
    const only = (pick: (part: string) => boolean) => (part: string) =>
      pick(part) && (!kept || kept(part));
    const mounted = riders.get(actor.id);
    if (mounted) {
      for (const j of mounted) {
        const r = posed[j];
        const rl = lightOf(r.actor, w, fires, sun, air, depth);
        world += lit(
          renderActor(r.actor, frame.t, r.pose, rl.light, (part) => part === 'legL'),
          `tk-lit-${j}-far`,
          rl.tone
        );
      }
      const wing = renderActor(actor, frame.t, pose, light, (part) =>
        nearWing(actor.character, pose, part)
      );
      let after = i;
      for (const [j, o] of posed.entries()) if (rootOf(byId, o.actor) === actor) after = j;
      if (wing) overMount = { after, svg: lit(wing, `tk-lit-${i}-wing`, tone) };
    }
    if (up > 0 || passing > 0) {
      const rig = rigOf(actor.character);
      const near = (part: string) => onNearArm(rig, part);
      world += lit(
        renderActor(
          actor,
          frame.t,
          pose,
          light,
          only((part) => !near(part))
        ) +
          renderArchery(actor) +
          renderSoil(actor),
        `tk-lit-${i}`,
        tone
      );
      let over = '';
      for (const j of onIt) {
        const o = posed[j];
        // A bow's string; an arrow whole.
        if (o.actor.nockedOn) {
          const ol = lightOf(o.actor, w, fires, sun, air, depth);
          over += lit(
            renderActor(o.actor, frame.t, o.pose, ol.light) + renderArchery(o.actor),
            `tk-lit-${j}-over`,
            ol.tone
          );
        } else over += renderArchery(o.actor);
      }
      if (up > 0) world += up < 1 ? `<g opacity='${n(up)}'>${over}</g>` : over;
      world += lit(renderActor(actor, frame.t, pose, light, only(near)), `tk-lit-${i}-near`, tone);
      if (bow && passing > 0) {
        const bl = lightOf(bow.actor, w, fires, sun, air, depth);
        world += `<g opacity='${n(passing)}'>${lit(
          renderActor(bow.actor, frame.t, bow.pose, bl.light) + renderArchery(bow.actor),
          `tk-lit-${i}-bow`,
          bl.tone
        )}</g>`;
      }
    } else if (played.has(i)) {
      const o = posed[played.get(i)!];
      const rig = rigOf(actor.character);
      const hand = (part: string) => onNearArm(rig, part, pose.pluck);
      const ol = lightOf(o.actor, w, fires, sun, air, depth);
      world +=
        lit(
          renderActor(
            actor,
            frame.t,
            pose,
            light,
            only((part) => !hand(part))
          ) + renderSoil(actor),
          `tk-lit-${i}`,
          tone
        ) +
        lit(renderActor(o.actor, frame.t, o.pose, ol.light), `tk-lit-${i}-played`, ol.tone) +
        lit(renderActor(actor, frame.t, pose, light, only(hand)), `tk-lit-${i}-pluck`, tone);
    } else if (grips.has(actor.id)) {
      // The body in passes split at each holding hand, the prop between its palm and
      // fingers, or over or under the whole hand (heldAmong).
      const over = (arm: string) => drawnOver(actor.character, pose, arm);
      const held = grips.get(actor.id)!.sort((a, b) => (over(a.arm)(b.arm) ? -1 : 1));
      const above = held.map((h) => over(h.arm));
      // Drawn before the prop in that hand: what is under its arm, and the arm in front.
      const before = held.map(
        (h, i) => (part: string) => (part === h.arm ? h.front : !above[i](part))
      );
      for (let k = 0; k <= held.length; k++) {
        const pick = (part: string): PartPick => {
          if (kept && !kept(part)) return false;
          if (k > 0 && held[k - 1].fingers && part === held[k - 1].arm) return 'fingers';
          if (k < held.length && held[k].fingers && part === held[k].arm) return 'palm';
          return (k === 0 || !before[k - 1](part)) && (k === held.length || before[k](part));
        };
        const last = k === held.length;
        world += lit(
          renderActor(actor, frame.t, pose, light, pick) +
            (last ? renderArchery(actor) + renderSoil(actor) : ''),
          `tk-lit-${i}-${k}`,
          tone
        );
        if (last) break;
        const { j } = held[k];
        const o = posed[j];
        const ol = lightOf(o.actor, w, fires, sun, air, depth);
        world += lit(
          renderActor(o.actor, frame.t, o.pose, ol.light) +
            renderArchery(o.actor) +
            renderSoil(o.actor),
          `tk-lit-${j}`,
          ol.tone
        );
      }
    } else if (!playedBy.has(i) && !withHolder.has(i))
      world += lit(
        renderActor(actor, frame.t, pose, light, kept) + renderArchery(actor) + renderSoil(actor),
        `tk-lit-${i}`,
        tone
      );
    if (overMount && overMount.after === i) {
      world += overMount.svg;
      overMount = undefined;
    }
    world += renderImpacts(
      impacts.filter((b) => b.water === undefined),
      'surface'
    );
    if (wake && wake.water === undefined) world += renderWake(wake, 'surface');
    world += renderImpacts(impacts, 'front', scene.surface);
    onWater += overForeground(scene, impacts, actor.id, wake);
    if (actor.bubble && actor.visible && !opts.quiet && project.meta.text !== 'titles') {
      const b = actor.bubble;
      bubbles.push(
        bubbleSvg({
          ...bubbleSpec(project, frame, actor, b.text, b.style),
          font,
          uiScale: k,
          age: b.age,
          left: b.left,
          place: bubblePlace(project, frame.shot, actor.id, frame.t - b.age),
        })
      );
    }
    if (opts.debug) {
      world += `<circle cx='${n(actor.x)}' cy='${n(actor.y)}' r='5' fill='#f0f'/>`;
    }
  }
  while (stood < standing.length) world += standing[stood++].svg;
  world += firelight(fires, w);
  world += fx('over');
  if (scene.foreground) world += `<g class='foreground'>${sway(scene.foreground)}</g>`;
  world += onWater;
  world += fx('front');
  if (opts.debug) {
    for (const [name, a] of Object.entries(scene.anchors)) {
      world += `<g><circle cx='${a.x}' cy='${a.y}' r='6' fill='#0af' stroke='#fff' stroke-width='2'/><text x='${a.x + 10}' y='${a.y - 8}' font-size='18' fill='#0af' font-family='sans-serif' stroke='#000' stroke-width='3' paint-order='stroke'>${escapeXml(name)}</text></g>`;
    }
  }

  const vignette = clamp01((c.zoom - VIGNETTE_FROM) / (VIGNETTE_FULL - VIGNETTE_FROM));
  const captions = (opts.quiet ? [] : frame.captions)
    .filter((cp) => project.meta.text !== 'titles' || cp.style !== 'narration')
    .map((cp) =>
      cp.style === 'verse'
        ? verseSvg(
            cp.text,
            cp.meaning,
            cp.opacity,
            cp.slide,
            cp.line ?? -1,
            W,
            H,
            font,
            k,
            cp.top,
            !!frame.shot.still
          )
        : captionSvg(cp.text, cp.style, cp.opacity, cp.slide, W, H, font, k, cp.top)
    )
    .join('');
  const fade =
    frame.fade > 0
      ? `<rect width='${W}' height='${H}' fill='#000' opacity='${n(frame.fade)}'/>`
      : '';

  const farSvg = sway(scene.far) + fx('far') + sky.sky;
  let far = farSvg ? layer('far', farSvg, farP) : '';
  if (far && sky.haze) {
    // The haze's noise is fixed to the filtered group's coordinates: shift that group up by
    // the scroll and the layer back down inside it, and the noise rises through the scenery.
    const s = n(sky.haze.scroll);
    // The plain layer goes underneath, so the edges the shimmer pulls in from outside the
    // frame show the scenery rather than black.
    far += `<defs>${sky.haze.defs}</defs><g transform='translate(0 -${s})' filter='url(#${sky.haze.id})'><g transform='translate(0 ${s})'>${far}</g></g>`;
  }
  // Clouds grey the sky behind the stage (the far layer), however it was painted.
  if (far && sky.grade) far = `<defs>${sky.grade}</defs><g filter='url(#tk-sky)'>${far}</g>`;
  const nearSvg = sway(scene.near) + fx('near');
  let picture =
    far +
    sky.far +
    // A screen canvas goes just under the stage, where a world one starts it: the same depth,
    // drawn pixel for pixel rather than scaled by the camera.
    (canvas?.screen ? sketch : '') +
    layer('camera', world, 1) +
    sky.front +
    (nearSvg ? layer('near', nearSvg, nearP) : '') +
    sky.light;
  if (sky.flash) {
    const id = `tk-flash-${String(sky.flash).replace('.', '_')}`;
    picture = `<defs>${flashFilter(id, sky.flash, W, H)}</defs><g filter='url(#${id})'>${picture}</g>`;
  }
  // Raised off a verse along the bottom (shotLift), the scenery's own ground drawn on below.
  // A cover leaves the verse off, so it is not raised either.
  const lift = opts.quiet ? 0 : frame.lift;
  const raise = (svg: string) =>
    lift > 0 ? `<g transform='translate(0 ${-lift})'>${svg}</g>` : svg;
  if (lift > 0) {
    // Every layer of scenery, a sketch's too (it may draw the whole ground), but no one in it.
    const scenery =
      (farSvg ? layer('far', farSvg, farP) : '') +
      (canvas?.screen ? sketch : '') +
      layer(
        'camera',
        (canvas?.screen ? '' : sketch) +
          `<g class='scene'>${sway(stageOf(scene).stage)}</g>` +
          (scene.foreground ? `<g class='foreground'>${sway(scene.foreground)}</g>` : ''),
        1
      ) +
      (nearSvg ? layer('near', nearSvg, nearP) : '');
    picture = groundBand(scenery, lift, W, H) + raise(picture);
  }
  // Culled whole, every layer under its camera and inside whatever filters it: resvg panics
  // on a canvas far outside the one it is drawn on (see cull.ts).
  picture = cullOffFrame(picture, IDENTITY, W, H, FRAME_DEFS);
  return (
    `<rect width='${W}' height='${H}' fill='#000'/>` +
    picture +
    (vignette > 0
      ? `<rect width='${W}' height='${H}' fill='url(#tk-vignette)' opacity='${n(vignette)}'/>`
      : '') +
    raise(bubbles.join('')) +
    captions +
    fade
  );
}
