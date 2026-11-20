import { linkAngles, type Link } from './chain.js';
import { clamp01, easeInOut, easeOut, hash01 } from './easing.js';
import { bodyWidth, footPoint, partOffset, swingOf, toRoot } from './gait.js';
import {
  AMOUNT,
  applyKnock,
  applyTake,
  applyVerb,
  basePose,
  chewing,
  climbTilt,
  emptyPose,
  laughFace,
  NOCKED_DOWN,
  pickVariant,
  quadrupedTurn,
  resolveFace,
  SOIL_TIME,
  type Pose,
} from './motion.js';
import { rigPart, rigOf, type Rig } from './rigs.js';
import { DEFAULT_LINE_COLOR, limbWidth, OUTLINE_PX, outlineFor } from './outline.js';
import { DAYLIGHT, shadePart, silhouette, type Light } from './shade.js';
import { endBody, endOf, endPhase, endSquash } from './ends.js';
import { applyColors, n, spanAt, topLevelPieces, verticalExtent } from './svg.js';
import type { ActorState } from './timeline.js';
import type { Character, Facing, Verb } from './types.js';

/** Full pose for an actor at this instant, without its springs (they need the whole shot). */
export function poseFor(actor: ActorState, t: number): Pose {
  const rig = rigOf(actor.character);
  const sat = actor.sit > 0 || actor.lie > 0;
  const loco = sat ? 'idle' : actor.locomotion;
  const pose = basePose(rig, loco, actor.locoT, actor.phase, actor.travel, actor.character.height);
  // The floor under the seat, in the character's own units.
  const seat = actor.seat / ((actor.character.height / rig.height) * actor.scale);
  // A person on a raised seat even before sitting has begun: the pose puts the feet on the
  // floor. An animal stands on the seat itself, having hopped up, and so does a person who
  // stood on it (jumped up onto a branch): they sit down from there and get up there.
  const climbs = seat > 0 && rig.name === 'humanoid' && !actor.perched;
  if (sat || climbs) applyVerb(rig, pose, 'sit', actor.sit, seat);
  if (sat && actor.perched) pose.dy -= seat * (1 - easeInOut(actor.sit));
  if (actor.lie > 0) applyVerb(rig, pose, 'lie', actor.lie, seat);
  // Carrying: the arm that holds hangs a little forward and swings less, under the weight.
  // Climbing, both hands are on the rungs and what the near one holds goes up with it.
  if (actor.holding && rig.name === 'humanoid' && loco !== 'climb') {
    const arms = actor.hands
      ? [...(actor.hands.near ? ['armR'] : []), ...(actor.hands.far ? ['armL'] : [])]
      : ['armR'];
    for (const arm of arms) {
      pose.rot[arm] = 0.35 * (pose.rot[arm] ?? 0) - 12;
      pose.bend[arm] = -20;
    }
  }
  const head = rig.name === 'simple' ? 'body' : 'head';
  if (actor.look) pose.rot[head] = (pose.rot[head] ?? 0) + actor.look;
  if (actor.take) applyTake(rig, pose, actor.take.emotion, actor.take.u);
  if (actor.knock) applyKnock(rig, pose, actor.knock.away, actor.knock.u);
  for (const v of actor.verbs)
    applyVerb(rig, pose, v.verb, v.u, 0, v.to, v.span, v.loose, v.handOver, v.reach, v);
  // A sail in the hand leaning in the wind (an umbrella, a flag) pulls the arm after it.
  if (actor.blown && rig.name === 'humanoid' && loco !== 'climb')
    giveToSail(rig, pose, actor.blown);
  // An arrow left on the string of a lowered bow: the bow held so it points at the floor.
  if (actor.nocked && !pose.bow)
    pose.bow = { deg: NOCKED_DOWN, turn: 1, draw: 0, raise: 0, hand: 1 };
  // A bow in the hand is held still, so its string stays on its tips.
  if (actor.heldBy && actor.character.bowstring) pose.sy = 1;
  // Turning round: the body narrows through the mirror and stretches a touch as it does,
  // and the face comes round through front-on.
  if (actor.turn) {
    pose.sy *= 1 + 0.04 * Math.sin(Math.PI * actor.turn.u);
    if (actor.turn.from !== actor.facing) pose.yaw *= Math.abs(Math.cos(Math.PI * actor.turn.u));
    if (rig.name === 'quadruped' && actor.turn.from !== actor.facing)
      quadrupedTurn(rig, pose, actor.turn.u, loco !== 'idle' || sat);
  }
  // Going into the screen the face turns on round to side-on and then away; coming out of
  // it, round to the viewer.
  if (rig.turn && actor.view > 0) pose.yaw *= 1 - actor.view;
  // What hangs down the back goes behind the body over the middle of the turn, rather than
  // all at once.
  if (rig.turn && actor.view > TOWARD[0])
    pose.toward = easeInOut(clamp01((actor.view - TOWARD[0]) / (TOWARD[1] - TOWARD[0])));
  // A limb swinging toward or away from the viewer is foreshortened. A bent leg comes out
  // a little shorter than it was, so the body comes down by as much as its lowest foot rose.
  if (rig.turn && actor.view) {
    const lowest = () => Math.max(...rig.feet.map((leg) => footPoint(rig, pose, leg)[1]));
    const before = lowest();
    pose.depth = 0.75 * Math.abs(actor.view);
    pose.dy += before - lowest();
  }
  if (rig.turn && actor.view < 0) {
    const away = -actor.view;
    if (away < 0.5) pose.yaw += (2 - pose.yaw) * 2 * away;
    else pose.back = true;
  }
  // An animal up a trunk is tipped up the slope, about its feet, which stay on the bark.
  if (!rig.turn && actor.ascent) {
    // Tipping up over the first stretch of the climb and back level over the last.
    const tr = actor.travel;
    const ease = tr ? easeInOut(clamp01(Math.min(tr.dist, tr.total - tr.dist) / TIP)) : 1;
    const deg = -climbTilt(actor.ascent) * ease;
    const a = (deg * Math.PI) / 180;
    pose.spin += deg;
    pose.dx += (rig.height / 2) * Math.sin(a);
    pose.dy += (rig.height / 2) * (1 - Math.cos(a));
  }
  // A tail does not go through the floor: lying or sitting, it curls up and lies along it.
  keepOffFloor(rig, pose, 'tail');
  // Eating, the mouth chews open and shut as it flaps in talk; a line said meanwhile wins.
  const chew = actor.talking ? undefined : chewing(actor.verbs);
  pose.face = resolveFace(actor.character.parts, {
    back: pose.back,
    emotion: actor.emotion,
    overrides: actor.face,
    talking: actor.talking || chew !== undefined,
    mouth: chew ?? actor.mouth,
    t,
    phase: actor.phase,
    // A take starts with a blink.
    blink: !!actor.take && actor.take.u > 0.04 && actor.take.u < 0.22,
  });
  const laugh = actor.verbs.find((v) => v.verb === 'laugh');
  if (laugh && !actor.talking)
    laughFace(
      actor.character.parts,
      pose.face,
      actor.face,
      laugh.u,
      laugh.span ?? 1,
      laugh.amount ?? AMOUNT.laugh!
    );
  // An arm drawn in a pose of its own is held as drawn, unless a verb takes its hand.
  const busy = new Set<string>(loco === 'climb' ? ['armL', 'armR'] : []);
  for (const v of actor.verbs)
    if (TWO_HANDS.has(v.verb)) ['armL', 'armR'].forEach((arm) => busy.add(arm));
    else if (HAND_VERBS.has(v.verb)) busy.add(v.far ? 'armL' : 'armR');
  holdDrawnArms(actor.character, pose, busy);
  beatWings(
    actor.character,
    pose,
    loco === 'fly',
    (actor.locoT * WINGBEAT.hz + actor.phase) % 1,
    actor.face
  );
  return pose;
}

