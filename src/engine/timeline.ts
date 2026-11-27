import { anchorScale, depthOf, perspectiveAt } from './depth.js';
import { clamp01, easeInOut, easeOut, hash01, lerp, ramp } from './easing.js';
import {
  actorHeadTop,
  backPoint,
  bowFlex,
  catchTurns,
  holdPoint,
  partToScene,
  poseFor,
  saddleOf,
  sceneToPart,
  sideOf,
  SWING_TIME,
} from './actor.js';
import type { Pt, Travel } from './gait.js';
import {
  AIM,
  nockDelay,
  digHits,
  farReaches,
  pullBeats,
  pullFree,
  JUMP,
  LEAN,
  SOIL_TIME,
  SPEED,
  STRIKE_HIT,
  STOOP,
  VERB_DURATION,
  AMOUNT,
  wrap180,
  type Locomotion,
  type Pose,
  type VerbHow,
} from './motion.js';
import {
  MEANING_SIZE,
  VERSE_SIZE,
  defaultGround,
  isPortrait,
  safeInsets,
  stageSides,
  uiScale,
} from './format.js';
import { textWidth, wrapText } from './bubble.js';
import { otherHand, otherHandBehind, rigOf } from './rigs.js';
import { follows, leftAs, staged } from './stage.js';
import { groundOf, habitatOf, landing, snapDown } from './area.js';
import {
  clipFor,
  lineDuration,
  lineLead,
  mouthOpen,
  sayDuration,
  shownText,
  verseLine,
} from './voice.js';
import type {
  Action,
  Anchor,
  Camera,
  Character,
  Emotion,
  Facing,
  Position,
  Project,
  Scene,
  Shot,
  Verb,
  View,
} from './types.js';
import { isMoveVerb } from './types.js';
import { actionSalt, resolveSound, soundLength, soundTraits } from './sources.js';
import { routeLength, routeOf } from './route.js';
import { gusting, gustPhase, weatherAt } from './weather.js';

interface Point {
  x: number;
  y: number;
  scale: number;
  /** A raised spot's `ground`: the y its surface meets the floor in front, how far back it is. */
  ground?: number;
  /**
   * A spot on another actor (`on`), given as that actor stood at time `at`; or, with `spot`,
   * that point on its main part (a mount's saddle, sceneToPart's coordinates).
   */
  rides?: { base: string; at: number; spot?: Pt };
}

interface ActiveVerb extends VerbHow {
  verb: Verb;
  /** Progress 0..1. */
  u: number;
  /** How long it lasts, seconds. */
  span?: number;
  /**
   * Where the near hand goes, in the actor's box (as it faces): what a `wipe` wipes, the
   * food an `eat` takes up, the grip of a prop a `pickup` takes off a table.
   */
  to?: Pt;
  /** An `aim`: seconds into it at which the arrow was loosed, if it was. */
  loose?: number;
  /** An `aim`, the first in the shot: the bow is taken from the near hand as it comes up. */
  handOver?: boolean;
  /** A `hold` or `wipe` at `to` done with the working end of a tool in the hand (toolReaches). */
  tool?: boolean;
  /** The action names the hand (`Action.hand`), so the engine doesn't choose one. */
  handed?: boolean;
  /**
   * Grip to working end of what the hand holds, box units (0 bare-handed), for a `strike`,
   * or a `hold`/`wipe` with a tool, at `to`: the hand stops short by that much.
   */
  reach?: number;
}

interface Bubble {
  text: string;
  style: 'speech' | 'thought' | 'shout';
  /** Seconds since it appeared and until it goes, for the pop in and out. */
  age: number;
  left: number;
}

/** One blow of a `dig` into the soil, as `ActorState.soil` keeps it. */
interface SoilBurst {
  x: number;
  y: number;
  /** Seconds since the blade went in. */
  age: number;
  /** World scale of the clods (the digger's perspective and size). */
  scale: number;
  /** Which way the digger faces, the clods mostly thrown back toward them. */
  side: number;
  salt: string;
  /** How many clods fly: a dig's blade throws up a spray, a blow on the ground a few. */
  clods: number;
}

export interface ActorState {
  id: string;
  character: Character;
  x: number;
  y: number;
  /** Final scale: character.height is multiplied by this. */
  scale: number;
  facing: Facing;
  visible: boolean;
  /**
   * Meant to be out of sight behind what is drawn in front of it (the scene's foreground,
   * the near layer, a solid drawn by depth, someone nearer): drawn as usual, and checked to
   * be covered whole.
   */
  hidden?: boolean;
  opacity: number;
  locomotion: Locomotion;
  /** Seconds since the current locomotion began (drives idle and the sheets' cycles). */
  locoT: number;
  /** How far the current walk, run or climb has got, which drives the legs. */
  travel?: Travel;
  /**
   * Climbing: how steeply, in degrees up from level toward the way it faces (90 straight
   * up, negative climbing down). An animal is tipped up the slope by it.
   */
  ascent?: number;
  /** A carried prop swung by its holder's hand: degrees clockwise about (x, y), its grip. */
  tilt?: { deg: number; x: number; y: number };
  /**
   * Clods of earth thrown up where a tool this actor is (a carried hoe) bit the soil in a
   * `dig`: where (on the floor), how long ago, at what size; drawn over the actor.
   */
  soil?: SoilBurst[];
  /** An archer whose lowered bow still has this arrow on its string. */
  nocked?: string;
  /**
   * Carried in its holder's far hand (a bow), or this far handed to it from the near one,
   * 0..1: drawn just behind the holder, not in front (see compose.ts).
   */
  behind?: number;
  /** Carried in its holder's other hand (`Rig.farHold`), whichever side that is drawn on. */
  heldFar?: boolean;
  /** Carried on its holder's back (`Action.hand` 'back'): drawn on its own, not with a hand. */
  onBack?: boolean;
  /** Has begun an `aim` this shot: a bow it carries is in its far hand from then on. */
  aimed?: boolean;
  /** A bow: how far its limbs are bent back by the draw, 0..1. */
  flex?: number;
  /** A bow's string in the scene: tied at a and b, pulled to apex; its width in pixels. */
  bowstring?: { a: XY; apex: XY; b: XY; width: number };
  /** An arrow on the string of this archer's bow: drawn just in front of the bow. */
  nockedOn?: string;
  /** An arrow stuck in something: box units of it, from the head back, gone in. */
  bury?: number;
  /** An arrow in flight, loosed and not yet in: archery carries it through the air. */
  loosed?: boolean;
  /** An arrow in flight: the streak behind it, from its tail back, and its width. */
  streak?: { x1: number; y1: number; x2: number; y2: number; w: number };
  /** Mid-turn after a facing change: the old facing and progress 0..1. */
  turn?: { from: Facing; u: number };
  /**
   * Which way a move goes: -1 straight into the screen (seen from behind), 1 straight out
   * of it (face to the viewer), 0 across or standing.
   */
  view: number;
  /** 0 standing, 1 sat; in between while sitting down or getting up. */
  sit: number;
  /** How far below the seat (the actor's point) the floor is, scene pixels: 0 on the ground. */
  seat: number;
  /**
   * A person on a raised seat who stood on the seat itself (jumped up onto a branch, or
   * was cast there), not on the floor below it: they sit down from it and get up on it.
   */
  perched: boolean;
  /** Dropping under gravity (let go of, or a `fall`): in the air on its way down. */
  falling?: boolean;
  /** 0 up, 1 lying down (from sitting); in between while lying back or sitting up. */
  lie: number;
  /** Lying with the head and shoulders raised (`lie` with `propped`), 0..1; absent when not. */
  propped?: number;
  /** The anchor's perspective scale under the actor (already folded into `scale`). */
  perspective: number;
  /** Stood or sat on a raised spot that gives its `ground` (a log, a branch): that y. */
  ground?: number;
  /** Standing on this actor (`on`): drawn just in front of it. */
  on?: string;
  /**
   * Sat astride whoever it is `on` (a `sit` with `on`): the legs straddle its back, the far
   * one drawn behind it, and the body leans into its run or flight by `lean` (0..1).
   */
  astride?: { lean: number };
  /** Running or flying, how far into its stride (0..1): eases up over the start, down at the end. */
  pace?: number;
  /**
   * A person walking or running bowed forward (`Action.lean`): how far now, 0..1, tipping
   * over as the move sets off and straightening as it stops.
   */
  lean?: number;
  /** Carried by this actor (`attach`), and whether this actor is carrying something. */
  heldBy?: string;
  holding: boolean;
  /** Whether this actor carries something in its near hand, and in its far one. */
  hands?: { near: boolean; far: boolean };
  /** How far the wind leans a carried `sail` now, degrees clockwise in the own frame, about the grip. */
  blown?: number;
  /** Head tilt toward whoever the actor is attending to, degrees (down is positive). */
  look: number;
  /** A short take after an emotion change: progress 0..1 and the new emotion. */
  take?: { u: number; emotion: Emotion };
  /**
   * Struck by a `strike` at it: thrown back from the blow and back again, progress 0..1
   * over KNOCK_TIME; `away` is the way it goes in its own frame (-1 backward, 1 forward).
   */
  knock?: { u: number; away: 1 | -1 };
  /**
   * Hauled on by a `pull` (the next in a chain of pullers, a wedge in a log): pulled toward
   * the puller, `k` how hard now (0..1), (x, y) the way, a unit vector in the scene.
   */
  tug?: { k: number; x: number; y: number };
  /**
   * Parts whose tip is caught at a point (`Action.catch`): where, in the scene, and `w` how
   * far it has been taken there (0..1), quickly, as it is caught.
   */
  caught?: { part: string; x: number; y: number; w: number }[];
  /**
   * Parts just let go of (`catch: false`): seconds since, and the turn per link the catch
   * had given them then, which swings out about their rest (actor.ts `swingBack`).
   */
  freed?: { part: string; age: number; turns: number[] }[];
  emotion: Emotion;
  face: Record<string, string>;
  verbs: ActiveVerb[];
  bubble?: Bubble;
  talking: boolean;
  /** Saying a voiced line: whether its audio is loud enough now to open the mouth. */
  mouth?: boolean;
  phase: number;
}

type XY = { x: number; y: number };

interface CaptionState {
  text: string;
  style: 'title' | 'narration' | 'verse';
  opacity: number;
  /** 0 in place; positive while it slides up into place or drifts down on the way out. */
  slide: number;
  /** A film's narration or verse moved to the top of the frame, off the faces it would cover. */
  top?: boolean;
  /** Verse: the line being read: -1 before the voice starts, the line count once all are read. */
  line?: number;
  /** Verse: what it means, drawn small under it. */
  meaning?: string;
}

export interface FrameState {
  t: number;
  shot: Shot;
  scene: Scene;
  actors: ActorState[];
  camera: View;
  captions: CaptionState[];
  /** How far the picture is raised off a verse at the bottom, in frame pixels (`shotLift`). */
  lift: number;
  /** 0 = clear, 1 = fully black. */
  fade: number;
}

export const STAGE_SHORTCUTS = ['left', 'center', 'right', 'offLeft', 'offRight'] as const;

/** Resolve an anchor name, stage shortcut or explicit point into scene coordinates. */
export function resolvePosition(project: Project, scene: Scene, pos: Position): Point {
  const { width } = project.meta;
  const ground = scene.ground ?? defaultGround(project.meta);
  const [left, right] = stageSides(project.meta);
  // Unscaled, a spot is as big as the scene's perspective makes it there (depth.ts).
  if (typeof pos !== 'string')
    return {
      x: pos.x,
      y: pos.y,
      scale: pos.scale ?? perspectiveAt(scene, depthOf(pos)) ?? 1,
      ...(pos.ground !== undefined ? { ground: pos.ground } : {}),
    };
  const a = scene.anchors[pos];
  if (a)
    return {
      x: a.x,
      y: a.y,
      scale: anchorScale(scene, a),
      ...(a.ground !== undefined ? { ground: a.ground } : {}),
    };
  const s = perspectiveAt(scene, ground) ?? 1;
  switch (pos) {
    case 'left':
      return { x: width * left, y: ground, scale: s };
    case 'center':
      return { x: width * 0.5, y: ground, scale: s };
    case 'right':
      return { x: width * right, y: ground, scale: s };
    case 'offLeft':
      return { x: -width * 0.15, y: ground, scale: s };
    case 'offRight':
      return { x: width * 1.15, y: ground, scale: s };
    default:
      throw new Error(`unknown position '${pos}' in scene '${scene.id}'`);
  }
}

/**
 * How far below a seat the floor is: what the seat's anchor says (`floor`), else where the
 * actor stood before sitting down onto it; sitting down where it stands is on the ground.
 */
function seatHeight(scene: Scene, from: Point, at: Point): number {
  for (const a of Object.values(scene.anchors))
    if (Math.abs(a.x - at.x) < 1 && Math.abs(a.y - at.y) < 1) {
      if (a.floor !== undefined) return Math.max(0, a.floor - a.y);
      // A place used sitting with no seat under it (at a washing stone): on the ground.
      if (a.use?.pose === 'sit') return 0;
    }
  return Math.max(0, from.y - at.y);
}

/**
 * How high furniture is: a seat or bed anchor with a `floor` under it (a stool, a cot); 0
 * for a spot on the floor.
 */
function furnitureHeight(scene: Scene, at: Point): number {
  for (const a of Object.values(scene.anchors))
    if (a.floor !== undefined && Math.abs(a.x - at.x) < 1 && Math.abs(a.y - at.y) < 1)
      return Math.max(0, a.floor - a.y);
  return 0;
}

/**
 * The turns a walk or run takes round what is in the way (route.ts), on each leg between
 * the `through` points (its `via`); none for other moves, or between spots on someone.
 */
function viaOf(scene: Scene, verb: Verb, from: Point, to: Point, through: XY[] = []): XY[] {
  if (from.rides || to.rides) return [];
  const walks = verb === 'walk' || verb === 'run';
  if (!walks) return through.map(({ x, y }) => ({ x, y }));
  const scale = Math.max(from.scale, to.scale);
  const pts: XY[] = [from, ...through, to];
  const out: XY[] = [];
  for (let i = 1; i < pts.length; i++) {
    out.push(...routeOf(scene, pts[i - 1], pts[i], scale));
    if (i < pts.length - 1) out.push({ x: pts[i].x, y: pts[i].y });
  }
  return out;
}

/** The points an action says to pass on the way (`via`), resolved to the scene. */
function throughOf(project: Project, scene: Scene, a: Action): XY[] {
  return (a.via ?? []).map((p) => resolvePosition(project, scene, p));
}

export function moveDuration(
  verb: Verb,
  from: Point,
  to: Point,
  explicit?: number,
  scene?: Scene,
  through: XY[] = []
): number {
  if (explicit) return explicit;
  const via = scene ? viaOf(scene, verb, from, to, through) : through;
  const dist = routeLength(from, via, to);
  const speed = SPEED[verb] ?? 300;
  return Math.max(verb === 'jump' ? VERB_DURATION.jump! : 0.4, dist / speed);
}

export function actionDuration(
  a: Action,
  from?: Point,
  to?: Point,
  scene?: Scene,
  through: XY[] = []
): number {
  if (a.duration) return a.duration;
  if (a.say) return sayDuration(a.say);
  if (a.caption) return 3;
  if (a.camera) return 1;
  // A walk onto someone goes straight there (viaOf): timed so too.
  if (a.do && isMoveVerb(a.do) && from && to)
    return moveDuration(a.do, from, to, undefined, a.on ? undefined : scene, through);
  if (a.do && VERB_DURATION[a.do]) return VERB_DURATION[a.do]!;
  return 0;
}

interface Move {
  verb: Verb;
  from: Point;
  to: Point;
  t0: number;
  t1: number;
  /** When the actor last stood still, for its idle until t0 (while it gets up). */
  rest: number;
  /** A drop under gravity: faster and faster, then one small bounce (see fallMove). */
  fall?: boolean;
  /** The turns a walk takes round what is in the way, between `from` and `to` (route.ts). */
  via?: XY[];
  /** A walk or run bowed forward (`Action.lean`), 0..1. */
  lean?: number;
  /**
   * The scene's perspective, for a walk round turns on the floor: its size follows the depth
   * of each stretch (smaller round the back of a circle) rather than going evenly from
   * `from`'s to `to`'s, which are the same at either end of a round.
   */
  perspective?: Scene['perspective'];
}

/** What a walk or run along `via` on the floor of a scene with a perspective keeps of it. */
function sizing(scene: Scene, verb: Verb, from: Point, to: Point, via: XY[]): Partial<Move> {
  const floor = from.ground === undefined && to.ground === undefined && !from.rides && !to.rides;
  return via.length && scene.perspective && floor && (verb === 'walk' || verb === 'run')
    ? { perspective: scene.perspective }
    : {};
}

/** Gravity, scene pixels a second squared at scale 1 (a 220 px child is about 1.2 m). */
const GRAVITY = 1800;
/** The share of a fall spent dropping; the rest is a bounce of BOUNCE of the height. */
const DROP_SHARE = 0.8;
const BOUNCE = 0.06;

/** A drop straight down from `from` to the floor at y, starting at `at`. */
function fallMove(from: Point, y: number, at: number, rest: number): Move | undefined {
  const h = y - from.y;
  if (h <= 1) return undefined;
  const drop = Math.sqrt((2 * h) / (GRAVITY * Math.max(0.2, from.scale)));
  const to = { x: from.x, y, scale: from.scale };
  return { verb: 'move', from, to, t0: at, t1: at + drop / DROP_SHARE, rest, fall: true };
}

