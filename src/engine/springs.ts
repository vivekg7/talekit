import { poseFor, sideOf } from './actor.js';
import { toRoot, type Pt } from './gait.js';
import type { Pose } from './motion.js';
import { rigPart, rigOf, type Rig } from './rigs.js';
import { resolveActor, type ActorState } from './timeline.js';
import type { Character, Project, Shot } from './types.js';
import { gusting, gustPhase, weatherAt } from './weather.js';

/**
 * Follow-through. Each spring part is a damped spring about its rest pose, pushed by the
 * acceleration of the point it hangs from: a tail trails when a walk starts, flicks past
 * on the stop, bounces with a landing. Integrated at a fixed step from the start of the
 * shot, so the same frame always renders the same, whatever order frames are asked for.
 * Parts the rig places turn about their pivot; parts it does not know sway in place.
 * The weather's wind blows on each as a push the way it goes, gusting: a tail or a plait
 * hangs downwind and flutters, more as the wind rises. A shot opens with them already
 * blown, not swinging into the wind from hanging straight.
 *
 * Cloth (`hangs` with `cloth`) is a heavier, slower, softer spring, and light for its size:
 * the air it moves through pushes it as the wind does, so it trails behind a walk and
 * further behind a run, and the wind blows it further. Its swing is kept in the drawn
 * mirror's frame, so in a turn it carries on through the flip instead of jumping to the
 * other side with the body.
 */

const STEP = 1 / 120;
/** Natural frequency (Hz), damping ratio, and how far a part may be thrown. */
const HZ = 2.2;
const DAMPING = 0.24;
export const MAX_TURN = 28;
const MAX_SWAY = 6;
/** Canonical units per step beyond which a move is a cut or a teleport, not motion. */
const JUMP_CUT = 30;
/** Lever length (canonical units) for turning the push into an angular one. */
const LEVER = 40;
const RAD = Math.PI / 180;
/** Seconds a swing takes to reach each next link down a chain. */
const CHAIN_LAG = 0.07;
/**
 * At wind 1, how far a part hanging straight down is blown (degrees), and a part that
 * sways in place (canonical units). A part held out along the wind (a tail held straight
 * back) is not turned by it, as a weathervane is not.
 */
const WIND_LEAN = 14;
const WIND_SHIFT = 3;
const W0 = 2 * Math.PI * HZ;
/** Cloth: natural frequency (Hz) and damping ratio; at this frequency LEVER is about 1 g. */
const CLOTH_HZ = 1.3;
const CLOTH_DAMPING = 0.35;
/** Degrees cloth trails per canonical unit a second it travels (a walk ~16°, a run ~30°). */
const CLOTH_DRAG = 0.04;
/** How far cloth may be thrown: further than a tail, as a run and a gust together throw it. */
const CLOTH_MAX_TURN = 40;
/** At wind 1, how far cloth hanging straight down is blown (degrees). */
const CLOTH_WIND_LEAN = 22;
/**
 * A skirt is cloth held round the legs, not hung free behind them: the air presses its front
 * onto the legs and the back is in their lee, so it leans with the drag's true law, the
 * square of the speed (degrees per (unit a second) squared: a walk ~4°, a run ~15°), where a
 * cape's linear drag trailed a long gown 17° behind a walk and its hem far past the back
 * foot. The legs inside stop it swinging far, as a stiffer spring and a shorter throw.
 */
const SKIRT_DRAG = 2.2e-5;
const SKIRT_HZ = 2;
export const SKIRT_MAX_TURN = 20;

/**
 * Where the pivots are, how far what they hang from is turned, which way it faces, and
 * which way it is drawn (the mirror flips half way through a turn, the facing at its start).
 */
type Sample = { pos: Pt[]; turn: number[]; side: number; mirror: number };