/** Verbs that take a hand somewhere (the near one, or the far one they name), and those that take both. */
const HAND_VERBS: ReadonlySet<Verb> = new Set<Verb>([
  'wave',
  'point',
  'pickup',
  'putdown',
  'give',
  'wipe',
  'hold',
  'strike',
  'eat',
]);
const TWO_HANDS: ReadonlySet<Verb> = new Set<Verb>(['aim', 'swim', 'dig']);

/**
 * Arms showing a variant drawn in a pose of its own (`Character.hands`): held as drawn,
 * moving only with the body, since turning or bending a drawing of a raised arm about the
 * hanging arm's elbow tears it; an arm in `busy` (a verb is taking its hand somewhere) goes
 * back to its default drawing for the verb to move.
 */
export function holdDrawnArms(character: Character, pose: Pose, busy: Set<string>): void {
  for (const [arm, points] of Object.entries(character.hands ?? {})) {
    const part = character.parts[arm];
    if (typeof part !== 'object' || !points[pose.face[arm]]) continue;
    if (busy.has(arm)) pose.face[arm] = pickVariant(part, arm, []);
    else {
      pose.rot[arm] = 0;
      pose.bend[arm] = 0;
    }
  }
}

/** Canonical units of a climb an animal takes to tip up the slope, and to come level. */
const TIP = 40;

/** Wing beats a second, and how far a wing swings either side of its drawing (degrees). */
const WINGBEAT = { hz: 2.4, deg: 40 };

/**
 * Wings (`flaps`) beat while flying, `cycle` (0..1) through a beat: a quicker downstroke
 * than upstroke, the body lifting a little on each downstroke. Spread in the air, folded at
 * rest, unless a `face` action (in `overrides`) says otherwise.
 */
export function beatWings(
  character: Character,
  pose: Pose,
  flying: boolean,
  cycle: number,
  overrides: Record<string, string> = {}
): void {
  const wings = character.flaps ?? [];
  if (!wings.length) return;
  // Down over the first 40% of the beat, up over the rest: 1 is the top of the stroke. A
  // wing drawn reaching back from the shoulder turns tip-up for a positive angle.
  const down = cycle < 0.4;
  const stroke = down
    ? Math.cos((Math.PI * cycle) / 0.4)
    : -Math.cos((Math.PI * (cycle - 0.4)) / 0.6);
  for (const wing of wings) {
    const part = character.parts[wing];
    if (part && typeof part !== 'string' && !overrides[wing]) {
      const want = flying ? 'spread' : 'folded';
      if (part[want] !== undefined) pose.face[wing] = want;
    }
    if (flying) pose.rot[wing] = (pose.rot[wing] ?? 0) + WINGBEAT.deg * stroke;
  }
  // Each downstroke lifts the body a little.
  if (flying && down) pose.dy -= 3 * Math.sin((Math.PI * cycle) / 0.4);
}

/**
 * Turn a chain part (a tail) up just far enough that its tip stays on or over the floor:
 * the smallest turn either way that does it, up to a right angle and a third.
 */
export function keepOffFloor(rig: Rig, pose: Pose, part: string): void {
  const link = rig.links?.[part];
  if (!link) return;
  const floor = rig.height - pose.dy;
  const tipY = () => toRoot(rig, pose, part, link.tip)[1];
  if (tipY() <= floor) return;
  const base = pose.rot[part] ?? 0;
  for (let d = 3; d <= 120; d += 3)
    for (const sign of [1, -1]) {
      pose.rot[part] = base + sign * d;
      if (tipY() <= floor) return;
    }
  pose.rot[part] = base;
}