/** How steeply a climb goes, degrees up from level toward the way the climber faces. */
function ascentOf(m: Move, facing: Facing): number {
  const dx = (m.to.x - m.from.x) * (facing === 'left' ? -1 : 1);
  const dy = m.from.y - m.to.y;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return 0;
  return (Math.atan2(dy, Math.max(0, dx) + 1e-6) * 180) / Math.PI;
}

/** Seconds a walk or run takes to get up to speed, and to stop. */
const RAMP = 0.3;
/** Seconds for a facing flip, and for sitting down or getting up. */
const TURN_TIME = 0.2;
/**
 * A four-legged animal turns round more slowly: it is long, so it brings its head round
 * first and steps its body after, where a person swivels on the spot.
 */
const QUAD_TURN_TIME = 0.7;
export const SIT_TIME = 0.4;
/** Getting up astride: the share of the hop before it starts to sit (in the air, over the back). */
const MOUNT_SIT = 0.45;
/** Seconds a rider takes to straighten its legs springing off its mount. */
const ASTRIDE_OFF = 0.3;
/** Seconds a run or a flight takes to get into its stride, and to come out of it (`pace`). */
const PACE_TIME = 0.4;
/** Seconds to lie back from sitting, or sit up again. */
const LIE_TIME = 0.9;
/** Seconds to turn into or out of the screen as a move starts, and back as it ends. */
const VIEW_TIME = 0.25;

/**
 * How far a move turns its actor into the screen (negative) or out of it: none while it
 * goes more across than up or down the screen, all the way when it goes straight up or
 * down, turning at the start and turning back at the end.
 */
function moveView(m: Move, t: number): number {
  const dx = m.to.x - m.from.x;
  const dy = m.to.y - m.from.y;
  const len = Math.hypot(dx, dy);
  if (t < m.t0) return 0;
  const k = t < m.t1 ? clamp01((t - m.t0) / VIEW_TIME) : clamp01(1 - (t - m.t1) / VIEW_TIME);
  // A climber faces what it climbs, up or down: its back to the viewer the whole way.
  if (m.verb === 'climb') return len < 1 ? 0 : -easeInOut(k);
  if (m.via?.length) return legView(m, t);
  if (len < 1) return 0;
  return steepness(dx, dy) * easeInOut(k) || 0;
}

/** How straight into (-1) or out of (1) the screen a stretch of way goes; 0 across. */
function steepness(dx: number, dy: number): number {
  const len = Math.hypot(dx, dy);
  if (len < 1) return 0;
  return Math.sign(dy) * easeInOut(clamp01((Math.abs(dy) / len - 0.5) / 0.35));
}

/** Legs of a route shorter than this (a step round a corner) keep the way the last one went. */
const SHORT_LEG = 12;

/**
 * `moveView` along a route: each leg's own way into or out of the screen, easing from the
 * last leg's over VIEW_TIME as it rounds the corner (up a maze's lane, then across it).
 */
function legView(m: Move, t: number): number {
  const pts = [m.from, ...m.via!, m.to];
  const len = routeLength(m.from, m.via!, m.to);
  if (len < 1) return 0;
  let done = 0;
  let from = 0;
  let to = 0;
  let at = m.t0;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (seg >= SHORT_LEG || i === 1) {
      const start = i === 1 ? m.t0 : timeAt(m, done / len);
      if (start > t) break;
      from = i === 1 ? 0 : to;
      to = seg >= SHORT_LEG ? steepness(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) : 0;
      at = start;
    }
    done += seg;
  }
  if (t >= m.t1) return to * easeInOut(clamp01(1 - (t - m.t1) / VIEW_TIME));
  return from + (to - from) * easeInOut(clamp01((t - at) / VIEW_TIME));
}

/**
 * Progress along a move: walks and runs speed up and slow down at either end, a jump
 * crosses the ground only while it is in the air, anything else eases in and out.
 */
function moveProgress(m: Move, t: number): number {
  const d = Math.max(1e-6, m.t1 - m.t0);
  const u = clamp01((t - m.t0) / d);
  if (m.verb === 'walk' || m.verb === 'run' || m.verb === 'climb')
    return ramp(u, Math.min(0.3, RAMP / d));
  if (m.verb === 'jump') return clamp01((u - JUMP.launch) / (JUMP.land - JUMP.launch));
  if (m.fall)
    return u < DROP_SHARE
      ? (u / DROP_SHARE) ** 2
      : 1 - BOUNCE * Math.sin((Math.PI * (u - DROP_SHARE)) / (1 - DROP_SHARE));
  return easeInOut(u);
}

/**
 * Distance along a move up to progress `e`, in canonical units of the actor's rig: scene
 * pixels divided by the drawing scale, which changes along the move when the two ends
 * have different perspective scales. This is what a planted foot has to slide past.
 */
function canonicalDistance(m: Move, e: number, k: number): number {
  const len = routeLength(m.from, m.via ?? [], m.to);
  const s0 = m.from.scale;
  const ds = m.to.scale - m.from.scale;
  const f = Math.abs(ds) < 1e-6 ? e / s0 : Math.log((s0 + ds * e) / s0) / ds;
  return (len * f) / k;
}

/** When a move has come `e` of its way (0 to 1): its progress turned back into time. */
function timeAt(m: Move, e: number): number {
  let lo = m.t0;
  let hi = m.t1;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (moveProgress(m, mid) < e) lo = mid;
    else hi = mid;
  }
  return hi;
}

/**
 * The way a walk faces along its route, and from when: from `start`, then changing only at
 * a corner where the way doubles back (round a river's end to the bridge and back).
 */
function legFacings(m: Move, start: number): { at: number; facing: Facing }[] {
  const pts = [m.from, ...(m.via ?? []), m.to];
  const len = routeLength(m.from, m.via ?? [], m.to);
  const out: { at: number; facing: Facing }[] = [];
  let done = 0;
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i].x - pts[i - 1].x;
    if (Math.abs(dx) > 1) {
      const facing: Facing = dx > 0 ? 'right' : 'left';
      if (!out.length) out.push({ at: done ? timeAt(m, done / len) : start, facing });
      else if (out[out.length - 1].facing !== facing)
        out.push({ at: timeAt(m, done / len), facing });
    }
    done += Math.hypot(dx, pts[i].y - pts[i - 1].y);
  }
  return out;
}

function movePoint(m: Move, t: number): Point {
  const e = moveProgress(m, t);
  // Not yet off, or there: the end itself, still on whoever it is on.
  if (e <= 0) return m.from;
  if (e >= 1) return m.to;
  const scale = lerp(m.from.scale, m.to.scale, e);
  if (!m.via?.length) return { x: lerp(m.from.x, m.to.x, e), y: lerp(m.from.y, m.to.y, e), scale };
  // Round the turns: as far along the way as along a straight walk.
  const pts = [m.from, ...m.via, m.to];
  let left = e * routeLength(m.from, m.via, m.to);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (left <= len || i === pts.length - 1) {
      const u = len ? Math.min(1, left / len) : 1;
      const y = lerp(a.y, b.y, u);
      const persp = m.perspective && { perspective: m.perspective };
      // Its own size against the floor's, as at the ends, at the depth it has got to.
      const k = persp
        ? perspectiveAt(persp, y)! /
          lerp(perspectiveAt(persp, m.from.y)!, perspectiveAt(persp, m.to.y)!, e)
        : 1;
      return { x: lerp(a.x, b.x, u), y, scale: scale * k };
    }
    left -= len;
  }
  return m.to;
}

/** Seconds an emotion take lasts, and a look takes to settle on a new target. */
const TAKE_TIME = 0.6;
/** Seconds a blow's knock takes, out and back; the wince is the first WINCE_TIME of it. */
export const KNOCK_TIME = 0.45;
const WINCE_TIME = 0.3;
/** The longest a sound made with the mouth (a roar) holds it open, seconds. */
const MOUTH_SOUND_MAX = 3;
const LOOK_TIME = 0.35;
/** How deep holders and look targets are resolved: a prop's carrier, a listener's speaker. */
const MAX_DEPTH = 2;

/**
 * Where a spot on another actor is at time t: carried from how that actor stood at `rides.at`
 * through its moves, turns, lying down and getting up since, as a point on its body.
 */
function ridePoint(
  project: Project,
  scene: Scene,
  shot: Shot,
  p: Point,
  t: number,
  depth: number
): Point {
  const { rides, ...plain } = p;
  if (!rides || depth >= MAX_DEPTH || !shot.cast[rides.base]) return plain;
  const now = resolveActor(project, scene, shot, rides.base, t, depth + 1);
  if (rides.spot) {
    const at = partToScene(now, poseFor(now, t), rides.spot);
    return { x: at.x, y: at.y, scale: now.perspective };
  }
  const then = resolveActor(project, scene, shot, rides.base, rides.at, depth + 1);
  const spot = sceneToPart(then, poseFor(then, rides.at), p);
  const at = partToScene(now, poseFor(now, t), spot);
  return { x: at.x, y: at.y, scale: (p.scale * now.perspective) / then.perspective };
}

/** A prop taken from the floor or set down on it: the carrier stoops to do it. */
const isStoop = (a: Action): boolean => a.do === 'pickup' || a.do === 'putdown';

/** A prop pulled free (`pull` with `attach`): its carrier hauls on it until it comes loose. */
export const pulledFree = (a: Action): boolean => a.do === 'pull' && !!a.attach && !!a.actor;

/**
 * When an `attach` takes effect: at once, or for a pickup or putdown when the stooping
 * hand reaches the floor, for a give when the two hands meet, for a pull on the last jerk.
 */
export const attachTime = (a: Action): number =>
  pulledFree(a)
    ? a.t + pullFree(actionDuration(a), a.count) * actionDuration(a)
    : isStoop(a) || a.do === 'give'
      ? a.t + STOOP.grab * actionDuration(a)
      : a.t;

/** A prop handed from one hand to another: who gives it and who takes it. */
export function giveParties(shot: Shot, a: Action): { giver: string; taker: string } | undefined {
  if (a.do !== 'give' || !a.actor || !a.attach) return undefined;
  const giver = holderAt(shot, a.actor, a.t);
  return giver && giver !== a.attach ? { giver, taker: a.attach } : undefined;
}

const MEETINGS = new WeakMap<Shot, Map<Action, XY | null>>();

/**
 * Where the hands meet in a give: between the two, shared by arm length, a little under the
 * shoulders (lower the closer they stand); at the mouth of one with no arms. Worked out
 * once, from where they stand at the hand-over.
 */
function meetingPoint(project: Project, scene: Scene, shot: Shot, a: Action): XY | undefined {
  let known = MEETINGS.get(shot);
  if (!known) MEETINGS.set(shot, (known = new Map()));
  if (known.has(a)) return known.get(a) ?? undefined;
  const who = giveParties(shot, a);
  if (!who) return undefined;
  // Working it out resolves the two, whose give asks for it again: nowhere, meanwhile.
  known.set(a, null);
  const at = attachTime(a);
  // Each with the hand it gives or takes with.
  const reach = (id: string, far: boolean) => {
    const st = resolveActor(project, scene, shot, id, at, 1);
    const rig = rigOf(st.character);
    const grip = (far && rig.farHold) || rig.hold;
    const arm = rig.parts[grip.part];
    const elbow = rig.bends[grip.part];
    if (rig.name !== 'humanoid' || !arm || !elbow) {
      const mouth = holdPoint(st, poseFor(st, at));
      return { x: mouth.x, y: mouth.y, arm: 0 };
    }
    const k = (st.character.height / rig.height) * st.scale;
    const side = st.facing === 'left' ? -1 : 1;
    const hand = grip.point;
    const length =
      Math.hypot(elbow[0] - arm.pivot[0], elbow[1] - arm.pivot[1]) +
      Math.hypot(hand[0] - elbow[0], hand[1] - elbow[1]);
    return {
      x: st.x + k * side * (arm.pivot[0] - rig.width / 2),
      y: st.y + k * (arm.pivot[1] - rig.height),
      arm: 0.96 * length * k,
    };
  };
  const g = reach(who.giver, inFarHand(project, shot, a.actor!, at - 1e-6));
  const r = reach(who.taker, otherHand(project.characters[who.taker], a.hand));
  let meet: XY;
  if (!g.arm && !r.arm) meet = { x: (g.x + r.x) / 2, y: (g.y + r.y) / 2 };
  else if (!g.arm) meet = { x: g.x, y: g.y };
  else if (!r.arm) meet = { x: r.x, y: r.y };
  else {
    const f = g.arm / (g.arm + r.arm);
    const x = lerp(g.x, r.x, f);
    const short = Math.min(g.arm, r.arm);
    const across = Math.max(Math.abs(x - g.x), Math.abs(x - r.x));
    const drop = Math.min(0.55 * short, Math.sqrt(Math.max(0, (0.9 * short) ** 2 - across ** 2)));
    meet = { x, y: lerp(g.y, r.y, f) + drop };
  }
  known.set(a, meet);
  return meet;
}

/** Seconds a prop taken up (from the floor, or from another hand) takes to reach the hand. */
const LIFT_TIME = 0.35;
/** Seconds a prop let go at the bottom of a putdown takes to settle where it goes. */
const SETTLE_TIME = 0.25;
/** How far back, of its height, someone staggers when what it pulls on comes free. */
const STAGGER = 0.12;
/** Seconds a part being caught takes to be taken to the point it is caught at. */
const CATCH_TIME = 0.15;
/**
 * Scene pixels from where it stands to the foot of a seat (or a bed) beyond which it walks
 * there first; nearer, it shifts across as it sits.
 */
const APPROACH = 24;

/** Whether p is at an anchor already: within APPROACH of it, or of its foot (`floor`). */
export const atPlace = (p: { x: number; y: number }, anchor: Anchor) =>
  Math.hypot(p.x - anchor.x, p.y - anchor.y) <= APPROACH ||
  Math.hypot(p.x - anchor.x, p.y - (anchor.floor ?? anchor.y)) <= APPROACH;
/** A sit or lie at a shot's start this quick is how the shot opens, not something seen. */
const OPENING = 0.05;
/** Verbs that sit, lie or stand: one of them cuts short a walk to a seat. */
const SETTLE_VERBS = new Set<Verb>(['sit', 'lie', 'stand']);

const AIMED_IN = new WeakMap<Project, WeakMap<Shot, Map<string, boolean>>>();

/**
 * Whether `id` comes into this shot with its bow in the far hand: an archer who had aimed in
 * the shot this one carries straight on from (follows), still holding a bow at its end. The
 * bow stays where the aim put it rather than jumping back to the near hand at the cut.
 */
function aimedIn(project: Project, shot: Shot, id: string): boolean {
  // Per project as well as shot: what comes before a shot depends on the film it is in.
  let byShot = AIMED_IN.get(project);
  if (!byShot) AIMED_IN.set(project, (byShot = new WeakMap()));
  let byId = byShot.get(shot);
  if (!byId) byShot.set(shot, (byId = new Map()));
  const hit = byId.get(id);
  if (hit !== undefined) return hit;
  // Guards against asking again while working it out (a shot followed by itself).
  byId.set(id, false);
  const prev = shot.cast[id] ? follows(project, shot) : undefined;
  const out =
    !!prev &&
    !!leftAs(project, shot, id)?.aimed &&
    !!bowOf(project, prev, id, prev.duration - 1e-3);
  byId.set(id, out);
  return out;
}

/** Who is carrying `prop` at time t, if anyone. */
export function holderAt(shot: Shot, prop: string, t: number): string | undefined {
  let holder: string | undefined;
  for (const a of shot.actions)
    if (a.actor === prop && a.attach !== undefined && attachTime(a) <= t)
      holder = a.attach || undefined;
  return holder;
}

/**
 * Whether `prop` is in its holder's other hand at t (`Rig.farHold`, as `Action.hand` names
 * it): the hand that last took it. The holding hand carries unless an attach says otherwise.
 */
export function inFarHand(project: Project, shot: Shot, prop: string, t: number): boolean {
  let far = false;
  for (const a of shot.actions)
    if (a.actor === prop && a.attach !== undefined && attachTime(a) <= t) {
      const holder = a.attach ? project.characters[a.attach] : undefined;
      far = !!holder && otherHand(holder, a.hand);
    }
  return far;
}

/** Whether `prop` is carried on its holder's back at t (`Action.hand` 'back'). */
export function onBack(shot: Shot, prop: string, t: number): boolean {
  let back = false;
  for (const a of shot.actions)
    if (a.actor === prop && a.attach !== undefined && attachTime(a) <= t)
      back = !!a.attach && a.hand === 'back';
  return back;
}

/** How a carried prop looks at t: the variants `face` actions have set on it. */
function lookAt(shot: Shot, prop: string, t: number): Record<string, string> {
  const look: Record<string, string> = {};
  for (const a of shot.actions
    .filter((b) => b.actor === prop && b.face && b.t <= t)
    .sort((x, y) => x.t - y.t))
    for (const [part, variant] of Object.entries(a.face!))
      if (variant) look[part] = variant;
      else delete look[part];
  return look;
}

/**
 * The first prop `id` carries at t that `is` picks (any, without it), in either hand or,
 * with `hand`, in that one (or on the back): tools, sails and what a hand touches with are in the near hand.
 */