/** Rough middle of an SVG fragment from its absolute coordinates; enough to aim a lever. */
function roughCentre(svg: string): Pt | undefined {
  const pts: Pt[] = [];
  for (const [, tag, attrs] of svg.matchAll(/<(\w+)([^>]*)>/g)) {
    const a: Record<string, number> = {};
    for (const [, k, v] of attrs.matchAll(/([\w-]+)='([^']*)'/g)) a[k] = parseFloat(v);
    const d = attrs.match(/\bd='([^']*)'/)?.[1];
    if (tag === 'circle' || tag === 'ellipse') pts.push([a.cx, a.cy]);
    else if (tag === 'rect') pts.push([a.x + a.width / 2, a.y + a.height / 2]);
    else if (tag === 'line') pts.push([a.x1, a.y1], [a.x2, a.y2]);
    else if (tag === 'path' && d && /^[MLQCTSZ\d\s.,-]+$/.test(d)) {
      // Absolute commands only (the house style); a relative path is skipped.
      const nums = d.match(/-?\d*\.?\d+/g)?.map(Number) ?? [];
      for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
    }
  }
  const ok = pts.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  if (!ok.length) return undefined;
  return [
    ok.reduce((s, p) => s + p[0], 0) / ok.length,
    ok.reduce((s, p) => s + p[1], 0) / ok.length,
  ];
}

export function springParts(character: Character): string[] {
  const names = character.springs ?? rigOf(character).springs;
  const cloth = Object.keys(character.hangs ?? {}).filter(
    (n) => character.hangs![n].cloth && !names.includes(n)
  );
  return [...names, ...cloth].filter((n) => character.parts[n] !== undefined);
}

/**
 * What the simulation swings: the spring parts, and a skirt draped over the legs (skirt.ts),
 * which trails behind a walk as other cloth does though nothing turns it about a pivot: the
 * drape takes its angle (`Pose.rot.skirt`) and leans the cloth back by part of it.
 */
function simParts(character: Character): string[] {
  const parts = springParts(character);
  const draped = character.parts.skirt !== undefined && rigOf(character).parts.skirt;
  return draped && !parts.includes('skirt') ? [...parts, 'skirt'] : parts;
}

interface Spring {
  part: string;
  /** Turning (a part the rig places) or swaying (one it does not). */
  turns: boolean;
  /** Unit vector from the pivot toward the part's mass, in the part's own frame. */
  lever: Pt;
  /** Cloth (`hangs` with `cloth`): drag, a softer spring, the drawn mirror's frame. */
  cloth: boolean;
  /** A skirt: cloth held round the legs (`SKIRT_DRAG`). */
  held: boolean;
  /** Natural angular frequency and damping ratio. */
  w: number;
  damping: number;
  /** Angle (degrees) or sway (x, y) per step. */
  values: Pt[];
  v: Pt;
  x: Pt;
}

interface Sim {
  project: Project;
  springs: Spring[];
  /** The last three driver samples: pivot positions and parent angles per spring. */
  samples: Sample[];
  /** The actor's own phase in the wind's gusts. */
  gust: [number, number, number];
  /** Steps integrated so far. */
  done: number;
}

const CACHE = new WeakMap<Shot, Map<string, Sim>>();

function leverOf(rig: Rig, character: Character, part: string): Pt {
  const p = character.parts[part];
  const svg = typeof p === 'string' ? p : (Object.values(p)[0] ?? '');
  const c = roughCentre(svg);
  const [px, py] = rigPart(rig, part).pivot;
  if (c) {
    const dx = c[0] - px;
    const dy = c[1] - py;
    const len = Math.hypot(dx, dy);
    if (len > 4) return [dx / len, dy / len];
  }
  return [0, -1];
}

/** Summed rotation of what a part hangs from, its own turn included. */
function turnOf(rig: Rig, pose: Pose, part: string, own: boolean): number {
  let r = own ? (pose.rot[part] ?? 0) : 0;
  for (let cur = rigPart(rig, part).parent; cur; cur = rigPart(rig, cur).parent)
    r += pose.rot[cur] ?? 0;
  return r;
}

/**
 * Where each spring's pivot is, in canonical units in the actor's own facing frame (cloth:
 * the drawn mirror's frame).
 */