const FACE_PARTS = new Set(['face', 'eyes', 'mouth']);

/**
 * Outline width in canonical units: the same line on screen for every character at scale 1,
 * so a 90px mouse and a 300px giant look drawn with the same pen. Perspective scale thins it.
 */
export function outlineWidth(character: Character): number {
  const rig = rigOf(character);
  return OUTLINE_PX / (character.height / rig.height);
}

/** A part and its parents, root first. */
function chainOf(rig: Rig, name: string): string[] {
  const chain: string[] = [];
  let cur: string | undefined = name;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    chain.unshift(cur);
    cur = rigPart(rig, cur).parent;
  }
  return chain;
}

/**
 * Undo one part's own move off its parent (its offset and turn about its pivot): what is
 * drawn in the parent's frame, seen from the part's. Foreshortening is left out.
 */
function unLink(rig: Rig, pose: Pose, name: string): string {
  const [px, py] = rigPart(rig, name).pivot;
  const [ox, oy] = partOffset(rig, pose, name);
  const [rot] = swingOf(rig, pose, name);
  return `rotate(${n(-rot)} ${px} ${py}) translate(${n(-ox)} ${n(-oy)})`;
}

/** How far the pose has turned a part, in degrees, its parents' turns included. */
function turnOf(rig: Rig, pose: Pose, name: string): number {
  return chainOf(rig, name).reduce((sum, p) => sum + swingOf(rig, pose, p)[0], pose.spin);
}

function transformChain(rig: Rig, pose: Pose, name: string): string {
  let out = '';
  for (const p of chainOf(rig, name)) {
    const rp = rigPart(rig, p);
    const off = partOffset(rig, pose, p);
    const [rot, len] = swingOf(rig, pose, p);
    if (off[0] || off[1]) out += `translate(${n(off[0])} ${n(off[1])}) `;
    if (rot) out += `rotate(${n(rot)} ${rp.pivot[0]} ${rp.pivot[1]}) `;
    if (len !== 1) out += `translate(0 ${n(rp.pivot[1] * (1 - len))}) scale(1 ${n(len)}) `;
    // What hangs from a chain part goes with its last link.
    const link = p !== name ? rig.links?.[p] : undefined;
    if (link) {
      const angles = linkAngles(link, pose, p);
      link.joints.forEach(([jx, jy], i) => {
        if (angles[i + 1]) out += `rotate(${n(angles[i + 1])} ${n(jx)} ${n(jy)}) `;
      });
    }
  }
  return out.trim();
}

/**
 * The turn (`Rig.turn`) of one part as a transform in its own frame: the face narrowed
 * about the centre line and slid toward the way the character faces, the body narrowed.
 */
function turnPart(rig: Rig, pose: Pose, name: string): string {
  const turn = rig.turn;
  if (!turn) return '';
  const narrow = (k: number, dx = 0) =>
    k === 1 && !dx ? '' : `translate(${n(turn.centre * (1 - k) + dx)} 0) scale(${n(k)} 1)`;
  if (turn.body.includes(name)) return narrow(bodyWidth(rig, pose));
  if (!turn.parts.includes(name)) return '';
  return narrow(1 - (1 - turn.narrow) * pose.yaw, turn.shift * pose.yaw);
}

/**
 * The radius of a bent limb's joint disc: as wide as the limb is drawn across the joint
 * (else its stroke, or a typical width). A limb wider there, or off to one side, shows the
 * corners of its cut when it bends.
 */
export function jointRadius(svg: string, [kx, ky]: [number, number]): number {
  const span = spanAt(svg, ky, kx);
  return (span ? (span[1] - span[0]) / 2 : limbWidth(svg) / 2 || 9) + 1.5;
}

/**
 * A limb bent at the knee or elbow: drawn twice, cut across the joint, the lower half turned
 * by `bend`, each with a disc round the joint so no gap opens; both outlines go down before
 * either fill, so no line crosses where the halves meet.
 */
function bentLimb(
  id: string,
  joint: [number, number],
  bend: number,
  svg: string,
  under: string,
  line: number,
  shade: (frag: string, extra?: number) => string,
  draw: 'all' | 'lines' | 'fills' = 'all'
): string {
  const [kx, ky] = joint;
  const r = jointRadius(svg, joint);
  const clip = (key: string, lower: boolean, radius: number) =>
    `<clipPath id='${id}-${key}'><rect x='-1000' y='${lower ? ky : -1000}' width='3000' height='${lower ? 2000 : ky + 1000}'/><circle cx='${kx}' cy='${ky}' r='${n(radius)}'/></clipPath>`;
  const half = (key: string, inner: string) => `<g clip-path='url(#${id}-${key})'>${inner}</g>`;
  const turned = (inner: string) => `<g transform='rotate(${n(bend)} ${kx} ${ky})'>${inner}</g>`;
  // A shape wholly below the joint (a paw, a shoe) stays out of the upper half, and one
  // wholly above it out of the lower: the disc round the joint would otherwise catch its
  // edge and draw that sliver unturned, a spike beside the knee.
  const side = (frag: string, lower: boolean) =>
    topLevelPieces(frag)
      .filter((p) => {
        const e = verticalExtent(p);
        return !e || (lower ? e[1] > ky : e[0] < ky);
      })
      .join('');
  // Each half is shaded as it lies: the lower one turned by the bend as well.
  const upper = side(svg, false);
  const lower = side(svg, true);
  const lines =
    `<defs>${clip('ul', false, r + line)}${clip('ll', true, r + line)}</defs>` +
    half('ul', side(under, false)) +
    turned(half('ll', side(under, true)));
  const fills =
    `<defs>${clip('uf', false, r)}${clip('lf', true, r)}</defs>` +
    half('uf', upper + shade(upper)) +
    turned(half('lf', lower + shade(lower, bend)));
  if (draw === 'lines') return under ? lines : '';
  if (draw === 'fills') return fills;
  return (under ? lines : '') + fills;
}