function carrying(
  project: Project,
  shot: Shot,
  id: string,
  t: number,
  is: (c: Character | undefined) => unknown = () => true,
  hand?: 'near' | 'far' | 'back'
): string | undefined {
  return Object.keys(shot.cast).find((pid) => {
    if (!is(project.characters[pid]) || holderAt(shot, pid, t) !== id) return false;
    if (onBack(shot, pid, t)) return hand === 'back';
    return hand !== 'back' && (!hand || inFarHand(project, shot, pid, t) === (hand === 'far'));
  });
}

/** How far a held sail leans at wind 1 before it gusts (degrees), and the most it ever does. */
const SAIL_LEAN = 20;
const SAIL_MAX = 32;

/**
 * How far the wind leans the sail `id` carries at t (`ActorState.blown`): gusting in the
 * prop's own phase, easing into SAIL_MAX rather than stopping dead at it.
 */
function blownAt(
  project: Project,
  scene: Scene,
  shot: Shot,
  id: string,
  facing: Facing,
  t: number
): number {
  const prop = carrying(project, shot, id, t, (c) => c?.sail, 'near');
  if (!prop) return 0;
  const wind = weatherAt(scene, shot, t).wind ?? 0;
  if (!wind) return 0;
  const lean = sailLean(project.characters[prop].sail!, gusting(wind, t, gustPhase(prop)));
  // Clockwise in the scene is downwind for a wind to the right; mirrored in a left-facer's frame.
  return facing === 'left' ? -lean : lean;
}

/**
 * How far a sail catching `sail` of the wind leans in `gust`, degrees clockwise for a wind
 * to the right; without `gust`, the furthest it ever leans (the pose sheet shows it).
 */
export function sailLean(sail: number, gust = 1.58): number {
  return SAIL_MAX * Math.tanh((SAIL_LEAN * sail * gust) / SAIL_MAX);
}

/**
 * Where a prop's grip is with its feet at `at`, at this (final) scale, facing this way,
 * looking as `look` says (its forced variants, `ActorState.face`).
 */
export function gripAt(
  prop: Character,
  at: { x: number; y: number },
  scale: number,
  facing: Facing,
  look: Record<string, string> = {}
): { x: number; y: number } {
  return boxPoint(prop, at, scale, facing === 'left' ? -1 : 1, undefined, gripOf(prop, look));
}

/**
 * Where a prop is held, in its box: the grip of the look it has on (`grips`, by a variant
 * one of its parts shows), else its `grip`, else the middle.
 */
export function gripOf(prop: Character, look: Record<string, string> = {}): Pt {
  for (const variant of Object.values(look)) {
    const own = prop.grips?.[variant];
    if (own) return own;
  }
  const rig = rigOf(prop);
  return prop.grip ?? [rig.width / 2, rig.height / 2];
}

/** Who stoops for a pickup or putdown: the one taking the prop, or the one holding it. */
function stooper(shot: Shot, a: Action): string | undefined {
  if (!a.actor || !isStoop(a)) return undefined;
  return a.do === 'pickup' ? a.attach || undefined : holderAt(shot, a.actor, a.t);
}

/**
 * Where a prop's feet point goes so that its grip sits in its holder's hand (or mouth) at
 * time t, facing the way the holder faces.
 */
function heldPoint(
  project: Project,
  scene: Scene,
  shot: Shot,
  prop: Character,
  propScale: number,
  holderId: string,
  t: number,
  depth: number,
  propId?: string
): Held {
  const holder = resolveActor(project, scene, shot, holderId, t, depth + 1);
  const far = propId !== undefined && inFarHand(project, shot, propId, t);
  const look = propId === undefined ? {} : lookAt(shot, propId, t);
  if (
    propId !== undefined &&
    onBack(shot, propId, t) &&
    rigOf(holder.character).name === 'humanoid'
  )
    return onTheBack(holder, poseFor(holder, t), prop, propScale, look);
  return heldFrom(holder, poseFor(holder, t), prop, propScale, far, look);
}

/**
 * How far past the hand what `id` carries at t reaches, grip to working end (`tip`), in
 * scene pixels at its holder's perspective: 0 with nothing in hand. With `tool`, only a
 * prop drawn with a `tip` counts.
 */
function swungLength(
  project: Project,
  shot: Shot,
  id: string,
  t: number,
  perspective: number,
  tool = false,
  far = false
) {
  const pid = carrying(project, shot, id, t, (c) => c && (!tool || c.tip), far ? 'far' : 'near');
  if (pid === undefined) return 0;
  const prop = project.characters[pid];
  const rig = rigOf(prop);
  const [gx, gy] = gripOf(prop, lookAt(shot, pid, t));
  const [tx, ty] = prop.tip ?? [gx, 0];
  const k = (prop.height / rig.height) * shot.cast[pid].scale * perspective;
  return k * Math.hypot(tx - gx, ty - gy);
}

/**
 * Whether a `hold` or `wipe` by `id` at `to` puts a tool's working end there: it carries a
 * prop with a `tip`, and `to` is not a living thing whose shoulder a hold rests on.
 */
export function toolReaches(
  project: Project,
  shot: Shot,
  id: string,
  verb: Verb,
  to: Position | undefined,
  t: number,
  far = false
): boolean {
  if ((verb !== 'hold' && verb !== 'wipe') || to === undefined) return false;
  if (
    verb === 'hold' &&
    typeof to === 'string' &&
    shot.cast[to] &&
    project.characters[to]?.parts.eyes
  )
    return false;
  return carrying(project, shot, id, t, (c) => c?.tip, far ? 'far' : 'near') !== undefined;
}

/**
 * What `id` touches with at t: the working end (`tip`) of what it carries, else its hand.
 * In scene pixels.
 */
export function touchPoint(
  project: Project,
  scene: Scene,
  shot: Shot,
  id: string,
  t: number,
  far = false
): { x: number; y: number } {
  const pid = carrying(project, shot, id, t, (c) => c, far ? 'far' : 'near');
  if (pid !== undefined) {
    const p = resolveActor(project, scene, shot, pid, t);
    return heldPoint(project, scene, shot, p.character, p.scale / p.perspective, id, t, 0, pid).tip;
  }
  const a = resolveActor(project, scene, shot, id, t);
  return holdPoint(a, poseFor(a, t), far);
}

/**
 * A `play` by `id`: where the strings of the instrument it carries (a prop with `strings`)
 * are from the hand that holds it, in the player's box (both drawn upright, facing right).
 */
function playing(project: Project, shot: Shot, id: string, t: number): VerbHow {
  const pid = carrying(project, shot, id, t, (c) => c?.strings);
  const me = project.characters[id];
  if (pid === undefined || !me) return {};
  const prop = project.characters[pid];
  const [gx, gy] = gripOf(prop, lookAt(shot, pid, t));
  const [sx, sy] = prop.strings!;
  const k =
    ((prop.height / rigOf(prop).height) * shot.cast[pid].scale) /
    ((me.height / rigOf(me).height) * shot.cast[id].scale);
  return { strings: [k * (sx - gx), k * (sy - gy)] };
}

/** Where a carried prop goes, as heldPoint, from its holder as it stands and is posed. */
interface Held {
  point: Point;
  facing: Facing;
  turn?: ActorState['turn'];
  tilt?: ActorState['tilt'];
  tip: { x: number; y: number };
  holder: ActorState;
  pose: Pose;
  /** How far it has passed to the far hand (a bow), 0..1, or on the back: drawn behind its holder. */
  far: number;
  /** Carried on the back (`onTheBack`), not in a hand. */
  back?: boolean;
}

function heldFrom(
  holder: ActorState,
  pose: Pose,
  prop: Character,
  propScale: number,
  farHand = false,
  look: Record<string, string> = {}
): Held {
  // In the far hand (`Action.hand`) where there is one. A bow is carried in the near hand
  // like anything else, until an aim hands it to the far one, the bow hand, leaving the near
  // hand to draw; it stays there after.
  const two = !!rigOf(holder.character).farHold;
  let far =
    farHand && two ? 1 : prop.bowstring && two ? (pose.bow?.hand ?? (holder.aimed ? 1 : 0)) : 0;
  // An instrument being played passes to the hand that holds it to be played (`playPose`).
  if (prop.strings && two && pose.played) far = lerp(far, pose.played.far ? 1 : 0, pose.played.k);
  let hand = holdPoint(holder, pose);
  if (far > 0) {
    const f = holdPoint(holder, pose, true);
    hand = { x: lerp(hand.x, f.x, far), y: lerp(hand.y, f.y, far) };
  }
  const rig = rigOf(prop);
  const [gx, gy] = gripOf(prop, look);
  const k = (prop.height / rig.height) * propScale * holder.perspective;
  const side = holder.facing === 'left' ? -1 : 1;
  // A sail in a wind (a flag, drawn streaming right) faces downwind, whichever way its
  // holder faces: turned round in the hand (-1) when the wind blows behind them.
  const flip = prop.sail && holder.blown ? Math.sign(holder.blown) : 1;
  const facing: Facing = side * flip < 0 ? 'left' : 'right';
  // The working end, from the grip, in scene pixels as drawn upright (y down), in the
  // holder's own frame.
  const [tx, ty] = prop.tip ?? [gx, 0];
  const dx = flip * k * (tx - gx);
  const dy = k * (ty - gy);
  // What one hand's verbs do with what it holds (a swing, a dig) is not the other hand's.
  const worked = (farHand && two) === !!pose.workFar;
  let wield = worked ? pose.wield : undefined;
  const bite = worked ? (pose.bite ?? 0) : 0;
  const hit = worked ? pose.hit : undefined;
  if (bite > 0) {
    // Onto the floor: turned by w toward the facing, the tip sits dx sin w + dy cos w below
    // the hand; of the two swings that reach, the first coming down from overhead. Out of
    // reach, as low as it can.
    const r = Math.hypot(dx, dy);
    const drop = holder.y - hand.y;
    const a = Math.atan2(dy, dx);
    const w = (Math.asin(Math.max(-1, Math.min(1, drop / (r || 1)))) - a) * DEG;
    wield = (wield ?? 0) + (w - (wield ?? 0)) * Math.min(1, bite);
  }
  if (hit && hit.k > 0) {
    // Brought down onto what is struck: the swing that points the working end at it, from
    // wherever the hand is (the arm put it that far short of the target).
    const hr = rigOf(holder.character);
    const hk = (holder.character.height / hr.height) * holder.scale;
    const ux = hk * (hit.at[0] - hr.width / 2) - side * (hand.x - holder.x);
    const uy = holder.y + hk * (hit.at[1] - hr.height) - hand.y;
    let w = (Math.atan2(uy, ux) - Math.atan2(dy, dx)) * DEG;
    const from = wield ?? 0;
    w = from + ((((w - from + 180) % 360) + 360) % 360) - 180;
    wield = from + (w - from) * Math.min(1, hit.k);
  }
  // A bow in an aim: turned to stand across the line of it.
  if (prop.bowstring && pose.bow)
    wield = (wield ?? 0) + pose.bow.turn * bowTurn(prop, pose.bow.deg);
  // A sail (an umbrella, a flag) leaned downwind about the hand.
  if (prop.sail && holder.blown) wield = (wield ?? 0) + holder.blown;
  // At rest, a seated holder's tool is propped SEATED_TOOL above level across the lap, and
  // nothing carried goes into the floor: it swings up about the grip, the nearer way, until
  // its end rests on the floor line. A tool put to something is left where it is put.
  const free = 1 - Math.max(bite, hit?.k ?? 0);
  const r = Math.hypot(dx, dy);
  if (free > 0 && r > 0 && !prop.bowstring) {
    // The angle of the working end from the hand, y down, 0 toward the facing.
    const angle = () => Math.atan2(dy, dx) + ((wield ?? 0) * Math.PI) / 180;
    const swing = (to: number, k: number) => {
      const d = to - angle();
      wield = (wield ?? 0) + Math.atan2(Math.sin(d), Math.cos(d)) * DEG * k;
    };
    const sat = prop.tip ? Math.min(1, holder.sit) * free : 0;
    if (sat > 0 && Math.sin(angle()) > -Math.sin(SEATED_TOOL))
      swing(Math.cos(angle()) >= 0 ? -SEATED_TOOL : Math.PI + SEATED_TOOL, sat);
    const floor = holder.y + (holder.sit > 0 && !holder.perched ? holder.seat : 0);
    const drop = floor - hand.y;
    if (Math.abs(drop) < r && r * Math.sin(angle()) > drop) {
      const q = Math.asin(drop / r);
      swing(Math.cos(angle()) >= 0 ? q : Math.PI - q, free);
    }
  }
  const rad = ((wield ?? 0) * Math.PI) / 180;
  return {
    point: {
      x: hand.x - k * side * flip * (gx - rig.width / 2),
      y: hand.y + k * (rig.height - gy),
      scale: holder.perspective,
    },
    facing,
    // Faced downwind, it does not turn round with its holder.
    turn: prop.sail && holder.blown ? undefined : holder.turn,
    // Swung by the hand (a stick in a blow): turned about the grip, top toward the facing.
    tilt: wield ? { deg: side * wield, x: hand.x, y: hand.y } : undefined,
    tip: {
      x: hand.x + side * (dx * Math.cos(rad) - dy * Math.sin(rad)),
      y: hand.y + dx * Math.sin(rad) + dy * Math.cos(rad),
    },
    holder,
    pose,
    far,
  };
}

/**
 * How far behind its holder a carried prop is drawn (`ActorState.behind`): as far as it has
 * passed into the other hand, when that arm is drawn behind the body (the near arm of a body
 * drawn three-quarters holds in front of it). A bow always; never an instrument being
 * played, which is drawn over its player (compose.ts), whichever hand holds it.
 */
function behindHolder(prop: Character, held: Held | undefined): number {
  if (!held || prop.bowstring || held.back) return held?.far ?? 0;
  if (prop.strings && held.pose.played) return 0;
  const rig = rigOf(held.holder.character);
  return otherHandBehind(rig) ? held.far : 0;
}

/**
 * A prop carried on the back: hung by its grip from high on the back (`backPoint`), facing
 * as its carrier does, and turned with the torso as it leans and bobs. Drawn behind the
 * whole body, unless the carrier is seen from behind, walking into the screen.
 */
function onTheBack(
  holder: ActorState,
  pose: Pose,
  prop: Character,
  propScale: number,
  look: Record<string, string>
): Held {
  const back = backPoint(holder, pose);
  const rig = rigOf(prop);
  const [gx, gy] = gripOf(prop, look);
  const [tx, ty] = prop.tip ?? [gx, 0];
  const k = (prop.height / rig.height) * propScale * holder.perspective;
  // Through a turn it flips over when the body does, at full width: narrowed with the body
  // as a prop in the hand is, a load as deep as a bundle of firewood thins to a sliver.
  const side = sideOf(holder) < 0 ? -1 : 1;
  const rad = (back.deg * Math.PI) / 180;
  const dx = k * (tx - gx);
  const dy = k * (ty - gy);
  return {
    point: {
      x: back.x - k * side * (gx - rig.width / 2),
      y: back.y + k * (rig.height - gy),
      scale: holder.perspective,
    },
    facing: side < 0 ? 'left' : 'right',
    tilt: back.deg ? { deg: side * back.deg, x: back.x, y: back.y } : undefined,
    tip: {
      x: back.x + side * (dx * Math.cos(rad) - dy * Math.sin(rad)),
      y: back.y + dx * Math.sin(rad) + dy * Math.cos(rad),
    },
    holder,
    pose,
    far: pose.back ? 0 : 1,
    back: true,
  };
}

const DEG = 180 / Math.PI;
/** How far above level a seated holder props up a tool at rest, radians. */
const SEATED_TOOL = (30 * Math.PI) / 180;

/** Clods a dig's blow throws up, and a blow struck on the ground. */
const DIG_CLODS = 14;
const BLOW_CLODS = 4;

/** Whether a `strike` at `to` comes down on the floor: a spot or a plain place, not someone or a worktop. */
function onTheGround(shot: Shot, scene: Scene, to: Position | undefined): boolean {
  if (to === undefined) return false;
  if (typeof to !== 'string') return true;
  return !shot.cast[to] && !scene.anchors[to]?.use?.at;
}

/** The clods of a held tool's `dig` blows, and the dust of a `strike` on the ground, for SOIL_TIME after each. */
function soilBursts(
  project: Project,
  scene: Scene,
  shot: Shot,
  prop: Character,
  propId: string,
  propScale: number,
  holderId: string,
  t: number,
  depth: number
): SoilBurst[] {
  const out: SoilBurst[] = [];
  shot.actions.forEach((a, n) => {
    if (a.actor !== holderId || a.t > t) return;
    const blow = a.do === 'strike' && onTheGround(shot, scene, a.to);
    if (a.do !== 'dig' && !blow) return;
    const d = actionDuration(a);
    if (t > a.t + d + SOIL_TIME) return;
    (blow ? [d * STRIKE_HIT] : digHits(d)).forEach((h, i) => {
      const at = a.t + h;
      if (at > t || t - at >= SOIL_TIME || holderAt(shot, propId, at) !== holderId) return;
      const held = heldPoint(project, scene, shot, prop, propScale, holderId, at, depth, propId);
      const holder = resolveActor(project, scene, shot, holderId, at, depth + 1);
      out.push({
        x: held.tip.x,
        y: held.tip.y,
        age: t - at,
        scale: holder.scale * (holder.character.height / 250),
        side: holder.facing === 'left' ? -1 : 1,
        salt: `${shot.id}:${n}:${i}`,
        clods: blow ? BLOW_CLODS : DIG_CLODS,
      });
    });
  });
  return out;
}