function sample(project: Project, shot: Shot, id: string, springs: Spring[], t: number): Sample {
  const scene = project.scenes[shot.scene];
  const actor: ActorState = resolveActor(project, scene, shot, id, t);
  const rig = rigOf(actor.character);
  const pose = poseFor(actor, t);
  const k = (actor.character.height / rig.height) * actor.scale;
  const side = actor.facing === 'left' ? -1 : 1;
  const mirror = sideOf(actor) < 0 ? -1 : 1;
  // Turning round, the body spins about its middle and carries cloth round with it, from
  // one side of the picture to the other, which flings it out: the drawing only squashes
  // and flips, so the knot is moved as the spin would move it.
  const turning = actor.turn && actor.turn.from !== actor.facing;
  const round = turning
    ? (actor.turn!.from === 'left' ? -1 : 1) * Math.cos(Math.PI * actor.turn!.u)
    : side;
  const pos: Pt[] = [];
  const turn: number[] = [];
  for (const s of springs) {
    const [x, y] = toRoot(rig, pose, s.part, rigPart(rig, s.part).pivot);
    // The pose's own motion (scaled about the feet, as the composer draws it), plus the
    // actor's travel turned into its facing frame.
    const px = rig.width / 2 + pose.sx * (x - rig.width / 2) + pose.dx;
    const py = rig.height + pose.sy * (y - rig.height) + pose.dy;
    pos.push([
      s.cloth ? mirror * (actor.x / k + round * (px - rig.width / 2)) : (actor.x * side) / k + px,
      actor.y / k + py,
    ]);
    turn.push(turnOf(rig, pose, s.part, s.turns));
  }
  return { pos, turn, side, mirror };
}

/**
 * The wind's push at t, in the actor's facing frame (canonical units a second squared, to
 * the right), as the acceleration of a pivot that would throw the part the same way: the
 * weather's wind at t, gusting in the actor's own phase (`gusting`).
 */
function windPush(
  scene: Project['scenes'][string],
  shot: Shot,
  sim: Sim,
  t: number,
  side: number
): number {
  const wind = scene ? (weatherAt(scene, shot, t).wind ?? 0) : 0;
  return wind ? -side * gusting(wind, t, sim.gust) * W0 * W0 : 0;
}

/**
 * Cloth's push from the air (canonical units a second squared, the pivot acceleration that
 * would throw it as far): the wind, and the travel `v` (units a second) it moves against.
 */
function clothAir(s: Spring, wind: number, v: Pt): Pt {
  const k = s.w * s.w * RAD * LEVER;
  const drag = s.held ? SKIRT_DRAG * Math.hypot(v[0], v[1]) : CLOTH_DRAG;
  return [k * (drag * v[0] + (wind / (W0 * W0)) * CLOTH_WIND_LEAN), k * drag * v[1]];
}

/** How far (degrees) a cloth spring may be thrown. */
const clothLimit = (s: Spring) => (s.held ? SKIRT_MAX_TURN : CLOTH_MAX_TURN);

/** A spring's turn (radians) or sway thrown by a push, before the spring answers it. */
function pushOf(s: Spring, turn: number, ax: number, ay: number): number {
  const r = turn * RAD;
  const lx = s.lever[0] * Math.cos(r) - s.lever[1] * Math.sin(r);
  const ly = s.lever[0] * Math.sin(r) + s.lever[1] * Math.cos(r);
  return -(lx * ay - ly * ax) / LEVER;
}