/**
 * A part that bends along its length (`Rig.links`): drawn once per link, cut square at its
 * joints and turned by the links up to its own, discs and outlines as for `bentLimb`.
 */
function chainedPart(
  id: string,
  link: Link,
  angles: number[],
  svg: string,
  under: string,
  line: number,
  shade: (frag: string, extra?: number) => string,
  draw: 'all' | 'lines' | 'fills' = 'all'
): string {
  const far = 4000;
  const deg = ([dx, dy]: [number, number]) => (Math.atan2(dy, dx) * 180) / Math.PI;
  // Past joint i (the tip's side of its cut), or short of it, and the disc round it.
  const clip = (key: string, i: number, past: boolean, pad: number) => {
    const [jx, jy] = link.joints[i];
    const x = past ? 0 : -far;
    return (
      `<clipPath id='${id}-${key}'><rect x='${x}' y='${-far}' width='${far}' height='${2 * far}' ` +
      `transform='translate(${n(jx)} ${n(jy)}) rotate(${n(deg(link.dirs[i]))})'/>` +
      `<circle cx='${n(jx)}' cy='${n(jy)}' r='${n(link.radii[i] + 1.5 + pad)}'/></clipPath>`
    );
  };
  const links = link.joints.length + 1;
  const piece = (kind: 'l' | 'f', inner: string, pad: number) => {
    let defs = '';
    let out = '';
    for (let k = 0; k < links; k++) {
      // Inside out: the cut short of the next joint, then the one past this link's own.
      let g =
        kind === 'f'
          ? inner +
            shade(
              inner,
              angles.slice(1, k + 1).reduce((s, a) => s + a, 0)
            )
          : inner;
      if (k < links - 1) {
        defs += clip(`${kind}${k}b`, k, false, pad);
        g = `<g clip-path='url(#${id}-${kind}${k}b)'>${g}</g>`;
      }
      if (k > 0) {
        defs += clip(`${kind}${k}a`, k - 1, true, pad);
        g = `<g clip-path='url(#${id}-${kind}${k}a)'>${g}</g>`;
      }
      // Turned by every joint up to its own, the root's outermost.
      for (let i = k; i >= 1; i--) {
        const [jx, jy] = link.joints[i - 1];
        if (angles[i]) g = `<g transform='rotate(${n(angles[i])} ${n(jx)} ${n(jy)})'>${g}</g>`;
      }
      out += g;
    }
    return `<defs>${defs}</defs>${out}`;
  };
  const lines = under ? piece('l', under, line) : '';
  if (draw === 'lines') return lines;
  const fills = piece('f', svg, 0);
  if (draw === 'fills') return fills;
  return lines + fills;
}

/** Over this stretch of a turn toward the viewer, what hangs down the back goes behind. */
const TOWARD = [0.2, 0.8];

/** A part hung behind the head: a plait, down the back. */
function hungBehind(rig: Rig, name: string): boolean {
  const part = rigPart(rig, name);
  const { head, torso } = rig.parts;
  return !!torso && !!head && part.parent === 'head' && part.z < head.z;
}

/**
 * Where a part is drawn, back to front. Facing the viewer, a part hung behind the head goes
 * just behind the torso: a plait down the back is hidden by the body, not laid over it.
 */
function zOf(rig: Rig, pose: Pose, name: string): number {
  if (pose.toward && hungBehind(rig, name)) return rig.parts.torso.z - 0.05;
  return rigPart(rig, name).z;
}

/**
 * Draw the character's parts in canonical coordinates with the given pose, shaded by
 * `light` (none for `null`) as seen from `side` (1 facing right, -1 mirrored to the left);
 * with `only`, just the parts it picks (an archer drawn in two passes, round the string).
 */