export function resolveActor(
  project: Project,
  scene: Scene,
  shot: Shot,
  id: string,
  t: number,
  depth = 0
): ActorState {
  // The engine's own staging (listeners turning to a speaker) is part of the shot it plays.
  shot = staged(project, scene, shot);
  const character = project.characters[id];
  const cast = shot.cast[id];
  // With the props it pulls free, for the stagger back as each comes loose.
  const actions = shot.actions
    .filter((a) => a.actor === id || (pulledFree(a) && a.attach === id))
    .sort((a, b) => a.t - b.t);

  let point = resolvePosition(project, scene, cast.at);
  if (cast.on) point = { ...point, rides: { base: cast.on, at: 0 } };
  const ride = (p: Point, time: number) => ridePoint(project, scene, shot, p, time, depth);
  // Moving between two spots that may each be on someone, where both of them are at `time`.
  const along = (m: Move, time: number) =>
    movePoint({ ...m, from: ride(m.from, time), to: ride(m.to, time) }, time);
  let facing: Facing = cast.facing;
  let scale = cast.scale;
  let visible = cast.visible;
  let hidden = cast.hidden ?? false;
  let opacity = cast.opacity ?? 1;
  let emotion: Emotion = cast.emotion;
  let face: Record<string, string> = {};
  let sitting = false;
  let seat = 0;
  let perched = false;
  // Got up onto where it stands by a jump or a climb, so it stands on it again after sitting
  // there; cast or walked onto furniture, it gets up onto the floor in front.
  let climbed = false;
  // A raised bed's height (a cot with a `floor`): `seat` stays 0 while lying on it and takes
  // this as it gets up, stepping down in front as off a seat.
  let bed = 0;
  // Standing on another actor, and when a move that takes it off lands.
  let on = cast.on;
  let offAt = Infinity;
  // Sat astride a mount (a sit with `on`): the mount it got up onto.
  let astride: string | undefined;
  // A person climbs onto a raised seat and off it on their legs (the pose does it); an
  // animal hops up and down.
  const hops = rigOf(character).name !== 'humanoid';
  const hop = (from: Point, to: Point, at: number): Move => ({
    verb: 'jump',
    from,
    to,
    t0: at,
    t1: at + VERB_DURATION.jump!,
    rest: at,
  });
  /**
   * Getting up off a raised seat: on it until `at`, then on the floor in front of it (an
   * animal hops down onto it). Gives when it is on the floor.
   */
  let rise: { at: number; seat: Point; hop?: Move } | undefined;
  const getUp = (at: number, seated: boolean): number => {
    const lift = seat > 0 ? seat : bed;
    bed = 0;
    if (!seated || lift <= 0) return at;
    // Stood on the seat to sit on it: stands up on it again.
    if (perched) {
      rise = { at, seat: point };
      return at;
    }
    // Off a cot, as off a chair: the legs come down to the floor as it sits up and rises.
    seat = lift;
    const floor = { ...point, y: point.y + lift, ground: undefined };
    rise = { at, seat: point, hop: hops ? hop(point, floor, at) : undefined };
    point = floor;
    return rise.hop?.t1 ?? at;
  };
  /**
   * Going to sit or lie somewhere else: walking there (an animal then hopping up onto a
   * raised seat) until `at`, then on `point`. `undo` is how it stood before, to go back to
   * if something else comes first.
   */
  let perch: { at: number; point: Point; seat: number; hop?: Move; undo: () => void } | undefined;
  let sitAt = -Infinity;
  let sitFrom = 0;
  let lying = false;
  let lieAt = -Infinity;
  let lieFrom = 0;
  let propped = false;
  let propAt = -Infinity;
  let propFrom = 0;
  let propTime = LIE_TIME;
  let turnAt = -Infinity;
  let turnFrom: Facing = facing;
  let holder: string | undefined;
  /** Taken up mid-shot: how far it was from the hand that took it, when it did. */
  let lift: { at: number; dx: number; dy: number } | undefined;
  /** A creature taken up facing the other way from its carrier: when, and which way it faced. */
  let taken: { at: number; from: Facing } | undefined;
  let takeAt = -Infinity;
  // The take a blow gives, whatever the face shows.
  let takeEmotion: Emotion | undefined;
  /** An arrow left on the string of a bow lowered without a shot. */
  let nocked: string | undefined;
  /** Parts caught at a point (`catch`), where and since when; and those let go, when. */
  const caught = new Map<string, { to: Position; at: number }>();
  const freed: { part: string; at: number }[] = [];
  let move: Move | undefined;
  /** A prop just let go of, falling. */
  let drop: Move | undefined;
  let locoStart = 0;
  let locomotion: Locomotion = 'idle';
  const verbs: ActiveVerb[] = [];
  /**
   * Verbs whose hand goes somewhere in the scene, put into the box once the actor's place is
   * known. `stands`: where a prop taken or set down stands (reached for only off the floor).
   */
  const aims: {
    v: ActiveVerb;
    spot: () => { x: number; y: number; stands?: number } | undefined;
  }[] = [];
  /** This actor as it ends up at t, for the aims that depend on where it stands. */
  let me: ActorState | undefined;
  let bubble: Bubble | undefined;
  let talking = false;
  let mouth: boolean | undefined;
  let sitTime = SIT_TIME;
  let lieTime = LIE_TIME;
  const sitAmount = (time: number) =>
    lerp(sitFrom, sitting ? 1 : 0, clamp01((time - sitAt) / sitTime));
  const turnTo = (to: Facing, at: number) => {
    if (to === facing) return;
    turnFrom = facing;
    turnAt = at;
    facing = to;
  };
  const sitTo = (down: boolean, at: number, time = SIT_TIME) => {
    if (down === sitting) return;
    sitFrom = sitAmount(at);
    sitAt = at;
    sitTime = time;
    sitting = down;
  };
  const lieAmount = (time: number) =>
    lerp(lieFrom, lying ? 1 : 0, clamp01((time - lieAt) / lieTime));
  const propAmount = (time: number) =>
    lerp(propFrom, propped ? 1 : 0, clamp01((time - propAt) / propTime));
  const propTo = (up: boolean, at: number, time: number) => {
    if (up === propped) return;
    propFrom = propAmount(at);
    propAt = at;
    propTime = time;
    propped = up;
  };
  const lieTo = (down: boolean, at: number, time = LIE_TIME) => {
    // Sitting up or getting up, the head comes down off the lap first.
    if (!down) propTo(false, at, time);
    if (down === lying) return;
    lieFrom = lieAmount(at);
    lieAt = at;
    lieTime = time;
    lying = down;
  };
  // A `duration` on sit, lie or stand is the whole change; going between standing and
  // lying it is shared between the sitting and the lying part as the defaults are.
  const share = (a: Action, parts: number) => (a.duration ?? parts) / parts;
  // Sat or lying down, it gets up first (sitting up, then standing) and sets off once it is
  // up; setting off at once would slide it along the floor as it rose. Gives when it can.
  const setOff = (at: number): number => {
    // Astride, it springs off from the saddle: the legs come straight as it goes.
    if (astride && sitting) {
      sitTo(false, at, ASTRIDE_OFF);
      return at;
    }
    const lie = lieAmount(at);
    lieTo(false, at, Math.max(1e-3, LIE_TIME * lie));
    const risen = lie > 0 ? lieAt + lieTime : at;
    const seated = sitting;
    sitTo(false, risen);
    return getUp(Math.max(risen, sitAmount(at) > 0 ? sitAt + sitTime : at), seated);
  };
  const stance = () => {
    const s = { sitting, sitFrom, sitAt, sitTime, lying, lieFrom, lieAt, lieTime };
    const p = { propped, propFrom, propAt, propTime };
    return () => {
      ({ sitting, sitFrom, sitAt, sitTime, lying, lieFrom, lieAt, lieTime } = s);
      ({ propped, propFrom, propAt, propTime } = p);
    };
  };

  for (const a of actions) {
    if (a.t > t) break;
    // Where is the actor when this action starts? Stopped part way, it is no longer on anyone.
    if (move) {
      const e = moveProgress(move, a.t);
      point = e <= 0 ? move.from : e >= 1 ? move.to : along(move, a.t);
    }
    if (rise && a.t >= (rise.hop?.t1 ?? rise.at)) {
      rise = undefined;
      seat = 0;
    }
    if (perch && a.t >= perch.at) {
      point = perch.point;
      seat = perch.seat;
      move = undefined;
      perch = undefined;
    }
    // Told to do something else before it got to its seat: it does not sit there after all.
    if (perch && (a.set?.at || (a.do && (isMoveVerb(a.do) || SETTLE_VERBS.has(a.do))))) {
      perch.undo();
      perch = undefined;
    }
    if (a.actor !== id) {
      // Something it pulls on comes free: stood, it staggers back a step (sat, the pose
      // rocks it back on the seat).
      const free = attachTime(a);
      if (!sitting && lieAmount(free) === 0 && depth < MAX_DEPTH) {
        const back =
          (facing === 'left' ? 1 : -1) * STAGGER * character.height * scale * point.scale;
        const end = a.t + actionDuration(a);
        const to = { ...point, x: point.x + back };
        move = { verb: 'move', from: point, to, t0: free, t1: end, rest: locoStart };
      }
      continue;
    }

    // Let go before `set`, so a `set.at` in the same action puts the prop down there.
    // A pickup takes hold, and a putdown lets go, only once the stooping hand is down.
    const at = attachTime(a);
    if (a.attach !== undefined && at <= t) {
      if (a.attach) {
        // Taken mid-shot, it travels from where it was (on the floor, in another hand) into
        // the hand, rather than jumping to it.
        if (at > 0 && depth < MAX_DEPTH) {
          const from = holder
            ? heldPoint(project, scene, shot, character, scale, holder, at - 1e-6, depth, id).point
            : point;
          const held = heldPoint(project, scene, shot, character, scale, a.attach, at, depth, id);
          const dx = from.x - held.point.x;
          const dy = from.y - held.point.y;
          // From across the stage it would fly: that is a cut in all but name, so it jumps.
          const far = Math.hypot(dx, dy) > project.characters[a.attach].height;
          lift = a.do === 'pickup' || !far ? { at, dx, dy } : undefined;
          taken = character.parts.eyes ? { at, from: facing } : undefined;
        } else lift = taken = undefined;
        holder = a.attach;
      } else if (holder && depth < MAX_DEPTH) {
        // Let go: from where the hand was just before (the arm relaxes after), still facing
        // the way it was carried, not back to how it was cast.
        const before = Math.max(0, at - 1e-6);
        const held = heldPoint(project, scene, shot, character, scale, holder, before, depth, id);
        point = held.point;
        facing = turnFrom = held.facing;
        if (a.do !== 'putdown' && !a.set?.at) {
          // Dropped, it falls straight down to the floor its carrier stands on, or past the
          // perch a carrier up a tree stands on, to the ground.
          const carrier = resolveActor(project, scene, shot, holder, at, depth + 1);
          const floor = carrier.y + (carrier.sit > 0 && !carrier.perched ? carrier.seat : 0);
          const perch = carrier.perched ? { x: carrier.x, y: carrier.y } : undefined;
          drop = fallMove(point, landing(scene.walk ?? [], point, floor, perch), at, at);
        }
        if (a.do === 'putdown') {
          // Set down from the low hand: onto `to`, or the floor the carrier stands on.
          const carrier = resolveActor(project, scene, shot, holder, at, depth + 1);
          const to = a.to
            ? resolvePosition(project, scene, a.to)
            : { x: point.x, y: carrier.y, scale: carrier.perspective };
          move = { verb: 'move', from: point, to, t0: at, t1: at + SETTLE_TIME, rest: at };
        }
        holder = undefined;
        lift = undefined;
      } else holder = undefined;
      if (a.do !== 'putdown') move = drop;
      drop = undefined;
    }
    if (offAt <= a.t) {
      on = undefined;
      offAt = Infinity;
    }
    if (a.set) {
      if (a.set.at) {
        point = resolvePosition(project, scene, a.set.at);
        if (a.on) point = { ...point, rides: { base: a.on, at: a.t } };
        move = undefined;
        rise = undefined;
        on = a.on;
        offAt = Infinity;
        astride = undefined;
      }
      if (a.set.facing) turnTo(a.set.facing, a.t);
      if (a.set.scale) scale = a.set.scale;
      if (a.set.visible !== undefined) visible = a.set.visible;
      if (a.set.hidden !== undefined) hidden = a.set.hidden;
      if (a.set.opacity !== undefined) opacity = a.set.opacity;
    }
    if (a.fade !== undefined) {
      const u = clamp01((t - a.t) / (a.duration ?? 1));
      opacity = lerp(opacity, a.fade, easeInOut(u));
    }
    if (a.emotion) {
      if (a.emotion !== emotion) takeAt = a.t;
      emotion = a.emotion;
    }
    if (a.face) {
      face = { ...face, ...a.face };
      // An empty variant hands the part back to the emotion, blinking and talking.
      for (const [part, variant] of Object.entries(a.face)) if (!variant) delete face[part];
    }

    if (a.say) {
      const d = lineDuration(project, shot, a);
      if (t < a.t + d) {
        bubble = {
          text: shownText(a.say),
          style: a.bubble ?? 'speech',
          age: t - a.t,
          left: a.t + d - t,
        };
        // A thought is not said out loud: the mouth stays still.
        talking = a.bubble !== 'thought';
        // A voiced line moves the mouth with its sound, and closes it in the pauses; it is
        // open through a growl or a laugh the line starts with.
        const clip = clipFor(project, shot, a);
        const u = t - a.t - lineLead(project, shot, a);
        mouth = !talking ? undefined : u < 0 ? true : clip ? mouthOpen(clip, u) : undefined;
      }
    }
    // A roar, a bark, a laugh: the mouth is open while it sounds, unless the shot sets it.
    if (a.sound && !talking && !face.mouth && soundTraits(a.sound).mouth) {
      const src = resolveSound(project, a.sound, actionSalt(shot, a));
      const length = Math.min(MOUTH_SOUND_MAX, (src && soundLength(src)) ?? MOUTH_SOUND_MAX / 2);
      if (t < a.t + length) {
        talking = true;
        mouth = true;
      }
    }

    // A pickup or putdown is the carrier's stoop, a give the two hands', not something the
    // prop does.
    if (a.catch !== undefined) {
      // Let go of: each caught part swings back from how the catch had bent it.
      if (a.catch === false) {
        for (const part of caught.keys()) freed.push({ part, at: a.t });
        caught.clear();
      } else if (a.to !== undefined) caught.set(a.catch, { to: a.to, at: a.t });
    }

    if (a.do && !isStoop(a) && a.do !== 'give' && !pulledFree(a)) {
      const verb = a.do;
      if (verb === 'fall') {
        // Off a shelf, a branch, a wall: straight down to the ground under it. A carried
        // thing is let go of with attach false, which drops it the same way.
        if (!holder) {
          const floor = landing(scene.walk ?? [], point, point.y + 1, point);
          move = fallMove(point, floor, a.t, locoStart) ?? move;
        }
      } else if (isMoveVerb(verb)) {
        // Setting off from on someone: from where that spot has got to, not where it was
        // taken (which gives the way it faces, how far it goes and where it lands).
        if (point.rides && depth < MAX_DEPTH)
          point = {
            ...ride(point, a.t),
            rides: point.rides.spot ? point.rides : { base: point.rides.base, at: a.t },
          };
        let to = a.to ? resolvePosition(project, scene, a.to) : point;
        const through = throughOf(project, scene, a);
        const d = actionDuration(a, point, to, scene, through);
        const t0 = setOff(a.t);
        climbed = verb === 'jump' || verb === 'climb' || verb === 'fly';
        // A spot on someone is read off them as they are when it lands there.
        if (a.on && to.rides?.base !== a.on) to = { ...to, rides: { base: a.on, at: t0 + d } };
        const via = viaOf(scene, verb, point, to, through);
        move = {
          verb,
          from: point,
          to,
          t0,
          t1: t0 + d,
          rest: locoStart,
          ...(via.length ? { via } : {}),
          ...sizing(scene, verb, point, to, via),
          ...(a.lean && (verb === 'walk' || verb === 'run') ? { lean: a.lean } : {}),
        };
        locoStart = t0;
        // Up onto someone from when it sets off; off them once it lands somewhere else.
        if (a.on) {
          on = a.on;
          offAt = Infinity;
        } else if (on && a.to) offAt = t0 + d;
        for (const leg of legFacings(move, a.t)) if (leg.at <= t) turnTo(leg.facing, leg.at);
        if (verb === 'jump' && t >= t0 && t < t0 + d) verbs.push({ verb, u: (t - t0) / d });
      } else if (verb === 'sit' && a.on) {
        // Up astride a mount: a hop from where it stands onto the saddle, sitting as it
        // lands, the saddle followed wherever the mount has got to by then.
        const d = a.duration ?? VERB_DURATION.jump!;
        const t0 = a.t === 0 && d <= OPENING ? -d : setOff(a.t);
        const spot = saddleOf(project.characters[a.on] ?? character);
        const to: Point = { ...point, rides: { base: a.on, at: t0 + d, spot } };
        move = { verb: 'jump', from: point, to, t0, t1: t0 + d, rest: locoStart };
        on = a.on;
        offAt = Infinity;
        astride = a.on;
        rise = undefined;
        perch = undefined;
        seat = 0;
        perched = false;
        climbed = false;
        lieTo(false, t0, 1e-3);
        sitTo(true, t0 + d * MOUNT_SIT, d * (1 - MOUNT_SIT));
        if (t >= t0 && t < t0 + d) verbs.push({ verb: 'jump', u: (t - t0) / d });
      } else if (verb === 'sit' || verb === 'lie') {
        astride = undefined;
        // Sitting again before it was up: still on the seat.
        const again = rise !== undefined;
        if (rise) {
          point = rise.seat;
          rise = undefined;
        }
        // Sitting down where it stands: a person standing on a raised seat (jumped up onto a
        // branch) sits from there, not from the floor below it; on furniture it was cast or
        // walked onto, it sits with its feet on the floor.
        const fresh = !sitting && !again && !hops;
        const perches = (p: Point) => climbed || furnitureHeight(scene, p) === 0;
        if (fresh) perched = perches(point);
        const from = point;
        // When it starts to sit: at once, or once it has got there.
        let at = a.t;
        if (a.to) {
          const to = resolvePosition(project, scene, a.to);
          // Where it stands now, and where it will stand to sit (or lie) there.
          const ground = sitting ? { ...point, y: point.y + seat } : point;
          // How far the floor is below it: a cot is lain on from the floor in front of it.
          const high = verb === 'sit' ? seatHeight(scene, ground, to) : furnitureHeight(scene, to);
          const foot = { ...to, y: to.y + high, ground: undefined };
          // Already standing on the seat (cast there): sits where it is, not down to the
          // floor under a high seat and back up.
          const there = Math.hypot(to.x - point.x, to.y - point.y) < 1;
          const far = !there && Math.hypot(foot.x - ground.x, foot.y - ground.y) > APPROACH;
          const up = hops && high > 0 && !there;
          if (fresh) perched = there && perches(to);
          if (far || up) {
            // Up, across to the foot of it and (an animal) up onto it, then down.
            at = setOff(a.t);
            if (far) {
              const d = moveDuration('walk', point, foot, undefined, scene);
              const via = viaOf(scene, 'walk', point, foot);
              move = { verb: 'walk', from: point, to: foot, t0: at, t1: at + d, rest: locoStart };
              if (via.length) Object.assign(move, { via }, sizing(scene, 'walk', point, foot, via));
              locoStart = at;
              for (const leg of legFacings(move, a.t)) if (leg.at <= t) turnTo(leg.facing, leg.at);
              at += d;
            }
            const jump = up ? hop(foot, to, at) : undefined;
            perch = { at: jump?.t1 ?? at, point: to, seat: high, hop: jump, undo: stance() };
            at = perch.at;
          } else {
            point = to;
            move = undefined;
          }
          // After any getting up to go there, which leaves the bed it was on.
          bed = verb === 'lie' ? furnitureHeight(scene, to) : 0;
        } else if (verb === 'lie' && fresh && !perched) bed = furnitureHeight(scene, point);
        // Opening a shot already sat or lying (at 0, done in a blink): it is done by the first
        // frame, which would otherwise show it still standing for a frame at the cut.
        if (a.t === 0 && at === 0 && a.duration !== undefined && a.duration <= OPENING)
          at = -a.duration;
        if (verb === 'sit') {
          if (!sitting && !perch) seat = seatHeight(scene, from, point);
          // Already lying: sit back up.
          const k = share(a, lying ? LIE_TIME : SIT_TIME);
          sitTo(true, at, SIT_TIME * k);
          lieTo(false, at, LIE_TIME * k);
        } else {
          // Lying is on the surface itself: sit down on it first, then lie back.
          const k = share(a, (sitting ? 0 : SIT_TIME) + LIE_TIME);
          const down = sitting ? 0 : SIT_TIME * k;
          if (!sitting && !perch) seat = 0;
          sitTo(true, at, SIT_TIME * k);
          // Raised onto a lap (or let down off it) as it lies back, or, lying already, over
          // the action: taken up into someone's lap where it fell.
          propTo(!!a.propped, at + down, LIE_TIME * k);
          lieTo(true, at + down, LIE_TIME * k);
        }
      } else if (verb === 'stand') {
        // From lying, sit up first, then get up.
        const k = share(a, (lying ? LIE_TIME : 0) + SIT_TIME);
        const up = a.t + (lying ? LIE_TIME * k : 0);
        getUp(up + SIT_TIME * k, sitting);
        sitTo(false, up, SIT_TIME * k);
        lieTo(false, a.t, LIE_TIME * k);
      } else if (verb === 'appear' || verb === 'disappear') {
        const d = actionDuration(a);
        const u = clamp01((t - a.t) / d);
        visible = true;
        // The pop itself is a verb (scale with overshoot); the fade is quicker than it.
        opacity = verb === 'appear' ? clamp01(u * 3) : 1 - clamp01((u - 0.35) / 0.65);
        if (u < 1) verbs.push({ verb, u });
        else if (verb === 'disappear') visible = false;
      } else if (verb === 'aim') {
        // Drawing a bow at `to`, turned to face it; cut short by a shot, followed through.
        // The first takes the bow into the far hand, where it stays.
        const aimed = aimedBefore(project, shot, a);
        const d = aimSpan(shot, a);
        const lo = looseOf(shot, a);
        const to = a.to;
        if (to && depth < MAX_DEPTH) {
          const at = aimSpot(project, scene, shot, to, a.t, depth);
          if (Math.abs(at.x - point.x) > 1) turnTo(at.x > point.x ? 'right' : 'left', a.t);
        }
        if (t < a.t + d) {
          const v: ActiveVerb = {
            verb,
            u: (t - a.t) / d,
            span: d,
            loose: lo === undefined ? undefined : lo - a.t,
            handOver: !aimed,
          };
          verbs.push(v);
          if (to && depth < MAX_DEPTH)
            aims.push({ v, spot: () => aimSpot(project, scene, shot, to, t, depth) });
          nocked = undefined;
        } else nocked = lo === undefined ? a.arrow : undefined;
      } else if (verb === 'shoot') {
        // The aim it looses does it all.
      } else {
        const d = actionDuration(a);
        if (t < a.t + d) {
          const v: ActiveVerb = {
            verb,
            u: (t - a.t) / d,
            span: d,
            ...howOf(a, character),
            ...(a.hand ? { handed: true } : {}),
          };
          if (verb === 'play') Object.assign(v, playing(project, shot, id, t));
          verbs.push(v);
          const to = a.to;
          if (
            (verb === 'wipe' ||
              verb === 'hold' ||
              verb === 'strike' ||
              verb === 'eat' ||
              verb === 'pull') &&
            to &&
            depth < MAX_DEPTH
          ) {
            aims.push({
              v,
              spot: () => wipeSpot(project, scene, shot, to, t, depth, verb, me),
            });
            if (toolReaches(project, shot, id, verb, to, t, v.far)) v.tool = true;
            v.shoulder = verb === 'hold' && shoulderOf(project, shot, to) !== undefined;
          }
        }
      }
    }
  }

  // Stooping for a prop someone else's action names: taking it up or setting it down.
  for (const a of shot.actions) {
    if (a.t > t || stooper(shot, a) !== id) continue;
    const d = actionDuration(a);
    if (t >= a.t + d) continue;
    // Into the hand the attach names, or out of the one that holds it.
    const far =
      a.do === 'pickup' ? otherHand(character, a.hand) : inFarHand(project, shot, a.actor!, a.t);
    const v: ActiveVerb = { verb: a.do!, u: (t - a.t) / d, span: d, far, stoop: a.stoop };
    verbs.push(v);
    // Off a table or into a hand the hand goes to the grip; onto a table, to where the grip
    // will be once it is set down there.
    const prop = a.actor!;
    const to = a.to;
    if (depth >= MAX_DEPTH) continue;
    if (a.do === 'pickup')
      aims.push({
        v,
        spot: () => {
          const p = resolveActor(project, scene, shot, prop, attachTime(a) - 1e-6, depth + 1);
          return { ...gripAt(p.character, p, p.scale, p.facing, p.face), stands: p.y };
        },
      });
    else if (to)
      aims.push({
        v,
        spot: () => {
          const p = resolveActor(project, scene, shot, prop, a.t, depth + 1);
          const at = resolvePosition(project, scene, to);
          const k = (p.scale / p.perspective) * at.scale;
          return { ...gripAt(p.character, at, k, p.facing, p.face), stands: at.y };
        },
      });
  }

  // Pulling a prop free: both hands on its grip, as it is just before it comes loose.
  for (const a of shot.actions) {
    if (!pulledFree(a) || a.attach !== id || a.t > t) continue;
    const d = actionDuration(a);
    if (t >= a.t + d) continue;
    const v: ActiveVerb = {
      verb: 'pull',
      u: (t - a.t) / d,
      span: d,
      ...howOf(a, character),
      free: true,
    };
    verbs.push(v);
    const prop = a.actor!;
    const at = Math.min(t, attachTime(a) - 1e-6);
    if (depth < MAX_DEPTH)
      aims.push({
        v,
        spot: () => wipeSpot(project, scene, shot, prop, at, depth, 'pull', me),
      });
  }

  // A give: the one handing it over and the one taking it each reach out to where their
  // hands meet.
  for (const a of shot.actions) {
    if (a.do !== 'give' || a.t > t) continue;
    const who = giveParties(shot, a);
    if (!who || (who.giver !== id && who.taker !== id)) continue;
    const d = actionDuration(a);
    if (t >= a.t + d) continue;
    // The giver reaches with the hand it is in, the taker with the one the attach names.
    const far =
      who.giver === id ? inFarHand(project, shot, a.actor!, a.t) : otherHand(character, a.hand);
    const v: ActiveVerb = { verb: 'give', u: (t - a.t) / d, span: d, far };
    verbs.push(v);
    if (depth < MAX_DEPTH) aims.push({ v, spot: () => meetingPoint(project, scene, shot, a) });
  }

  let travel: Travel | undefined;
  if (move) {
    point = along(move, t);
    if (t < move.t0) {
      locoStart = move.rest;
    } else if (t < move.t1) {
      if (move.verb === 'walk' || move.verb === 'run' || move.verb === 'climb') {
        const k = (character.height / rigOf(character).height) * scale;
        const m = move;
        travel = {
          dist: canonicalDistance(m, moveProgress(m, t), k),
          total: canonicalDistance(m, 1, k),
          time: m.t1 - m.t0,
          ...(m.lean && character.rig === 'humanoid' ? { step: 1 - LEAN.step * m.lean } : {}),
        };
      }
      locomotion =
        move.verb === 'walk' || move.verb === 'run' || move.verb === 'fly' || move.verb === 'climb'
          ? move.verb
          : move.verb === 'jump'
            ? 'idle'
            : 'move';
    } else {
      locoStart = move.t1;
    }
  }

  const turnTime = character.rig === 'quadruped' ? QUAD_TURN_TIME : TURN_TIME;
  let turn = t - turnAt < turnTime ? { from: turnFrom, u: (t - turnAt) / turnTime } : undefined;
  const heldBy = holder && depth < MAX_DEPTH ? holder : undefined;
  let tilt: ActorState['tilt'];
  let soil: SoilBurst[] | undefined;
  let bowHeld: Held | undefined;
  if (heldBy) {
    const held = heldPoint(project, scene, shot, character, scale, heldBy, t, depth, id);
    bowHeld = held;
    point = held.point;
    if (lift && t < lift.at + LIFT_TIME) {
      const k = 1 - easeInOut((t - lift.at) / LIFT_TIME);
      point = { ...point, x: point.x + lift.dx * k, y: point.y + lift.dy * k };
    }
    facing = held.facing;
    tilt = held.tilt;
    // A ghost's lyre is a ghost's too: what is carried fades with its carrier.
    opacity *= held.holder.opacity;
    const burst = soilBursts(project, scene, shot, character, id, scale, heldBy, t, depth);
    if (burst.length) soil = burst;
    // Taken up facing the other way, a creature turns round in the hands rather than
    // flipping at once.
    turn =
      held.turn ??
      (taken && taken.from !== facing && t - taken.at < turnTime
        ? { from: taken.from, u: (t - taken.at) / turnTime }
        : undefined);
    locomotion = 'idle';
  }
  const hopping = (m: Move | undefined) => {
    if (!m || t < m.t0 || t >= m.t1 || heldBy) return false;
    point = movePoint(m, t);
    verbs.push({ verb: 'jump', u: (t - m.t0) / (m.t1 - m.t0) });
    return true;
  };
  // Still getting up off a raised seat: on the seat, which the pose lowers to the floor.
  const rising = rise && t < rise.at && !heldBy;
  if (rising) point = rise!.seat;
  else if (rise) {
    seat = 0;
    hopping(rise.hop);
  }
  // Got to the seat it was going to: on it.
  if (perch && !heldBy && !hopping(perch.hop) && t >= perch.at) {
    point = perch.point;
    seat = perch.seat;
  }
  // Standing still on someone: wherever that spot on them has got to.
  if (point.rides) point = ride(point, t);
  if (offAt <= t) on = undefined;
  // Feet a few pixels above the ground are put on it: a walker on its own feet, on the
  // floor (not on a seat, someone, a perch, or in the air jumping or falling).
  const habitat = habitatOf(character);
  if (
    !heldBy &&
    !on &&
    !point.rides &&
    !perched &&
    seat === 0 &&
    habitat.includes('land') &&
    !habitat.includes('air') &&
    !(move?.fall && t < move.t1) &&
    locomotion !== 'climb' &&
    !verbs.some((v) => v.verb === 'jump')
  ) {
    const y = snapDown(groundOf(scene), point);
    if (y !== undefined) point = { ...point, y, ground: undefined };
  }
  const near = carrying(project, shot, id, t, undefined, 'near') !== undefined;
  const farHeld = carrying(project, shot, id, t, undefined, 'far') !== undefined;
  const holding = near || farHeld;
  const blown = holding ? blownAt(project, scene, shot, id, facing, t) : 0;
  // Struck: knocked back from the blow, wincing, then steady again.
  const blow = heldBy || on ? undefined : blowOn(project, scene, shot, id, point, t, depth);
  let knock: ActorState['knock'];
  if (blow) {
    const age = t - blow.at;
    knock = { u: age / KNOCK_TIME, away: blow.from === facing ? -1 : 1 };
    const eyes = character.parts.eyes;
    if (age < WINCE_TIME && !face.eyes && typeof eyes === 'object' && eyes.closed !== undefined)
      face = { ...face, eyes: 'closed' };
    if (t - takeAt >= TAKE_TIME) {
      takeAt = blow.at;
      takeEmotion = 'scared';
    }
  }
  // Astride, it faces as its mount does and turns with it, leaning into its stride.
  let mount: ActorState | undefined;
  if (astride && on === astride && sitAmount(t) > 0 && depth < MAX_DEPTH && shot.cast[astride]) {
    mount = resolveActor(project, scene, shot, astride, t, depth + 1);
    facing = mount.facing;
    turn = mount.turn;
  }
  const pace =
    move && (move.verb === 'run' || move.verb === 'fly') && t >= move.t0 && t < move.t1
      ? easeInOut(clamp01(Math.min(t - move.t0, move.t1 - t) / PACE_TIME))
      : 0;
  const lean =
    move?.lean && character.rig === 'humanoid' && !heldBy && t >= move.t0 && t < move.t1
      ? move.lean * easeInOut(clamp01(Math.min(t - move.t0, move.t1 - t) / LEAN.time))
      : 0;
  const state: ActorState = {
    id,
    character,
    x: point.x,
    y: point.y,
    scale: scale * point.scale,
    facing,
    ...(mount ? { astride: { lean: mount.pace ?? 0 } } : {}),
    ...(pace ? { pace } : {}),
    ...(lean ? { lean } : {}),
    visible,
    ...(hidden ? { hidden } : {}),
    // A load on the back fades as its carrier lies down: a lying body is drawn flat
    // (`torso.lie`), with no back for it to hang on.
    opacity: bowHeld?.back ? opacity * (1 - bowHeld.holder.lie) : opacity,
    locomotion,
    locoT: t - locoStart,
    travel,
    ascent: locomotion === 'climb' && move ? ascentOf(move, facing) : undefined,
    turn,
    view: move && !heldBy ? moveView(move, t) : 0,
    sit: sitAmount(t),
    seat,
    perched: perched && seat > 0,
    falling: !heldBy && !!move?.fall && t >= move.t0 && t < move.t1,
    lie: lieAmount(t),
    ...(propAmount(t) > 0 ? { propped: propAmount(t) } : {}),
    perspective: point.scale,
    ...(point.ground !== undefined && !heldBy ? { ground: point.ground } : {}),
    on: heldBy ? undefined : on,
    heldBy,
    tilt,
    soil,
    nocked: nocked && bowOf(project, shot, id, t) ? nocked : undefined,
    aimed:
      aimedIn(project, shot, id) ||
      shot.actions.some((a) => a.actor === id && a.do === 'aim' && a.t <= t) ||
      undefined,
    behind: behindHolder(character, bowHeld) || undefined,
    heldFar: (bowHeld?.far === 1 && !bowHeld.back) || undefined,
    onBack: bowHeld?.back,
    holding,
    ...(farHeld ? { hands: { near, far: true } } : {}),
    ...(blown ? { blown } : {}),
    look: 0,
    take:
      t - takeAt < TAKE_TIME
        ? { u: (t - takeAt) / TAKE_TIME, emotion: takeEmotion ?? emotion }
        : undefined,
    knock,
    emotion,
    face,
    verbs,
    bubble,
    talking,
    mouth,
    phase: hash01(id),
  };
  const rig = rigOf(character);
  const s = (character.height / rig.height) * state.scale;
  const side = facing === 'left' ? -1 : 1;
  me = state;
  for (const { v, spot } of aims) {
    const at = spot();
    if (!at) continue;
    // From the floor a person stoops for a prop; one standing knee high or more (on a
    // table, a shelf) is reached for.
    const knee = rig.bends.legR?.[1] ?? 0;
    // Bent from the waist, or sat (leaning from the hips), the hand goes down to it there instead.
    const floor = at.stands !== undefined && rig.height + (at.stands - state.y) / s > knee;
    if (floor && v.stoop !== 'waist' && state.sit < 0.5) continue;
    v.to = [(at.x - state.x) / (s * side) + rig.width / 2, (at.y - state.y) / s + rig.height];
    if (v.verb === 'strike')
      v.reach = swungLength(project, shot, id, t, state.perspective, false, v.far) / s;
    else if (v.tool)
      v.reach = swungLength(project, shot, id, t, state.perspective, true, v.far) / s;
    // An empty near hand that can't get there standing as it is leaves it to the far one,
    // if that one can.
    const free = (v.verb === 'hold' || v.verb === 'wipe') && !v.handed && !v.tool && !near;
    if (free && farReaches(rig, v.to, state.sit, state.seat / s)) v.far = true;
  }
  if (!heldBy) {
    const tug = tugOn(project, scene, shot, state, t, depth);
    if (tug) state.tug = tug;
  }
  // The parts caught at a point, and those let go of still swinging back. Worked out for
  // the drawing, not for actors resolved only to find where they are.
  if (caught.size && depth < MAX_DEPTH)
    state.caught = [...caught].map(([part, c]) => ({
      part,
      ...aimSpot(project, scene, shot, c.to, t, depth),
      w: easeOut(clamp01((t - c.at) / CATCH_TIME)),
    }));
  const swinging = freed.filter((f) => t - f.at < SWING_TIME);
  if (swinging.length && depth < MAX_DEPTH) {
    const out: NonNullable<ActorState['freed']> = [];
    for (const f of swinging) {
      const was = resolveActor(project, scene, shot, id, f.at - 1e-4, depth + 1);
      const turns = catchTurns(was, f.at - 1e-4, f.part);
      if (turns) out.push({ part: f.part, age: t - f.at, turns });
    }
    if (out.length) state.freed = out;
  }
  // Looks are worked out for the actors on screen, not for the ones resolved to find them.
  if (depth === 0 && !heldBy) state.look = lookPitch(project, scene, shot, state, t, depth);
  if (character.bowstring) {
    const bow = bowHeld?.pose.bow;
    if (bow?.draw) state.flex = bow.draw;
    state.bowstring = bowstringOf(state, t, bowHeld);
  }
  // An arrow on a bow, in flight or stuck in something: archery puts it there.
  if (!heldBy) {
    const arrow = arrowAt(project, scene, shot, id, t, depth);
    if (arrow && 'fade' in arrow) state.opacity *= arrow.fade;
    else if (arrow) Object.assign(state, arrow, { turn: undefined, travel: undefined, view: 0 });
  }
  return state;
}