function simFor(project: Project, shot: Shot, id: string): Sim {
  let byActor = CACHE.get(shot);
  if (!byActor) CACHE.set(shot, (byActor = new Map()));
  let sim = byActor.get(id);
  if (sim && sim.project === project) return sim;
  const character = project.characters[id];
  const rig = rigOf(character);
  const springs: Spring[] = simParts(character).map((part) => {
    const skirt = part === 'skirt';
    const cloth = skirt || !!rig.parts[part]?.cloth;
    return {
      part,
      turns: !!rig.parts[part],
      // A skirt hangs from its waist, whatever pivot the rig gives it.
      lever: skirt ? [0, 1] : leverOf(rig, character, part),
      cloth,
      held: skirt,
      w: skirt ? 2 * Math.PI * SKIRT_HZ : cloth ? 2 * Math.PI * CLOTH_HZ : W0,
      damping: cloth ? CLOTH_DAMPING : DAMPING,
      values: [[0, 0]],
      v: [0, 0],
      x: [0, 0],
    };
  });
  sim = {
    project,
    springs,
    samples: [],
    done: 0,
    gust: gustPhase(id),
  };
  // Already blown as the shot opens: each spring at rest where the wind holds it, and
  // cloth trailing as far as it would behind an actor already on the move.
  const scene = project.scenes[shot.scene];
  const first = sample(project, shot, id, springs, 0);
  const wind = windPush(scene, shot, sim, 0, first.side);
  const clothWind = windPush(scene, shot, sim, 0, first.mirror);
  const next = springs.some((s) => s.cloth) ? sample(project, shot, id, springs, STEP) : first;
  springs.forEach((s, j) => {
    if (!s.cloth) return;
    const v: Pt = [0, 1].map((i) => (next.pos[j][i] - first.pos[j][i]) / STEP) as Pt;
    if (Math.hypot(v[0], v[1]) * STEP > JUMP_CUT) return;
    const [ax, ay] = clothAir(s, clothWind, v);
    const lim = clothLimit(s) * RAD;
    const x = pushOf(s, first.turn[j], ax, ay) / (s.w * s.w);
    s.x = [Math.max(-lim, Math.min(lim, x)), 0];
    s.values = [[s.x[0] / RAD, 0]];
  });
  if (wind)
    springs.forEach((s, j) => {
      if (s.cloth) return;
      if (s.turns) {
        const lim = MAX_TURN * RAD;
        const x = pushOf(s, first.turn[j], wind * WIND_LEAN * RAD * LEVER, 0) / (W0 * W0);
        s.x = [Math.max(-lim, Math.min(lim, x)), 0];
        s.values = [[s.x[0] / RAD, 0]];
      } else {
        const x = Math.max(-MAX_SWAY, Math.min(MAX_SWAY, (-wind * WIND_SHIFT) / (W0 * W0)));
        s.x = [x, 0];
        s.values = [[x, 0]];
      }
    });
  byActor.set(id, sim);
  return sim;
}