export function characterBody(
  character: Character,
  pose: Pose,
  light: Light | null = DAYLIGHT,
  side = 1,
  only?: (part: string) => boolean
): string {
  const rig = rigOf(character);
  // What each part is fused into, this pose: a loose part (`Pose.loose`) is drawn whole.
  const fuse = (name: string) => (pose.loose?.includes(name) ? undefined : rig.fuse[name]);
  // Part way round to the viewer, a plait is drawn behind the body and, fading, where it was.
  const fading = (name: string) => pose.toward! < 1 && hungBehind(rig, name);
  const names = [
    ...Object.keys(character.parts).map((name) => ({ name, z: zOf(rig, pose, name), fade: 0 })),
    ...(pose.toward
      ? Object.keys(character.parts)
          .filter(fading)
          .map((name) => ({ name, z: rigPart(rig, name).z, fade: pose.toward! }))
      : []),
  ].sort((a, b) => a.z - b.z);
  const line = character.colors.line ?? DEFAULT_LINE_COLOR;
  const width = outlineWidth(character);
  const drawn: {
    name: string;
    tf: string;
    svg: string;
    under: string;
    /** The shading of (a piece of) this part, turned `extra` degrees further. */
    shade: (frag: string, extra?: number) => string;
    /** A copy fading out where it was (see `Pose.toward`): how far gone. */
    fade: number;
  }[] = [];
  for (const { name, fade } of names) {
    if (only && !only(name)) continue;
    const part = character.parts[name];
    const svg = typeof part === 'string' ? part : part[pose.face[name] ?? Object.keys(part)[0]];
    if (!svg) continue;
    const coloured = applyColors(svg, character.colors);
    // The face is detail on top of the head: a lighter line, or it looks stamped on.
    const under = character.outline
      ? outlineFor(coloured, line, FACE_PARTS.has(name) ? width / 2 : width)
      : '';
    // Seen from behind there is no face.
    if (pose.back && rig.turn?.parts.includes(name)) continue;
    const tf = [transformChain(rig, pose, name), turnPart(rig, pose, name)]
      .filter(Boolean)
      .join(' ');
    // A part fused into its parent (a quadruped's head into its body) shades with it.
    const into = fuse(name);
    const parent = into && character.parts[into];
    const joined =
      typeof parent === 'string' && rigPart(rig, name).parent === into
        ? `<g transform='${unLink(rig, pose, name)}'>${silhouette(applyColors(parent, character.colors), line)}</g>`
        : '';
    const rot = turnOf(rig, pose, name);
    const shade = (frag: string, extra = 0) =>
      light && character.shade && !FACE_PARTS.has(name)
        ? shadePart(frag, rot + extra, side, light, rig, line, joined, name in rig.bends)
        : '';
    drawn.push({ name, tf, svg: coloured, under, shade, fade });
  }
  const group = (name: string, tf: string, inner: string, fade = 0) =>
    `<g class='part-${name}'${tf ? ` transform='${tf}'` : ''}${fade ? ` opacity='${n(1 - fade)}'` : ''}>${inner}</g>`;
  // A fused part's outline goes down just before the part it joins, so that part's fill
  // covers the line where they overlap; the fused part's own fill still draws in its turn.
  const present = new Set(drawn.map((d) => d.name));
  let out = '';
  for (const d of drawn) {
    const limb = (f: (typeof drawn)[number], draw: 'all' | 'lines' | 'fills') => {
      const link = rig.links?.[f.name];
      if (link) {
        const angles = linkAngles(link, pose, f.name);
        if (!angles.slice(1).some(Boolean)) return '';
        const id = `tk-chain-${character.id}-${f.name}`;
        return chainedPart(id, link, angles, f.svg, f.under, width, f.shade, draw);
      }
      const joint = rig.bends[f.name] ?? (f.name === 'torso' ? rig.waist : undefined);
      const bend = pose.bend[f.name];
      if (!joint || !bend) return '';
      const id = `tk-bend-${character.id}-${f.name}`;
      return bentLimb(id, joint, bend, f.svg, f.under, width, f.shade, draw);
    };
    for (const f of drawn)
      if (f.under && fuse(f.name) === d.name)
        out += group(`${f.name}-line`, f.tf, limb(f, 'lines') || f.under);
    const fused = fuse(d.name) && present.has(fuse(d.name)!);
    const inner =
      limb(d, fused ? 'fills' : 'all') || (fused ? '' : d.under) + d.svg + d.shade(d.svg);
    out += group(d.name, d.tf, inner, d.fade);
  }
  let body = out;
  if (pose.spin) {
    body = `<g transform='rotate(${n(pose.spin)} ${rig.width / 2} ${rig.height / 2})'>${body}</g>`;
  }
  const root: string[] = [];
  if (pose.dx || pose.dy) root.push(`translate(${n(pose.dx)} ${n(pose.dy)})`);
  if (pose.sx !== 1 || pose.sy !== 1)
    root.push(
      `translate(${rig.width / 2} ${rig.height}) scale(${n(pose.sx)} ${n(pose.sy)}) translate(${-rig.width / 2} ${-rig.height})`
    );
  return root.length ? `<g transform='${root.join(' ')}'>${body}</g>` : body;
}

/**
 * The mirror as a signed horizontal scale: 1 right, -1 left, squashed through a turn (never
 * quite flat). A character whose face turns (`Rig.turn`) squashes far less: the face carries it.
 */
export function sideOf(actor: Pick<ActorState, 'facing' | 'turn' | 'character'>): number {
  const to = actor.facing === 'left' ? -1 : 1;
  if (!actor.turn || actor.turn.from === actor.facing) return to;
  const rig = rigOf(actor.character);
  const quad = rig.name === 'quadruped';
  // An animal's body swings round eased, slow out of side-on and back into it, and seen
  // end-on it is still about a third as wide as it is long.
  const u = quad ? easeInOut(actor.turn.u) : actor.turn.u;
  const least = rig.turn ? 0.72 : quad ? 0.45 : 0.12;
  return (u < 0.5 ? -to : to) * Math.max(least, Math.abs(Math.cos(Math.PI * u)));
}

/** Place a posed character in the world at feet point (x, y). */
export function placeCharacter(
  character: Character,
  body: string,
  x: number,
  y: number,
  scale: number,
  facing: Facing | number,
  opacity = 1
): string {
  const rig = rigOf(character);
  const s = (character.height / rig.height) * scale;
  const side = typeof facing === 'number' ? facing : facing === 'left' ? -1 : 1;
  const flip = side !== 1 ? ` scale(${n(side)} 1)` : '';
  // translate so the feet point lands on (x, y); flip about the box centre line.
  const tf = `translate(${n(x)} ${n(y)}) scale(${n(s)})${flip} translate(${-rig.width / 2} ${-rig.height})`;
  const op = opacity < 1 ? ` opacity='${n(opacity)}'` : '';
  return `<g class='actor actor-${character.id}' transform='${tf}'${op}>${body}</g>`;
}

/**
 * What an actor looks like now, in its box, and the signed horizontal scale to place it
 * with: its side view, turned and posed, or, walking up or down the screen, its end-on
 * drawing (ends.ts), never mirrored. Through the swap from one to the other it narrows.
 */