/**
 * How hard and which way `who` is pulled at t (`ActorState.tug`): the hardest jerk of a
 * `pull` at it now, toward the middle of whoever pulls; a prop pulled free, until it comes
 * loose.
 */
function tugOn(
  project: Project,
  scene: Scene,
  shot: Shot,
  who: ActorState,
  t: number,
  depth: number
): ActorState['tug'] {
  if (depth >= MAX_DEPTH) return undefined;
  let best: { k: number; by: string } | undefined;
  for (const a of shot.actions) {
    if (a.do !== 'pull' || a.t > t) continue;
    const free = pulledFree(a);
    const by = free
      ? a.actor === who.id
        ? a.attach
        : undefined
      : a.to === who.id
        ? a.actor
        : undefined;
    if (!by || by === who.id || !shot.cast[by] || !project.characters[by]) continue;
    const d = actionDuration(a);
    if (t >= (free ? attachTime(a) : a.t + d)) continue;
    const { k, haul } = pullBeats((t - a.t) / d, d, a.count, free);
    const pull = k * haul * (a.amount ?? AMOUNT.pull!);
    if (pull > (best?.k ?? 0)) best = { k: pull, by };
  }
  if (!best) return undefined;
  const p = resolveActor(project, scene, shot, best.by, t, depth + 1);
  const mid = (o: ActorState) => o.y - 0.5 * o.character.height * o.scale;
  const dx = p.x - who.x;
  const dy = mid(p) - mid(who);
  const len = Math.hypot(dx, dy) || 1;
  return { k: best.k, x: dx / len, y: dy / len };
}