/** Integrate one step: the push is the pivot's acceleration over the last two steps. */
function advance(sim: Sim, project: Project, shot: Shot, id: string): void {
  const n = sim.done;
  while (sim.samples.length < 3) {
    const i = n + sim.samples.length - 1;
    sim.samples.push(sample(project, shot, id, sim.springs, Math.max(0, i) * STEP));
  }
  const [a, b, c] = sim.samples;
  const scene = project.scenes[shot.scene];
  const wind = windPush(scene, shot, sim, n * STEP, b.side);
  const clothWind = sim.springs.some((s) => s.cloth)
    ? windPush(scene, shot, sim, n * STEP, b.mirror)
    : 0;
  sim.springs.forEach((s, j) => {
    const w = s.w;
    let ax = (c.pos[j][0] - 2 * b.pos[j][0] + a.pos[j][0]) / (STEP * STEP);
    let ay = (c.pos[j][1] - 2 * b.pos[j][1] + a.pos[j][1]) / (STEP * STEP);
    const flipped = s.cloth && (a.mirror !== b.mirror || b.mirror !== c.mirror);
    const cut =
      flipped ||
      Math.hypot(c.pos[j][0] - b.pos[j][0], c.pos[j][1] - b.pos[j][1]) > JUMP_CUT ||
      Math.hypot(b.pos[j][0] - a.pos[j][0], b.pos[j][1] - a.pos[j][1]) > JUMP_CUT;
    if (cut) ax = ay = 0;
    // The drawing has just flipped (half way through a turn): cloth stays where it was in
    // the world, which is the other way round in the new mirror's frame.
    if (s.cloth && c.mirror !== b.mirror) {
      s.x = [-s.x[0], -s.x[1]];
      s.v = [-s.v[0], -s.v[1]];
    }
    if (s.cloth) {
      const v: Pt = cut
        ? [0, 0]
        : [(c.pos[j][0] - a.pos[j][0]) / (2 * STEP), (c.pos[j][1] - a.pos[j][1]) / (2 * STEP)];
      const [dx, dy] = clothAir(s, clothWind, v);
      ax += dx;
      ay += dy;
    }
    if (s.turns) {
      // The lever, turned with its parent, pushed sideways by the acceleration and the
      // wind; and the parent's own spin, which the part lags behind.
      const spin = cut ? 0 : ((c.turn[j] - 2 * b.turn[j] + a.turn[j]) * RAD) / (STEP * STEP);
      const blow = s.cloth ? 0 : wind * WIND_LEAN * RAD * LEVER;
      const push = pushOf(s, b.turn[j], ax + blow, ay) - spin;
      s.v[0] += (push - w * w * s.x[0] - 2 * s.damping * w * s.v[0]) * STEP;
      s.x[0] += s.v[0] * STEP;
      const lim = (s.cloth ? clothLimit(s) : MAX_TURN) * RAD;
      s.x[0] = Math.max(-lim, Math.min(lim, s.x[0]));
      s.values.push([s.x[0] / RAD, 0]);
    } else {
      for (const i of [0, 1]) {
        const acc = i === 0 ? ax + wind * WIND_SHIFT : ay;
        s.v[i] += (-acc - w * w * s.x[i] - 2 * s.damping * w * s.v[i]) * STEP;
        s.x[i] = Math.max(-MAX_SWAY, Math.min(MAX_SWAY, s.x[i] + s.v[i] * STEP));
      }
      s.values.push([s.x[0], s.x[1]]);
    }
  });
  sim.samples.shift();
  sim.done = n + 1;
}

/**
 * Add the springs to an actor's pose at shot time `t`. Steps are integrated once per shot
 * and actor and kept, so rendering a shot frame by frame costs one pass.
 */
export function applySprings(
  project: Project,
  shot: Shot,
  actor: ActorState,
  pose: Pose,
  t: number
): void {
  if (!simParts(actor.character).length) return;
  const sim = simFor(project, shot, actor.id);
  const at = Math.max(0, t) / STEP;
  const last = Math.floor(at) + 1;
  while (sim.done < last) advance(sim, project, shot, actor.id);
  const rig = rigOf(actor.character);
  // The spring's value `back` seconds ago (its rest before the shot began).
  const valueAt = (s: Spring, back: number): Pt => {
    const at = Math.max(0, t - back) / STEP;
    const i = Math.floor(at);
    const f = at - i;
    const [x0, y0] = s.values[i];
    const [x1, y1] = s.values[i + 1] ?? s.values[i];
    return [x0 + (x1 - x0) * f, y0 + (y1 - y0) * f];
  };
  for (const s of sim.springs) {
    // Caught at a point, it is held there, not swung (actor.ts `catchPart`).
    if (actor.caught?.some((c) => c.part === s.part)) continue;
    const [x, y] = valueAt(s, 0);
    const link = s.turns ? rig.links?.[s.part] : undefined;
    if (link) {
      // Down a chain the swing arrives later link by link, so it runs to the tip like a
      // whip's and the tip flicks over after the root has stopped.
      const curl = (pose.curl ??= {})[s.part] ?? [];
      pose.curl[s.part] = link.shares.map(
        (share, k) => (curl[k] ?? 0) + share * valueAt(s, k * CHAIN_LAG)[0]
      );
    } else if (s.turns) pose.rot[s.part] = (pose.rot[s.part] ?? 0) + x;
    else {
      const [ox, oy] = pose.off[s.part] ?? [0, 0];
      pose.off[s.part] = [ox + x, oy + y];
    }
  }
}