export function drawnBody(
  actor: ActorState,
  pose: Pose,
  light: Light | null,
  only?: (part: string) => boolean
): { body: string; side: number } {
  const c = actor.character;
  const squash = c.ends ? endSquash(c, actor.view) : 1;
  const end = c.ends && endOf(c, actor.view);
  if (end) {
    const phase = endPhase(c, actor.locomotion, actor.travel);
    return { body: endBody(c, end, actor.locomotion, phase, light), side: squash };
  }
  const side = sideOf(actor);
  return { body: characterBody(c, pose, light, Math.sign(side) || 1, only), side: side * squash };
}

export function renderActor(
  actor: ActorState,
  t: number,
  pose = poseFor(actor, t),
  light: Light = DAYLIGHT,
  only?: (part: string) => boolean
): string {
  if (!actor.visible || actor.opacity <= 0) return '';
  const drawn = drawnBody(actor, pose, light, only);
  const side = drawn.side;
  let body = drawn.body;
  // A bow drawn: its limbs bent further back.
  if (actor.flex) body = `<g transform='${bowFlex(actor.character, actor.flex).tf}'>${body}</g>`;
  // An arrow stuck in something: the head, gone in, is not seen.
  if (actor.bury) {
    const id = `tk-bury-${actor.id}`;
    body = `<defs><clipPath id='${id}'>${buryClip(actor.character, actor.bury)}</clipPath></defs><g clip-path='url(#${id})'>${body}</g>`;
  }
  return tilted(
    actor,
    placeCharacter(actor.character, body, actor.x, actor.y, actor.scale, side, actor.opacity)
  );
}

/**
 * A drawn bow's limbs bent back by `k` (0..1): the drawing stretched across the line of its
 * string about the grip, so the tips come back toward the archer, and a little shorter. As
 * an SVG transform in the bow's box, and as the same map on a point of it.
 */
export function bowFlex(
  bow: Character,
  k: number
): { tf: string; map: (p: [number, number]) => [number, number] } {
  const rig = rigOf(bow);
  const [gx, gy] = bow.grip ?? [rig.width / 2, rig.height / 2];
  const [[ax, ay], [bx, by]] = bow.bowstring ?? [
    [gx, 0],
    [gx, rig.height],
  ];
  // The string's line from vertical, and the stretch across it and along it.
  const a = Math.atan2(by - ay, bx - ax) - Math.PI / 2;
  const across = 1 + 0.22 * k;
  const along = 1 - 0.05 * k;
  const deg = (a * 180) / Math.PI;
  const tf = `translate(${n(gx)} ${n(gy)}) rotate(${n(deg)}) scale(${n(across)} ${n(along)}) rotate(${n(-deg)}) translate(${n(-gx)} ${n(-gy)})`;
  const map = ([x, y]: [number, number]): [number, number] => {
    const c = Math.cos(a);
    const s = Math.sin(a);
    // Into the string's frame, stretched, and back.
    const dx = x - gx;
    const dy = y - gy;
    const u = (c * dx + s * dy) * across;
    const v = (-s * dx + c * dy) * along;
    return [gx + c * u - s * v, gy + s * u + c * v];
  };
  return { tf, map };
}

/**
 * The part of an arrow left in sight once `bury` box units of it, from the head back, have
 * gone into what it hit: a half-plane square to its shaft, in the arrow's box.
 */
function buryClip(arrow: Character, bury: number): string {
  const rig = rigOf(arrow);
  const [gx, gy] = arrow.grip ?? [rig.width / 2, rig.height / 2];
  const [tx, ty] = arrow.tip ?? [gx, 0];
  const len = Math.hypot(tx - gx, ty - gy) || 1;
  const ex = (tx - gx) / len;
  const ey = (ty - gy) / len;
  const cut = len - bury;
  const far = 4000;
  const pt = (s: number, w: number) => `${n(gx + ex * s - ey * w)},${n(gy + ey * s + ex * w)}`;
  return `<polygon points='${pt(-far, -far)} ${pt(cut, -far)} ${pt(cut, far)} ${pt(-far, far)}'/>`;
}

/**
 * What the engine draws over an actor in the scene for archery: a bow's string (straight,
 * or pulled back into a V to the drawing hand) and the streak behind an arrow in flight.
 */
export function renderArchery(actor: ActorState): string {
  if (!actor.visible || actor.opacity <= 0) return '';
  let out = '';
  const op = actor.opacity < 1 ? ` opacity='${n(actor.opacity)}'` : '';
  const str = actor.bowstring;
  if (str) {
    const d = `M${n(str.a.x)} ${n(str.a.y)} L${n(str.apex.x)} ${n(str.apex.y)} L${n(str.b.x)} ${n(str.b.y)}`;
    const line = actor.character.colors.line ?? DEFAULT_LINE_COLOR;
    out +=
      `<path d='${d}' fill='none' stroke='${line}' stroke-width='${n(str.width * 2.2)}' stroke-linecap='round' stroke-linejoin='round'${op}/>` +
      `<path d='${d}' fill='none' stroke='#f4ead2' stroke-width='${n(str.width)}' stroke-linecap='round' stroke-linejoin='round'${op}/>`;
  }
  const st = actor.streak;
  if (st)
    out +=
      `<defs><linearGradient id='tk-streak-${actor.id}' gradientUnits='userSpaceOnUse' x1='${n(st.x1)}' y1='${n(st.y1)}' x2='${n(st.x2)}' y2='${n(st.y2)}'>` +
      `<stop offset='0' stop-color='#fff' stop-opacity='0.75'/><stop offset='1' stop-color='#fff' stop-opacity='0'/></linearGradient></defs>` +
      `<path d='M${n(st.x1)} ${n(st.y1)} L${n(st.x2)} ${n(st.y2)}' stroke='url(#tk-streak-${actor.id})' stroke-width='${n(st.w)}' stroke-linecap='round'/>`;
  return out ? `<g class='archery'>${out}</g>` : '';
}