/** Where a `hold` rests on someone: this share of the way from their feet to the top of the head. */
const HOLD_AT = 0.62;
/** How far below the joint a hand on someone's shoulder rests, box units: on the cap of it, clear of the chin. */
const SHOULDER_DROP = 8;

/** The person whose shoulder a `hold` at `to` rests on: someone in the cast with two arms. */
function shoulderOf(project: Project, shot: Shot, to: Position): Character | undefined {
  if (typeof to !== 'string' || !shot.cast[to]) return undefined;
  const c = project.characters[to];
  const rig = c && rigOf(c);
  return rig?.parts.armL && rig.parts.armR && rig.farHold ? c : undefined;
}

/** What an action tells its verb besides when and where (`VerbHow`). */
function howOf(a: Action, character: Character): VerbHow {
  return {
    ...(otherHand(character, a.hand) ? { far: true } : {}),
    ...(a.amount !== undefined ? { amount: a.amount } : {}),
    ...(a.stoop ? { stoop: a.stoop } : {}),
    ...(a.knees ? { knees: a.knees } : {}),
    ...(a.count ? { count: a.count } : {}),
  };
}
/** How far along the body, from the feet to the top of the head, a blow on someone lands. */
const STRIKE_AT = 0.72;
/** Where a blow on an animal lands, in the quadruped box: the middle of its back. */
const BACK: Pt = [124, 86];

/**
 * The last blow landed on `id` that it is still reeling from: when it landed (STRIKE_HIT of
 * the way through the `strike` at it) and the side the striker stood on, which the blow
 * throws it away from.
 */
function blowOn(
  project: Project,
  scene: Scene,
  shot: Shot,
  id: string,
  here: { x: number },
  t: number,
  depth: number
): { at: number; from: Facing } | undefined {
  let last: { a: Action; at: number } | undefined;
  for (const a of shot.actions) {
    if (a.do !== 'strike' || a.to !== id || !a.actor || a.actor === id) continue;
    if (!shot.cast[a.actor] || !project.characters[a.actor]) continue;
    const at = a.t + actionDuration(a) * STRIKE_HIT;
    if (at <= t && t - at < KNOCK_TIME && (!last || at > last.at)) last = { a, at };
  }
  if (!last) return undefined;
  const by = last.a.actor!;
  // Too deep to play the striker through: where the shot puts it.
  const x =
    depth < MAX_DEPTH
      ? resolveActor(project, scene, shot, by, last.at, depth + 1).x
      : resolvePosition(project, scene, shot.cast[by].at).x;
  return { at: last.at, from: x <= here.x ? 'left' : 'right' };
}

/**
 * Where a blow on `o` lands: a person's shoulders, along the body as it is now (standing,
 * sitting, lying); an animal's back; anything else six tenths of the way up.
 */
function struckAt(o: ActorState, t: number): { x: number; y: number } {
  const rig = rigOf(o.character);
  if (rig.name === 'humanoid') {
    const head = actorHeadTop(o, poseFor(o, t));
    return { x: o.x + (head.x - o.x) * STRIKE_AT, y: o.y + (head.y - o.y) * STRIKE_AT };
  }
  if (rig.name === 'quadruped')
    return boxPoint(o.character, o, o.scale, o.facing === 'left' ? -1 : 1, undefined, BACK);
  return { x: o.x, y: o.y - 0.6 * o.character.height * o.scale };
}

/** Where a pull on someone holds, up from the hips on the torso (box units): the waist. */
const WAIST_UP = 16;
/** How far round toward the puller a hand on someone's waist goes, of their height. */
const WAIST_ROUND = 0.03;

/**
 * Where a `pull` at `o` holds: a person by the waist, on the side toward the puller (the
 * next in a chain hauling the one in front from behind); anything else by its grip, as it
 * is posed (a wedge giving in the log as it is jerked).
 */
function pulledAt(o: ActorState, t: number, from?: { x: number }): XY {
  const rig = rigOf(o.character);
  const pose = poseFor(o, t);
  if (rig.name === 'humanoid') {
    const at = partToScene(o, pose, [rig.width / 2, rig.parts.legR.pivot[1] - WAIST_UP]);
    const round = from ? Math.sign(from.x - at.x) * WAIST_ROUND * o.character.height * o.scale : 0;
    return { x: at.x + round, y: at.y };
  }
  return partToScene(o, pose, gripOf(o.character, o.face));
}

/**
 * What a `wipe` wipes, a `hold` rests on, a `strike` lands on or an `eat` takes food from, in
 * the scene: an actor named in `to` (its middle as it is posed; for a hold its shoulder, for a
 * blow see struckAt), an anchor's work point (`use.at`), or the spot.
 */
export function wipeSpot(
  project: Project,
  scene: Scene,
  shot: Shot,
  to: Position,
  t: number,
  depth: number,
  verb: Verb = 'wipe',
  from?: { x: number }
): { x: number; y: number } {
  if (typeof to === 'string' && shot.cast[to] && project.characters[to]) {
    const o = resolveActor(project, scene, shot, to, t, depth + 1);
    if (verb === 'hold' && from && shoulderOf(project, shot, to)) {
      // A person's shoulder, the one nearer the holder, along the body as it is now (sat
      // up, lying, getting up): on the cap of it, where the arm hangs from.
      const pose = poseFor(o, t);
      const rig = rigOf(o.character);
      const tops = (['armL', 'armR'] as const).map((arm) => {
        const [x, y] = rig.parts[arm].pivot;
        return partToScene(o, pose, [x, y + SHOULDER_DROP]);
      });
      return tops.reduce((a, b) => (Math.abs(b.x - from.x) < Math.abs(a.x - from.x) ? b : a));
    }
    if (verb === 'hold') {
      // The shoulder, along the body as it is now: sitting up off the floor, getting to its
      // feet, so a hand that holds someone helps them up.
      const head = actorHeadTop(o, poseFor(o, t));
      return { x: o.x + (head.x - o.x) * HOLD_AT, y: o.y + (head.y - o.y) * HOLD_AT };
    }
    if (verb === 'strike') return struckAt(o, t);
    if (verb === 'pull') return pulledAt(o, t, from);
    // The middle of the body as it is now: a lying person's belly, not the air above it.
    const rig = rigOf(o.character);
    return partToScene(o, poseFor(o, t), [rig.width / 2, rig.height / 2]);
  }
  // A place that says where its work is done (a washing stone's top): there.
  const at = typeof to === 'string' ? scene.anchors[to]?.use?.at : undefined;
  if (at) return { x: at[0], y: at[1] };
  return resolvePosition(project, scene, to);
}

/** Between the eyes, in the scene, ignoring the pose: what others look toward. */
function eyePoint(a: ActorState): { x: number; y: number } {
  const side = a.facing === 'left' ? -1 : 1;
  return boxPoint(a.character, a, a.scale, side, undefined, rigOf(a.character).eye);
}

const ATTENTION_VERBS: ReadonlySet<Verb> = new Set(['walk', 'run', 'move', 'fly', 'jump', 'point']);

/**
 * Who an actor attends to at t: the last speaker, or, while speaking, the one spoken to
 * (`to`, else the last speaker, else the nearest in front); walking, jumping and pointing
 * look ahead. Returns the last two targets and when the latest began, for easing.
 */
function attention(shot: Shot, a: ActorState, t: number) {
  type Target = string | undefined; // undefined: straight ahead
  const events: { at: number; target: Target }[] = [];
  let lastOther: string | undefined;
  for (const act of [...shot.actions].sort((x, y) => x.t - y.t)) {
    if (act.t > t || !act.actor) continue;
    if (act.actor === a.id) {
      if (act.do && ATTENTION_VERBS.has(act.do)) events.push({ at: act.t, target: undefined });
      else if (act.say) {
        const named = typeof act.to === 'string' && shot.cast[act.to] ? act.to : undefined;
        events.push({ at: act.t, target: named ?? lastOther ?? '' });
      }
    } else if (act.say && act.bubble !== 'thought' && shot.cast[act.actor]) {
      // Nobody hears a thought, so nobody turns to the thinker.
      events.push({ at: act.t, target: act.actor });
      lastOther = act.actor;
    }
  }
  const cur = events.at(-1);
  const prev = events.at(-2);
  return { cur: cur?.target, prev: prev?.target, since: cur ? t - cur.at : Infinity };
}

/**
 * The head tilt (degrees, down positive) toward the actor's current target, eased from
 * the previous one. Only targets in front count: the engine never turns a body round to
 * look, so a target behind leaves the head level.
 */
function lookPitch(
  project: Project,
  scene: Scene,
  shot: Shot,
  a: ActorState,
  t: number,
  depth: number
): number {
  // Something without eyes (a kite, a lantern) attends to nobody.
  if (a.locomotion !== 'idle' || !a.visible || !a.character.parts.eyes) return 0;
  const { cur, prev, since } = attention(shot, a, t);
  const others = new Map<string, ActorState>();
  const other = (id: string) => {
    if (!others.has(id)) others.set(id, resolveActor(project, scene, shot, id, t, depth + 1));
    return others.get(id)!;
  };
  const me = eyePoint(a);
  const side = a.facing === 'left' ? -1 : 1;
  const inFront = (o: ActorState) => o.visible && (o.x - a.x) * side > 4;
  const pitchTo = (target: string | undefined): number => {
    if (target === undefined) return 0;
    let o: ActorState | undefined;
    if (target) o = other(target);
    else {
      // Speaking with no one named or heard yet: the nearest actor in front.
      let best = Infinity;
      for (const id of Object.keys(shot.cast)) {
        if (id === a.id) continue;
        const c = other(id);
        if (inFront(c) && Math.abs(c.x - a.x) < best) {
          best = Math.abs(c.x - a.x);
          o = c;
        }
      }
    }
    if (!o || !inFront(o)) return 0;
    // Someone lying down is looked at where their head is now, down on the ground, not
    // where it is standing: kneeling over a dying friend, a person looked over their head.
    const pose = poseFor(o, t);
    const them = (pose.lying ?? 0) > 0.5 ? actorHeadTop(o, pose) : eyePoint(o);
    // The head goes half way; eyes would do the rest, and a full turn reads as a glare.
    const deg = (0.5 * Math.atan2(them.y - me.y, Math.abs(them.x - me.x)) * 180) / Math.PI;
    const limit = LOOK_LIMIT[a.character.rig];
    return Math.max(-limit, Math.min(limit, deg));
  };
  const now = pitchTo(cur);
  if (since >= LOOK_TIME) return now;
  return lerp(pitchTo(prev), now, easeInOut(since / LOOK_TIME));
}

/** How far a head tilts to look (the simple rig tips its whole body, so less). */
export const LOOK_LIMIT: Record<Character['rig'], number> = {
  humanoid: 10,
  quadruped: 8,
  simple: 5,
};

/** Seconds of an actor's path the camera averages when it follows: how far it trails. */
const FOLLOW_LAG = 0.9;
/** Room left ahead of a followed actor, as a share of the frame's width. */
const FOLLOW_LEAD = 0.12;

/**
 * The view `u` (0..1) of the way from one camera to another. Zoom goes geometrically and
 * the centre moves with 1 / zoom: the one move that zooms about a fixed point, so a far
 * zoom-in closes on its spot steadily instead of swinging past. Unzoomed, a plain pan.
 */
export function cameraBetween(from: View, to: View, u: number): View {
  const z0 = Math.max(1e-3, from.zoom);
  const z1 = Math.max(1e-3, to.zoom);
  const zoom = z0 * Math.pow(z1 / z0, u);
  const span = 1 / z0 - 1 / z1;
  const w = Math.abs(span) < 1e-3 ? u : (1 / z0 - 1 / zoom) / span;
  return { zoom, x: lerp(from.x, to.x, w), y: lerp(from.y, to.y, w) };
}