/** Earth colours for the clods a `dig` throws up, dark and wet to dry and pale. */
const SOIL = ['#4f3521', '#6b4a2e', '#8a6440', '#a98457'];

/**
 * The clods and dust a `dig` throws up where the blade went in (`ActorState.soil`), mostly
 * back toward the digger; a `strike` on the ground throws dust and a few. Each blow's spray
 * is its own (hash01 of its salt).
 */
export function renderSoil(actor: ActorState): string {
  if (!actor.soil || !actor.visible) return '';
  let out = '';
  for (const b of actor.soil) {
    const u = b.age / SOIL_TIME;
    const s = b.scale;
    // The dust: a flat cloud low over the spot, swelling and fading.
    const dr = (18 + 34 * easeOut(u)) * s;
    const dop = 0.55 * (1 - u) * Math.min(1, u * 6);
    out += `<ellipse cx='${n(b.x - b.side * 6 * s * u)}' cy='${n(b.y - 6 * s - 4 * s * u)}' rx='${n(dr)}' ry='${n(dr * 0.38)}' fill='#b99a72' opacity='${n(dop)}'/>`;
    for (let i = 0; i < b.clods; i++) {
      const h = (k: string) => hash01(`${b.salt}:clod:${i}:${k}`);
      // Launched up and out, most of them back toward the digger; under gravity they come
      // down onto the floor by the spot and lie there a moment before the next blow.
      const vx = (h('vx') * 2 - 0.65) * -b.side * 150 * s;
      const vy = -(170 + 230 * h('vy')) * s;
      const g = 1100 * s;
      const fly = Math.min(b.age, (-2 * vy) / g);
      const x = b.x + vx * fly + (h('x0') - 0.5) * 14 * s;
      const y = Math.min(b.y, b.y + vy * fly + 0.5 * g * fly * fly) - 2 * s;
      const r = (3 + 4.5 * h('r')) * s;
      const op = u < 0.75 ? 1 : 1 - (u - 0.75) / 0.25;
      const col = SOIL[Math.floor(h('c') * SOIL.length)];
      out += `<ellipse cx='${n(x)}' cy='${n(y)}' rx='${n(r * 1.15)}' ry='${n(r * 0.85)}' fill='${col}' stroke='#2e2218' stroke-width='${n(0.8 * s)}' opacity='${n(op)}'/>`;
    }
  }
  return `<g class='soil'>${out}</g>`;
}

/** A carried prop swung by the hand that holds it (`ActorState.tilt`): turned about the grip. */
export function tilted(actor: Pick<ActorState, 'tilt'>, svg: string): string {
  const k = actor.tilt;
  if (!k || !svg) return svg;
  return `<g transform='rotate(${n(k.deg)} ${n(k.x)} ${n(k.y)})'>${svg}</g>`;
}

/** Whether a character casts a ground shadow (see `Character.shadow`). */
export function castsShadow(character: Character): boolean {
  return character.shadow ?? character.rig !== 'simple';
}

/** The soft fill every ground shadow uses; a frame defines it once. */
export const SHADOW_DEFS =
  "<radialGradient id='tk-shadow'><stop offset='0' stop-color='#000' stop-opacity='0.45'/>" +
  "<stop offset='0.6' stop-color='#000' stop-opacity='0.32'/>" +
  "<stop offset='1' stop-color='#000' stop-opacity='0'/></radialGradient>";

/** A ground shadow under the feet point, as wide as the stance; smaller and fainter the higher the body is lifted. */
export function shadowSvg(
  character: Character,
  pose: Pose,
  x: number,
  y: number,
  scale: number,
  side: number,
  opacity = 1,
  wide = 1
): string {
  const rig = rigOf(character);
  const s = (character.height / rig.height) * scale;
  const k = 1 / (1 + Math.max(0, -pose.dy) / 120);
  const rx = (rig.shadow / 2) * s * Math.abs(pose.sx) * k * (pose.shadow?.scale ?? 1) * wide;
  const o = opacity * k * k;
  if (rx <= 0 || o <= 0.01) return '';
  const op = o < 1 ? ` opacity='${n(o)}'` : '';
  const cx = x + s * side * (pose.dx + (pose.shadow?.dx ?? 0));
  return `<ellipse cx='${n(cx)}' cy='${n(y)}' rx='${n(rx)}' ry='${n(rx * 0.2)}' fill='url(#tk-shadow)'${op}/>`;
}

/** An actor's ground shadow: none while it flies, is carried, or is hidden. */
export function renderShadow(actor: ActorState, pose: Pose): string {
  if (!actor.visible || actor.opacity <= 0 || !castsShadow(actor.character)) return '';
  if (actor.heldBy || actor.locomotion === 'fly' || actor.locomotion === 'climb') return '';
  return shadowSvg(
    actor.character,
    pose,
    actor.x,
    // Under the feet: a person's on the floor below a raised seat until sat on it.
    actor.y +
      (rigOf(actor.character).name === 'humanoid' && !actor.perched
        ? actor.seat * (1 - actor.sit)
        : 0),
    actor.scale,
    sideOf(actor),
    actor.opacity,
    // End-on (ends.ts), an animal is about as wide as it is deep, not as long.
    actor.character.ends
      ? endOf(actor.character, actor.view)
        ? END_WIDE
        : endSquash(actor.character, actor.view)
      : 1
  );
}