export function resolveCamera(project: Project, scene: Scene, shot: Shot, t: number): View {
  const { width, height } = project.meta;
  type Aim = View & { follow?: string };
  const base = (c: Partial<Camera>, prev: Aim): Aim => ({
    zoom: c.zoom ?? prev.zoom,
    x: c.x ?? prev.x,
    y: c.y ?? prev.y,
    // An explicit point lets go of whoever the camera was following.
    follow:
      c.follow !== undefined
        ? c.follow || undefined
        : c.x !== undefined || c.y !== undefined
          ? undefined
          : prev.follow,
  });
  // Keep the view inside the scene so zooming never shows the black outside the artwork.
  const clampCam = (c: View): View => {
    const zoom = Math.max(1, c.zoom);
    const hw = width / (2 * zoom);
    const hh = height / (2 * zoom);
    return {
      zoom,
      x: Math.min(width - hw, Math.max(hw, c.x)),
      y: Math.min(height - hh, Math.max(hh, c.y)),
    };
  };
  // Following: a recency-weighted mean of where the actor has been, so the camera eases
  // and settles instead of being nailed to it. Pure in t, as every frame must be.
  const followed = (id: string, zoom: number, time: number): View => {
    // A sample a frame: the lead flips when the actor turns, and with fewer the camera
    // would move in steps as each sample flipped.
    const n = Math.max(8, Math.round(FOLLOW_LAG * project.meta.fps));
    let x = 0;
    let y = 0;
    let sum = 0;
    for (let j = 0; j <= n; j++) {
      const a = resolveActor(project, scene, shot, id, Math.max(0, time - (FOLLOW_LAG * j) / n));
      const h = a.character.height * a.scale;
      const w = n + 1 - j;
      const ahead = (a.facing === 'left' ? -1 : 1) * ((FOLLOW_LEAD * width) / zoom);
      // Each place is kept inside the scene before the mean, so the camera eases to a stop
      // at the scene's edge rather than hitting it.
      const at = clampCam({ zoom, x: a.x + ahead, y: a.y - 0.45 * h });
      x += w * at.x;
      y += w * at.y;
      sum += w;
    }
    return { zoom, x: x / sum, y: y / sum };
  };
  const view = (c: Aim, time: number): View =>
    c.follow && shot.cast[c.follow] ? followed(c.follow, c.zoom, time) : c;
  let cam = base(shot.camera, { zoom: 1, x: width / 2, y: height / 2 });
  let tween: { from: View; t0: number; t1: number } | undefined;
  const camAt = (time: number): View => {
    const to = view(cam, time);
    if (!tween) return clampCam(to);
    const u = easeInOut(clamp01((time - tween.t0) / Math.max(1e-6, tween.t1 - tween.t0)));
    return clampCam(cameraBetween(tween.from, to, u));
  };
  for (const a of shot.actions.filter((a) => a.camera).sort((a, b) => a.t - b.t)) {
    if (a.t > t) break;
    const from = camAt(a.t);
    const d = a.duration ?? 1;
    cam = base(a.camera!, { ...cam, ...from });
    tween = d > 0 ? { from, t0: a.t, t1: a.t + d } : undefined;
  }
  return camAt(t);
}

function resolveCaptions(project: Project, shot: Shot, t: number): CaptionState[] {
  const out: CaptionState[] = [];
  for (const a of shot.actions) {
    if (!a.caption) continue;
    const d = lineDuration(project, shot, a);
    if (t < a.t || t >= a.t + d) continue;
    const fadeLen = Math.min(0.3, d / 3);
    const inU = clamp01((t - a.t) / (fadeLen * 1.5));
    const outU = clamp01((a.t + d - t) / fadeLen);
    const opacity = Math.min(1, (t - a.t) / fadeLen, outU);
    const slide = 1 - easeOut(inU) + 0.5 * (1 - outU);
    const style = a.captionStyle ?? 'narration';
    const top = style !== 'title' && narrationOnTop(project, shot, a);
    const line = style === 'verse' ? verseLine(project, shot, a, t) : undefined;
    out.push({
      text: shownText(a.caption),
      style,
      opacity,
      slide,
      ...(top && { top }),
      ...(line !== undefined && { line }),
      ...(style === 'verse' && a.meaning && { meaning: shownText(a.meaning) }),
    });
  }
  return out;
}

/**
 * A verse caption's rows as compose.ts draws them: each verse line, wrapped, then the meaning
 * in smaller letters; `line` is the verse line a row belongs to (-1 for the meaning), `y` its
 * baseline below the block's top.
 */
export function verseRows(
  text: string,
  meaning: string | undefined,
  size: { width: number; height: number }
): { rows: { text: string; line: number; size: number; y: number }[]; height: number } {
  const k = uiScale(size);
  const safe = safeInsets(size);
  const width = Math.min(size.width * 0.9, size.width - 2 * Math.max(safe.left, safe.right));
  const vs = VERSE_SIZE * k;
  const ms = MEANING_SIZE * k;
  const rows: { text: string; line: number; size: number; y: number }[] = [];
  text
    .split('\n')
    .filter((l) => l.trim())
    .forEach((l, i) => {
      for (const r of wrapText(l.trim(), width, vs, true))
        rows.push({ text: r, line: i, size: vs, y: 1.3 * vs * (rows.length + 0.8) });
    });
  let height = rows.length * 1.3 * vs;
  if (meaning?.trim()) {
    const top = height + 0.25 * ms;
    const lines = wrapText(`(${meaning.trim()})`, width, ms, false);
    lines.forEach((r, m) =>
      rows.push({ text: r, line: -1, size: ms, y: top + 1.3 * ms * (m + 0.8) })
    );
    height = top + lines.length * 1.3 * ms;
  }
  return { rows, height };
}

/** Where a verse block starts, its top: along the bottom, or the top (always in a reel). */
export function verseTop(
  size: { width: number; height: number },
  height: number,
  top: boolean
): number {
  const k = uiScale(size);
  const safe = safeInsets(size);
  return top || isPortrait(size) ? safe.top + 24 * k : size.height - safe.bottom - 30 * k - height;
}

/**
 * About where a film's narration strip lies, [left, top, right, bottom] in frame pixels:
 * along the bottom, or along the top (compose.ts draws the strip itself).
 */
function narrationBox(project: Project, a: Action, top: boolean): [number, number, number, number] {
  const { width: W, height: H } = project.meta;
  const k = uiScale(project.meta);
  const text = shownText(a.caption ?? '');
  if (a.captionStyle === 'verse') {
    const { rows, height } = verseRows(text, a.meaning, project.meta);
    const w = Math.max(...rows.map((r) => textWidth(r.text, r.size, r.line >= 0))) + 40 * k;
    const y0 = verseTop(project.meta, height, top);
    return [W / 2 - w / 2, y0, W / 2 + w / 2, y0 + height];
  }
  const fontSize = 28 * k;
  const lines = text.split('\n').flatMap((l) => wrapText(l, W * 0.8, fontSize, true));
  const w = Math.max(...lines.map((l) => textWidth(l, fontSize, true))) + 40 * k;
  const h = lines.length * fontSize * 1.25 + 20 * k;
  const y0 = top ? 18 * k : H - 18 * k - h;
  return [W / 2 - w / 2, y0, W / 2 + w / 2, y0 + h];
}

const lifts = new WeakMap<Shot, number>();

/**
 * How far a film's picture is raised in a shot with a verse, in frame pixels: just enough
 * that everyone stands clear of the verse along the bottom, at each verse's start, middle and
 * end, with the ground carried on below them (compose.ts). The whole shot is raised alike,
 * so nothing moves when the verse comes up. Nothing is raised in a reel (its verse is at the
 * top), nor when it cannot clear them all: a close shot, where someone runs off the bottom
 * of the frame and would be cut off at the band, or one where raising them would take a
 * head off the top. Then the verse goes to the top if it would cover a face (narrationOnTop).
 */
export function shotLift(project: Project, shot: Shot): number {
  if (isPortrait(project.meta)) return 0;
  const known = lifts.get(shot);
  if (known !== undefined) return known;
  const verses = shot.actions.filter((a) => a.caption && a.captionStyle === 'verse');
  const { width: W, height: H } = project.meta;
  const k = uiScale(project.meta);
  const scene = project.scenes[shot.scene];
  let need = 0;
  let room = Infinity;
  for (const a of scene ? verses : []) {
    const [, y0] = narrationBox(project, a, false);
    const d = lineDuration(project, shot, a);
    for (const u of [0.05, 0.5, 0.95]) {
      const t = Math.min(a.t + d * u, Math.max(0, shot.duration - 1e-3));
      const cam = resolveCamera(project, scene, shot, t);
      for (const id of Object.keys(shot.cast)) {
        const actor = resolveActor(project, scene, shot, id, t);
        if (!actor.visible || actor.opacity < 0.3 || actor.heldBy) continue;
        const head = actorHeadTop(actor, poseFor(actor, t));
        const x = (head.x - cam.x) * cam.zoom + W / 2;
        if (x < 0 || x > W) continue;
        const feet = (actor.y - cam.y) * cam.zoom + H / 2;
        if (feet > H) need = Infinity;
        need = Math.max(need, feet - (y0 - 8 * k));
        room = Math.min(room, (head.y - cam.y) * cam.zoom + H / 2 - 12 * k);
      }
    }
  }
  const lift = need > 0 && need <= room ? Math.round(need) : 0;
  lifts.set(shot, lift);
  return lift;
}

const onTop = new WeakMap<Action, boolean>();

/**
 * Whether a landscape film's narration goes along the top: when at the bottom it would
 * cover more faces, at the line's start, middle or end. It holds for the whole line, so the
 * strip never jumps. (A reel's is always at the top.)
 */
export function narrationOnTop(project: Project, shot: Shot, a: Action): boolean {
  if (isPortrait(project.meta) || !a.caption) return false;
  const known = onTop.get(a);
  if (known !== undefined) return known;
  const { width: W, height: H } = project.meta;
  const strips = [narrationBox(project, a, false), narrationBox(project, a, true)];
  // A verse's picture may be raised off it (shotLift): the faces with it.
  const lift = a.captionStyle === 'verse' ? shotLift(project, shot) : 0;
  const scene = project.scenes[shot.scene];
  const covered = [0, 0];
  const d = lineDuration(project, shot, a);
  for (const u of [0.05, 0.5, 0.95]) {
    const t = Math.min(a.t + d * u, Math.max(0, shot.duration - 1e-3));
    const cam = resolveCamera(project, scene, shot, t);
    for (const id of Object.keys(shot.cast)) {
      const actor = resolveActor(project, scene, shot, id, t);
      if (!actor.visible || actor.opacity < 0.3 || actor.heldBy) continue;
      // The face: a square about the eye, a head's width across.
      const rig = rigOf(actor.character);
      const s = (actor.character.height / rig.height) * actor.scale * cam.zoom;
      const head = actorHeadTop(actor, poseFor(actor, t));
      const ex = (head.x - cam.x) * cam.zoom + W / 2;
      const ey = (head.y - cam.y) * cam.zoom + H / 2 + (rig.eye[1] - rig.speaker[1]) * s - lift;
      const r = Math.max(0.1 * rig.height, 45) * s;
      if (ex + r < 0 || ex - r > W) continue;
      strips.forEach(([l, y0, rt, y1], i) => {
        const across = Math.min(rt, ex + r) - Math.max(l, ex - r);
        const down = Math.min(y1, ey + r) - Math.max(y0, ey - r);
        if (across > 0 && down > 0) covered[i] += down / (2 * r);
      });
    }
  }
  // A face more than a fifth under the strip, once, is enough to move it.
  const top = covered[0] > 0.2 && covered[1] < covered[0];
  onTop.set(a, top);
  return top;
}

/**
 * How far back an actor stands, for the order things are drawn in: the floor under it. Up
 * on a raised spot that gives its `ground` (a log, a branch, a dais), that; sat on a seat,
 * the floor under the seat, so someone sat on a log is in front of it; else its feet.
 */
export function floorY(a: Pick<ActorState, 'y' | 'ground' | 'sit' | 'seat' | 'perched'>): number {
  // A `ground` above the feet raises nothing: the spot is on the floor.
  return Math.max(a.ground ?? -Infinity, a.y + (a.sit > 0 && !a.perched ? a.seat : 0));
}

/** The full state of a shot at time `t` (seconds from the start of the shot). */
const SHOT_SCENES = new WeakMap<Shot, { scene: Scene; merged: Scene }>();

/**
 * The scene as a shot draws and hears it: its effects and then the shot's own. The same
 * object every frame (until the scene itself changes), since what is worked out per scene
 * is cached by it.
 */
export function withShotEffects(scene: Scene, shot: Shot): Scene {
  if (!shot.effects?.length) return scene;
  const known = SHOT_SCENES.get(shot);
  if (known?.scene === scene) return known.merged;
  const merged = { ...scene, effects: [...scene.effects, ...shot.effects] };
  SHOT_SCENES.set(shot, { scene, merged });
  return merged;
}

export function resolveFrame(project: Project, shot: Shot, t: number): FrameState {
  const scene = project.scenes[shot.scene];
  if (!scene) throw new Error(`shot '${shot.id}' references unknown scene '${shot.scene}'`);
  const actors = Object.keys(shot.cast).map((id) => {
    if (!project.characters[id])
      throw new Error(`shot '${shot.id}' casts unknown character '${id}'`);
    return resolveActor(project, scene, shot, id, t);
  });
  // Lower on screen = closer to camera = drawn later; a carried prop just after its carrier,
  // and someone standing on another actor just after them (so before what they carry).
  const depthY = (a: ActorState, hops = 0): number => {
    const h = a.heldBy && actors.find((o) => o.id === a.heldBy);
    if (h && hops < MAX_DEPTH) return depthY(h, hops + 1) + (a.behind ? -0.01 : 0.01);
    // An arrow on the string: over the bow, which is over its archer, or behind him in his
    // far hand (and drawn over him too as it comes up, see compose.ts).
    const archer = a.nockedOn && actors.find((o) => o.id === a.nockedOn);
    if (archer && hops < MAX_DEPTH) {
      const behind = actors.some((o) => o.heldBy === archer.id && o.behind && o.bowstring);
      return depthY(archer, hops + 1) + (behind ? -0.005 : 0.02);
    }
    const under = a.on && actors.find((o) => o.id === a.on);
    if (under && hops < MAX_DEPTH) return depthY(under, hops + 1) + 0.005;
    return floorY(a);
  };
  actors.sort((a, b) => depthY(a) - depthY(b));

  let fade = 0;
  if (shot.fadeIn > 0 && t < shot.fadeIn) fade = 1 - t / shot.fadeIn;
  if (shot.fadeOut > 0 && t > shot.duration - shot.fadeOut)
    fade = Math.max(fade, (t - (shot.duration - shot.fadeOut)) / shot.fadeOut);

  return {
    t,
    shot,
    scene: withShotEffects(scene, shot),
    actors,
    camera: resolveCamera(project, scene, shot, t),
    captions: resolveCaptions(project, shot, t),
    lift: shotLift(project, shot),
    fade: clamp01(fade),
  };
}

export function movieDuration(project: Project): number {
  return project.shots.reduce((s, sh) => s + sh.duration, 0);
}

// ---------------------------------------------------------------------------------------
// Archery: a bow drawn in an `aim`, the arrow on its string, loosed with a `shoot`.

/** Scene pixels a second an arrow flies, unless a shoot's `duration` says how long it takes. */
export const ARROW_SPEED = 2400;
/** The least time a flight takes, so even a close shot is seen leaving. */
const ARROW_MIN = 0.12;
/** The share of an arrow, from the head back, that goes into what it hits. */
const ARROW_BURY = 0.14;
/**
 * A shoot off no bow at t 0 that lands sooner than this is an arrow already in when the
 * shot opens (carrying on from the shot it hit in): stuck from the first frame, silent, still.
 */
export const ALREADY_IN = 0.05;
/** Seconds an arrow that has just gone in shivers, and how far either way (degrees). */
const QUIVER = { time: 0.6, deg: 4.5, hz: 14, decay: 0.15 };
/** Seconds an arrow put on the string takes to fade in. */
const NOCK_FADE = 0.15;

/** A shot as the engine works it out: whose arrow, loosed when, from whose aim, at what. */
interface Release {
  arrow: string;
  t: number;
  /** The archer whose aim it was on the string of, if it was. */
  archer?: string;
  aim?: Action;
  to?: Position;
  duration?: number;
}

const RELEASES = new WeakMap<Shot, Release[]>();

/** The last aim in progress at t, by its own (declared) length, that `is` picks. */
function aimDuring(shot: Shot, t: number, is: (a: Action) => boolean): Action | undefined {
  let found: Action | undefined;
  for (const a of shot.actions)
    if (a.do === 'aim' && is(a) && a.t <= t && t <= a.t + actionDuration(a)) found = a;
  return found;
}

/** Whether `aim` comes with the bow already in the far hand: an earlier aim put it there. */
function aimedBefore(project: Project, shot: Shot, aim: Action): boolean {
  return (
    aimedIn(project, shot, aim.actor!) ||
    shot.actions.some((o) => o !== aim && o.actor === aim.actor && o.do === 'aim' && o.t < aim.t)
  );
}

/**
 * Every arrow loosed in the shot: a `shoot` on an archer looses the arrow of the aim it is
 * in; one on an arrow looses it from the bow it is on, or sends it from where it is.
 */
export function releases(shot: Shot): Release[] {
  const known = RELEASES.get(shot);
  if (known) return known;
  const out: Release[] = [];
  for (const s of shot.actions) {
    if (s.do !== 'shoot' || !s.actor) continue;
    const own = aimDuring(shot, s.t, (a) => a.actor === s.actor);
    if (own) {
      if (own.arrow)
        out.push({
          arrow: own.arrow,
          t: s.t,
          archer: s.actor,
          aim: own,
          to: s.to ?? own.to,
          duration: s.duration,
        });
      continue;
    }
    const on = aimDuring(shot, s.t, (a) => a.arrow === s.actor);
    const to = s.to ?? on?.to;
    if (to)
      out.push({ arrow: s.actor, t: s.t, archer: on?.actor, aim: on, to, duration: s.duration });
  }
  out.sort((a, b) => a.t - b.t);
  RELEASES.set(shot, out);
  return out;
}