/** An end-on animal's ground shadow, as a share of its side-on one. */
const END_WIDE = 0.6;

/** A point in the actor's box, through the pose's root (not its spin), in the scene. */
function boxToScene(
  actor: ActorState,
  pose: Pose,
  [bx, by]: [number, number]
): { x: number; y: number } {
  const rig = rigOf(actor.character);
  const s = (actor.character.height / rig.height) * actor.scale;
  // The root transforms the composer applies: scale about the feet, then the body offset.
  const x = pose.sx * (bx - rig.width / 2) + pose.dx;
  const y = pose.sy * (by - rig.height) + pose.dy;
  return { x: actor.x + s * sideOf(actor) * x, y: actor.y + s * y };
}

/** Where a point in the scene is in the actor's box: boxToScene the other way. */
function sceneToBox(actor: ActorState, pose: Pose, p: { x: number; y: number }): [number, number] {
  const rig = rigOf(actor.character);
  const s = (actor.character.height / rig.height) * actor.scale;
  return [
    rig.width / 2 + ((p.x - actor.x) / (s * sideOf(actor)) - pose.dx) / pose.sx,
    rig.height + ((p.y - actor.y) / s - pose.dy) / pose.sy,
  ];
}

/**
 * Where a point in the scene lies on the part someone standing on this actor rides (its
 * rig's main one: a body, a torso), in that part's own coordinates, so it can be found again
 * once the actor has moved, turned, lain down or got up.
 */
export function sceneToPart(
  actor: ActorState,
  pose: Pose,
  p: { x: number; y: number }
): [number, number] {
  const rig = rigOf(actor.character);
  // For one pose the part is turned and shifted: undone from where three points land.
  const o = toRoot(rig, pose, rig.required, [0, 0]);
  const ex = toRoot(rig, pose, rig.required, [1, 0]);
  const ey = toRoot(rig, pose, rig.required, [0, 1]);
  const [a, c] = [ex[0] - o[0], ex[1] - o[1]];
  const [b, d] = [ey[0] - o[0], ey[1] - o[1]];
  const [bx, by] = sceneToBox(actor, pose, p);
  const [qx, qy] = [bx - o[0], by - o[1]];
  const det = a * d - b * c;
  return [(d * qx - b * qy) / det, (a * qy - c * qx) / det];
}

/** A point on the part someone rides (see sceneToPart), in the scene. */
export function partToScene(
  actor: ActorState,
  pose: Pose,
  point: [number, number]
): { x: number; y: number } {
  const rig = rigOf(actor.character);
  return boxToScene(actor, pose, toRoot(rig, pose, rig.required, point));
}

/** The share of a held sail's lean the holding arm turns by, about the shoulder. */
const SAIL_GIVE = 0.4;

/**
 * The holding arm giving to a sail the wind leans `deg` (clockwise, own frame): turned
 * about the shoulder by a share of it, carrying the hand downwind. The prop is placed from
 * the hand after, so its grip stays in it.
 */
function giveToSail(rig: Rig, pose: Pose, deg: number): void {
  const arm = rig.hold.part;
  const [sx, sy] = toRoot(rig, pose, arm, rigPart(rig, arm).pivot);
  const [hx, hy] = toRoot(rig, pose, arm, rig.hold.point);
  const len = Math.hypot(hx - sx, hy - sy);
  if (len < 1) return;
  pose.rot[arm] = (pose.rot[arm] ?? 0) - SAIL_GIVE * deg * ((hy - sy) / len);
}

/**
 * Where a carried prop is held (the rig's hold point, through the pose), in the scene; with
 * `far`, in the far hand (`Rig.farHold`), where the rig has one.
 */
export function holdPoint(actor: ActorState, pose: Pose, far = false): { x: number; y: number } {
  const rig = rigOf(actor.character);
  const hold = (far && rig.farHold) || rig.hold;
  return boxToScene(actor, pose, toRoot(rig, pose, hold.part, handIn(actor.character, hold, pose)));
}

/** Where a hand is in its arm as drawn now: an arm pose's own (`Character.hands`), else the rig's. */
export function handIn(
  character: Character,
  hold: { part: string; point: [number, number] },
  pose: Pose
): [number, number] {
  return character.hands?.[hold.part]?.[pose.face[hold.part]] ?? hold.point;
}

/**
 * The parts of the arm that holds (`Rig.hold`) and what hangs from it: the near arm, which
 * draws a bow's string, drawn over the string and the arrow (see compose.ts).
 */
export function onNearArm(rig: Rig, name: string): boolean {
  return chainOf(rig, name).includes(rig.hold.part);
}

/**
 * Top of the head in world space (for bubbles): the rig's speaker point, mirrored, carried
 * through the posture (sitting, lying down) so a bubble comes from a head that has sat back
 * or lies on the floor. Passing moves (a nod, a look) are left out, or the bubble would bob.
 */
export function actorHeadTop(actor: ActorState, pose: Pose): { x: number; y: number } {
  const rig = rigOf(actor.character);
  const s = (actor.character.height / rig.height) * actor.scale;
  let [sx, sy] = rig.speaker;
  if (rig.parts.head && (actor.sit > 0 || actor.lie > 0)) {
    const held = emptyPose();
    applyVerb(rig, held, 'sit', actor.sit);
    if (actor.lie > 0) applyVerb(rig, held, 'lie', actor.lie);
    [sx, sy] = toRoot(rig, held, 'head', rig.speaker);
  }
  const side = sideOf(actor);
  return {
    x: actor.x + (pose.dx + (sx - rig.width / 2)) * s * side,
    y: actor.y - rig.height * s + (pose.dy + sy) * s,
  };
}