/** When the arrow on an aim's string was loosed, if it was. */
function looseOf(shot: Shot, aim: Action): number | undefined {
  return releases(shot).find((r) => r.aim === aim)?.t;
}

/** How long an aim lasts: as long as it says, or until a shot has been followed through and the bow lowered. */
function aimSpan(shot: Shot, aim: Action): number {
  const lo = looseOf(shot, aim);
  return lo === undefined ? actionDuration(aim) : lo - aim.t + AIM.follow + AIM.lower;
}

/** Where on a character an arrow hits: its `mark`, else the middle of its box. */
function markPoint(o: ActorState, t: number): XY {
  const rig = rigOf(o.character);
  return partToScene(o, poseFor(o, t), o.character.mark ?? [rig.width / 2, rig.height / 2]);
}

/** What an aim or a shot is at, in the scene: an actor's mark, an anchor or a spot. */
function aimSpot(
  project: Project,
  scene: Scene,
  shot: Shot,
  to: Position,
  t: number,
  depth: number
): XY {
  if (typeof to === 'string' && shot.cast[to] && project.characters[to])
    return markPoint(resolveActor(project, scene, shot, to, t, depth + 1), t);
  return resolvePosition(project, scene, to);
}

/** The bow `archer` holds at t: a carried prop with a `bowstring`. */
export function bowOf(project: Project, shot: Shot, archer: string, t: number): string | undefined {
  return carrying(project, shot, archer, t, (c) => c?.bowstring);
}

/** How far a bow drawn as it is must turn (degrees, clockwise facing right) to stand across a line `deg` above level. */
function bowTurn(bow: Character, deg: number): number {
  const [[ax, ay], [bx, by]] = bow.bowstring!;
  const rad = (deg * Math.PI) / 180;
  // Across the line, the way the string runs: down and forward for a line going up.
  const dir = by >= ay ? 1 : -1;
  const want = Math.atan2(dir * Math.cos(rad), dir * Math.sin(rad));
  const has = Math.atan2(by - ay, bx - ax);
  const w = ((want - has) * 180) / Math.PI;
  return wrap180(w);
}

/** A bow in the scene as it is held: its grip, the string's ends, where it is nocked at rest and where it is pulled to. */
interface BowAt {
  grip: XY;
  a: XY;
  b: XY;
  nock: XY;
  apex: XY;
  /** Scene pixels per unit of the bow's box. */
  k: number;
}

/** Where a point of an upright actor's box is in the scene, placed at (x, y), turned by tilt. */
function boxPoint(
  c: Character,
  at: XY,
  scale: number,
  side: number,
  tilt: ActorState['tilt'],
  [bx, by]: [number, number]
): XY {
  const rig = rigOf(c);
  const k = (c.height / rig.height) * scale;
  return turnBy(tilt, {
    x: at.x + k * side * (bx - rig.width / 2),
    y: at.y + k * (by - rig.height),
  });
}

/** A point of a carried prop turned as its holder's hand turns it (`ActorState.tilt`). */
export function turnBy(tilt: ActorState['tilt'], p: XY): XY {
  if (!tilt) return p;
  const r = (tilt.deg * Math.PI) / 180;
  const dx = p.x - tilt.x;
  const dy = p.y - tilt.y;
  return {
    x: tilt.x + dx * Math.cos(r) - dy * Math.sin(r),
    y: tilt.y + dx * Math.sin(r) + dy * Math.cos(r),
  };
}

/** A bow held by `held.holder`, posed: its string, pulled to the near hand by the draw. */
function bowAt(bow: Character, scale: number, held: Held): BowAt {
  const { holder, pose } = held;
  const side = sideOf({ facing: held.facing, turn: held.turn, character: bow });
  const flex = bowFlex(bow, pose.bow?.draw ?? 0).map;
  const at = (p: [number, number]) => boxPoint(bow, held.point, scale, side, held.tilt, flex(p));
  const rig = rigOf(bow);
  const g = gripOf(bow);
  const [e1, e2] = bow.bowstring!;
  const u = Math.abs(e2[1] - e1[1]) > 1e-6 ? (g[1] - e1[1]) / (e2[1] - e1[1]) : 0.5;
  const n0: [number, number] = bow.nock ?? [
    e1[0] + (e2[0] - e1[0]) * u,
    e1[1] + (e2[1] - e1[1]) * u,
  ];
  const nock = at(n0);
  const grip = at(g);
  let apex = nock;
  const draw = pose.bow?.draw ?? 0;
  if (draw > 0 && rigOf(holder.character).name === 'humanoid') {
    const hand = holdPoint(holder, pose);
    apex = { x: lerp(nock.x, hand.x, draw), y: lerp(nock.y, hand.y, draw) };
  }
  // Let go, the string snaps straight and shivers about where it rests.
  const tw = pose.bow?.twang;
  if (tw !== undefined && tw < 0.25) {
    const len = Math.hypot(grip.x - nock.x, grip.y - nock.y) || 1;
    const amp = 0.5 * len * Math.exp(-tw / 0.05) * Math.sin(2 * Math.PI * 22 * tw);
    apex = {
      x: nock.x + ((grip.x - nock.x) / len) * amp,
      y: nock.y + ((grip.y - nock.y) / len) * amp,
    };
  }
  return { grip, a: at(e1), b: at(e2), nock, apex, k: (bow.height / rig.height) * scale };
}

/** An arrow's nock (`grip`) and head (`tip`), in its box. */
function arrowEnds(arrow: Character): [Pt, Pt] {
  const g = gripOf(arrow);
  return [g, arrow.tip ?? [rigOf(arrow).width, g[1]]];
}

/** Where an arrow goes so its nock (`grip`) is at `g` and it points along `dir`. */
function placeArrow(
  arrow: Character,
  scale: number,
  g: XY,
  dir: XY
): { x: number; y: number; facing: Facing; tilt: ActorState['tilt'] } {
  const rig = rigOf(arrow);
  const [[gx, gy], [tx, ty]] = arrowEnds(arrow);
  const facing: Facing = dir.x < 0 ? 'left' : 'right';
  const side = facing === 'left' ? -1 : 1;
  const k = (arrow.height / rig.height) * scale;
  const has = Math.atan2(k * (ty - gy), side * k * (tx - gx));
  const want = Math.atan2(dir.y, dir.x);
  const deg = wrap180(((want - has) * 180) / Math.PI);
  return {
    x: g.x - k * side * (gx - rig.width / 2),
    y: g.y - k * (gy - rig.height),
    facing,
    tilt: { deg, x: g.x, y: g.y },
  };
}

/** How long an arrow is in the scene, nock to head, at this scale. */
function arrowLength(arrow: Character, scale: number): number {
  const [[gx, gy], [tx, ty]] = arrowEnds(arrow);
  return Math.hypot(tx - gx, ty - gy) * (arrow.height / rigOf(arrow).height) * scale;
}

const unit = (v: XY): XY => {
  const l = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / l, y: v.y / l };
};

/** An arrow on the string of `archer`'s bow at t: its nock at the string, pointing past the grip. */
function onTheString(
  project: Project,
  scene: Scene,
  shot: Shot,
  archer: string,
  t: number,
  depth: number
): { g: XY; dir: XY; perspective: number } | undefined {
  const bowId = bowOf(project, shot, archer, t);
  if (!bowId) return undefined;
  const bow = project.characters[bowId];
  const holder = resolveActor(project, scene, shot, archer, t, depth + 1);
  const held = heldFrom(holder, poseFor(holder, t), bow, shot.cast[bowId].scale);
  const b = bowAt(bow, shot.cast[bowId].scale * holder.perspective, held);
  return {
    g: b.apex,
    dir: unit({ x: b.grip.x - b.apex.x, y: b.grip.y - b.apex.y }),
    perspective: holder.perspective,
  };
}

/** One arrow's flight: from where it was loosed to where it went in, and what it hit. */
interface Flight {
  release: Release;
  /** Its nock where it was loosed and where it ends up, and the way it flies. */
  from: XY;
  end: XY;
  dir: XY;
  /** Where its head goes in: the mark or spot it was shot at, as it was when it got there. */
  hit: XY;
  /** When it went in, shot seconds. */
  at: number;
  scale: number;
  /** The actor it went into, if it hit one. */
  target?: string;
  /** In before the shot opens (`ALREADY_IN`): never seen flying or going in. */
  already: boolean;
}

/** How an arrow loosed in `release` flies. */
export function flightOf(
  project: Project,
  scene: Scene,
  shot: Shot,
  release: Release,
  depth: number
): Flight | undefined {
  const arrow = project.characters[release.arrow];
  const cast = shot.cast[release.arrow];
  if (!arrow || !cast || !release.to) return undefined;
  const before = Math.max(0, release.t - 1e-4);
  let from: XY;
  let scale: number;
  const nocked = release.archer
    ? onTheString(project, scene, shot, release.archer, before, depth)
    : undefined;
  if (nocked) {
    from = nocked.g;
    scale = cast.scale * nocked.perspective;
  } else {
    // Sent from where it lies.
    const st = resolveActor(project, scene, shot, release.arrow, before, depth + 1);
    from = gripAt(arrow, st, st.scale, st.facing);
    scale = st.scale;
  }
  const to = release.to;
  const first = aimSpot(project, scene, shot, to, release.t, depth);
  const time =
    release.duration ??
    Math.max(ARROW_MIN, Math.hypot(first.x - from.x, first.y - from.y) / ARROW_SPEED);
  const at = release.t + time;
  // A target on the move is hit where it has got to.
  const hit = aimSpot(project, scene, shot, to, at, depth);
  const dir = unit({ x: hit.x - from.x, y: hit.y - from.y });
  const len = arrowLength(arrow, scale);
  const inside = ARROW_BURY * len;
  const end = { x: hit.x + dir.x * (inside - len), y: hit.y + dir.y * (inside - len) };
  const target = typeof to === 'string' && shot.cast[to] && project.characters[to] ? to : undefined;
  const already = release.t === 0 && !nocked && time < ALREADY_IN;
  return { release, from, end, dir, hit, at, scale, target, already };
}

/**
 * When the arrow of `aim` comes onto the string: once its archer has turned to the mark
 * (half way round, a side-on drawing mirrors, and the bow with it) and has a hand on the
 * string, after taking the bow into the bow hand on a first aim.
 */
function nockTime(project: Project, scene: Scene, shot: Shot, aim: Action, depth: number): number {
  const handOver = !aimedBefore(project, shot, aim);
  const archer = resolveActor(project, scene, shot, aim.actor!, aim.t + 1e-3, depth + 1);
  const time = archer.character.rig === 'quadruped' ? QUAD_TURN_TIME : TURN_TIME;
  const turning = archer.turn ? (1 - archer.turn.u) * time : 0;
  return aim.t + Math.max(turning, nockDelay(handOver));
}

/** What archery makes of an arrow: where it is, or only how far it has faded where it was. */
type ArrowAt = Partial<ActorState> | { fade: number };

/**
 * Where an arrow is at t, when archery has it: on a string, in flight, or stuck in what it
 * hit. Nothing once an attach, set or move has taken it. Only what was done before
 * `before` counts.
 */
function arrowAt(
  project: Project,
  scene: Scene,
  shot: Shot,
  id: string,
  t: number,
  depth: number,
  before = Infinity
): ArrowAt | undefined {
  if (depth >= MAX_DEPTH) return undefined;
  const arrow = project.characters[id];
  const cast = shot.cast[id];
  let since = -Infinity;
  for (const a of shot.actions)
    if (
      a.actor === id &&
      a.t < before &&
      (a.attach !== undefined || a.set?.at || (a.do && isMoveVerb(a.do))) &&
      attachTime(a) <= t
    )
      since = Math.max(since, attachTime(a));
  const nock = shot.actions
    .filter((a) => a.do === 'aim' && a.arrow === id && a.actor && a.t <= t && a.t < before)
    .sort((a, b) => a.t - b.t)
    .at(-1);
  const shotOff = releases(shot)
    .filter((r) => r.arrow === id && r.t <= t && r.t < before)
    .at(-1);
  if (shotOff && shotOff.t >= (nock?.t ?? -Infinity) && shotOff.t >= since) {
    const f = flightOf(project, scene, shot, shotOff, depth);
    if (!f) return undefined;
    const len = arrowLength(arrow, f.scale);
    if (t < f.at && !f.already) {
      // In flight, head first, a streak behind it.
      const e = (t - f.release.t) / (f.at - f.release.t);
      const g = { x: lerp(f.from.x, f.end.x, e), y: lerp(f.from.y, f.end.y, e) };
      const back = Math.min(1.4 * len, Math.hypot(g.x - f.from.x, g.y - f.from.y));
      return {
        ...placeArrow(arrow, f.scale, g, f.dir),
        scale: f.scale,
        perspective: f.scale / cast.scale,
        visible: true,
        opacity: 1,
        locomotion: 'move',
        loosed: true,
        streak:
          back > 1
            ? {
                x1: g.x,
                y1: g.y,
                x2: g.x - f.dir.x * back,
                y2: g.y - f.dir.y * back,
                w: Math.max(1.5, 0.05 * len),
              }
            : undefined,
      };
    }
    // Stuck in it: in a spot of the scene, or in an actor, going where it goes.
    let hit = f.hit;
    let g = f.end;
    let scale = f.scale;
    let visible = true;
    if (f.target) {
      const then = resolveActor(project, scene, shot, f.target, f.at, depth + 1);
      const now = resolveActor(project, scene, shot, f.target, t, depth + 1);
      const p0 = poseFor(then, f.at);
      const p1 = poseFor(now, t);
      hit = partToScene(now, p1, sceneToPart(then, p0, f.hit));
      g = partToScene(now, p1, sceneToPart(then, p0, f.end));
      const was = Math.hypot(f.hit.x - f.end.x, f.hit.y - f.end.y) || 1;
      scale = (f.scale * Math.hypot(hit.x - g.x, hit.y - g.y)) / was;
      visible = now.visible;
    }
    let dir = unit({ x: hit.x - g.x, y: hit.y - g.y });
    // The shiver as it goes in, about where it went in.
    const age = t - f.at;
    if (age < QUIVER.time && !f.already) {
      const q =
        (QUIVER.deg *
          Math.exp(-age / QUIVER.decay) *
          Math.sin(2 * Math.PI * QUIVER.hz * age) *
          Math.PI) /
        180;
      const rot = (v: XY): XY => ({
        x: v.x * Math.cos(q) - v.y * Math.sin(q),
        y: v.x * Math.sin(q) + v.y * Math.cos(q),
      });
      const r = rot({ x: g.x - hit.x, y: g.y - hit.y });
      g = { x: hit.x + r.x, y: hit.y + r.y };
      dir = rot(dir);
    }
    const [[gx, gy], [tx, ty]] = arrowEnds(arrow);
    return {
      ...placeArrow(arrow, scale, g, dir),
      scale,
      perspective: scale / cast.scale,
      visible,
      opacity: 1,
      locomotion: 'idle',
      bury: ARROW_BURY * Math.hypot(tx - gx, ty - gy),
      on: f.target,
    };
  }
  if (!nock || nock.t < since) return undefined;
  const archer = nock.actor!;
  const nocked = nockTime(project, scene, shot, nock, depth);
  if (t < nocked) {
    // Not on the string yet: fades from where it was, and shows here once the archer has
    // turned and has a hand on the string, so it neither jumps across nor turns with him.
    const fade = 1 - clamp01((t - nock.t) / NOCK_FADE);
    const was = arrowAt(project, scene, shot, id, t, depth + 1, nock.t);
    if (!was) return { fade };
    if ('fade' in was) return { fade: was.fade * fade };
    return { ...was, opacity: (was.opacity ?? 1) * fade };
  }
  // On the string: while the aim lasts, and after it on a lowered bow, while the archer
  // still holds one.
  const on = onTheString(project, scene, shot, archer, t, depth);
  if (!on) return undefined;
  const scale = cast.scale * on.perspective;
  return {
    ...placeArrow(arrow, scale, on.g, on.dir),
    scale,
    perspective: on.perspective,
    visible: true,
    opacity: clamp01((t - nocked) / NOCK_FADE),
    locomotion: 'idle',
    nockedOn: archer,
  };
}

/** A bow's string, as the bow is drawn now: held (and pulled) or lying where it is. */
function bowstringOf(state: ActorState, t: number, held?: Held): ActorState['bowstring'] {
  const bow = state.character;
  const rig = rigOf(bow);
  const k = (bow.height / rig.height) * state.scale;
  if (held) {
    const b = bowAt(bow, state.scale, held);
    return { a: b.a, apex: b.apex, b: b.b, width: Math.max(0.8, 1.5 * k) };
  }
  const pose = poseFor(state, t);
  // Lying where it is, it moves as its main part does.
  const at = (p: [number, number]) => turnBy(state.tilt, partToScene(state, pose, p));
  const [e1, e2] = bow.bowstring!;
  const a = at(e1);
  const b = at(e2);
  return { a, apex: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, b, width: Math.max(0.8, 1.5 * k) };
}
