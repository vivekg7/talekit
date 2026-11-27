import { clamp01, easeInOut, easeOut, hash01, lerp, TAU } from './easing.js';
import {
  footTo,
  parentTurn,
  plantFeet,
  raiseFoot,
  stride,
  toRoot,
  type Pt,
  type Travel,
} from './gait.js';
import { HUMANOID, QUADRUPED, REST_BEND, SEAT_DEPTH, type Rig } from './rigs.js';
import type { Emotion, Verb } from './types.js';

/** Everything the composer needs to draw one actor at one instant. */
export interface Pose {
  /** Degrees per part, applied around the rig pivot. */
  rot: Record<string, number>;
  /**
   * Degrees per limb at its knee or elbow (`Rig.bends`); positive folds the lower half
   * back, so a knee bends positive and an elbow, which folds the forearm forward, negative.
   */
  bend: Record<string, number>;
  /**
   * Degrees per link of a chain part (`Rig.links`), root first, on top of each link's share
   * of the part's turn: the follow-through running down a tail.
   */
  curl?: Record<string, number[]>;
  /**
   * Lying down, 0..1 (`lie`): what is done lying (eating off the floor) reaches less far, and
   * a torso drawn in `lie` becomes the whole person (`posed` with `whole`).
   */
  lying?: number;
  /**
   * Lying with the head and shoulders raised, 0..1 (`lie` with `propped`): on someone's lap,
   * a pillow, a rock. A torso drawn in `lie.propped` is drawn instead of `lie` from halfway.
   */
  propped?: number;
  /** Pixel offsets per part in canonical units. */
  off: Record<string, [number, number]>;
  /** Whole-body offset and scale (about the feet). */
  dx: number;
  dy: number;
  sx: number;
  sy: number;
  /** Whole-body rotation about the box centre (spin). */
  spin: number;
  /** Chosen variant per multi-variant part. */
  face: Record<string, string>;
  /**
   * How far the face and body are turned toward the way the actor faces (`Rig.turn`): 1 is
   * the three-quarter view a character stands in, 0 looks straight out of the screen, 2 is
   * side-on.
   */
  yaw: number;
  /** Seen from behind: the face is hidden and parts with a `back` variant use it. */
  back: boolean;
  /**
   * The drawing a head drawn at several angles shows (`faceView`): front-on or side-on,
   * else (undefined) the three-quarter one it stands in.
   */
  view?: View;
  /**
   * Coming out of the screen, face to the viewer, 0..1: what hangs behind the head (a
   * plait) is drawn behind the body too, where it would otherwise lie across the chest.
   * Part way, it is behind the body and fading out in front of it.
   */
  toward?: number;
  /**
   * How much the limbs (`Rig.turn`) swing into and out of the screen rather than across it,
   * 0..1: their sideways swing about the shoulder or hip shrinks by this share.
   */
  depth: number;
  /**
   * Limbs that swing across the screen however the body is turned (`depth` leaves them be):
   * a climber's arms, seen from behind, going up either side of the head to the rungs.
   */
  flat?: string[];
  /**
   * Legs pointing into or out of the screen, foreshortened half by half: the share of its
   * drawn length the thigh and the shin each show, [thigh, shin]. The shin goes with the
   * knee wherever the shortened thigh leaves it.
   */
  fore?: Record<string, [number, number]>;
  /**
   * The ground shadow when the body is not standing over its feet (lying down): its centre
   * moved by `dx` canonical units and its width times `scale`.
   */
  shadow?: { dx: number; scale: number };
  /**
   * Parts drawn with their whole outline though the rig fuses them (`Rig.fuse`): a lying
   * animal's near hind leg, folded against its side, never leaves the body, so a line only
   * where it does would leave none and the leg would vanish into the flank.
   */
  loose?: string[];
  /**
   * How far what the near hand carries is swung from upright, in degrees, its top toward
   * the way the actor faces (a stick brought down in a `strike`); 0 or unset, it is held
   * as drawn.
   */
  wield?: number;
  /**
   * The swing, the bite and the hit (`wield`, `bite`, `hit`) are for what the other hand
   * (`Rig.farHold`) carries: a strike, hold or wipe done with the hand an action names.
   */
  workFar?: boolean;
  /**
   * How far what the near hand carries is brought down onto the floor in front, 0..1 (a
   * `dig`): at 1 its working end (`Character.tip`) touches the floor, whatever the arm and
   * the tool's length; the swing (`wield`) is solved for it where the prop is placed.
   */
  bite?: number;
  /**
   * A `strike` at a target, or a `hold` or `wipe` there with a tool: the spot it lands on,
   * in the actor's box as it faces, and how far the blow has come down onto it (the tool
   * has gone to it), 0..1. What the near hand carries is swung so its working end points
   * there; the swing is solved where the prop is placed.
   */
  hit?: { at: Pt; k: number };
  /**
   * Drawing a bow (`aim`), for the bow and arrow the hands hold: `deg` the line of the aim,
   * degrees above level toward the facing; `turn` how far the bow is turned from as drawn to
   * stand across that line, 0..1; `draw` how far the string is pulled back to the near hand,
   * 0..1; `twang` seconds since the string was loosed, while it still shivers; `raise` how
   * far the bow is up from the archer's side, 0..1; `hand` how far it has been handed from
   * the near hand, which carries it, to the far one, which holds it to shoot, 0..1.
   */
  bow?: { deg: number; turn: number; draw: number; twang?: number; raise: number; hand: number };
  /**
   * Playing an instrument (`play`): the arm whose hand is on its strings, drawn over the
   * instrument, which is drawn over the rest of the player.
   */
  pluck?: string;
  /**
   * Playing: how far (`k`, 0..1) the instrument has passed to the hand that holds it to be
   * played, the other hand with `far` (`Rig.farHold`); it goes back to the hand it was
   * carried in after.
   */
  played?: { k: number; far: boolean };
  /**
   * A person settling into a posture a part may be drawn in (`POSTURES`), `w` how far in
   * (0..1). `depth` is how far above the seat the hips are when sat, `seat` the height of the
   * seat over its floor, and `drop` how far down the posture puts the body (`dy`) once in.
   */
  posture?: { name: Posture; w: number; depth: number; seat: number; drop: number };
  /**
   * Parts drawn in their posture variant (`posture`) instead of bent, by `f` (0..1): from
   * halfway the drawn one is shown in the bent one's place.
   */
  posed?: {
    parts: string[];
    variant: Posture;
    f: number;
    /** The drawing is the whole person (`lie`): every other part fades out. */
    whole?: boolean;
    /** Where the drawing is moved to, box units, on top of the body's own offset. */
    at?: [number, number];
  };
  /**
   * How far each arm's shoulder has been moved (in `off`) to where the lap drawn sitting
   * has it (`Rig.lap.shoulders`), box units.
   */
  shoulders?: Record<string, Pt>;
}

/**
 * Variants a person's parts may be drawn in for a posture: `sit` sat on a seat, the feet on
 * the floor; `floor` sat on the ground; `kneel` down on one knee (`kneel`), `knees` on both
 * (`kneel` with `knees: 2`). A long skirt or sari folds too much for a bent leg to show,
 * cloth skinned to a raised thigh juts out along it as a stiff sheet, and the shins of
 * knees on the floor lie back out from under it; drawn, it drapes and pools. `lie` (and `lie.closed`, the eyes shut) is the
 * torso's only: the whole person lying on their back, which a body turned onto its back
 * flattens into a paper cut-out; `lie.propped` (and `lie.propped.closed`) the same with the
 * head and shoulders raised (`lie` with `propped`).
 */
export const POSTURES = [
  'sit',
  'floor',
  'kneel',
  'knees',
  'lie',
  'lie.closed',
  'lie.propped',
  'lie.propped.closed',
] as const;
export type Posture = (typeof POSTURES)[number];
export const isPosture = (k: string): boolean => (POSTURES as readonly string[]).includes(k);
/** How far into a posture the body has settled before parts drawn in it start to show. */
export const POSTURE_FROM = 0.6;
/** How far parts drawn in a posture have taken over, the body `w` of the way into it (0..1). */
export const postureShown = (w: number): number =>
  easeInOut(clamp01((w - POSTURE_FROM) / (1 - POSTURE_FROM)));
/** Down on a knee or both: a posture, but not sat, so a reach is not made from a seat. */
const kneeling = (pose: Pose) => pose.posture?.name === 'kneel' || pose.posture?.name === 'knees';

/**
 * The angles a head can be drawn at besides the three-quarter view a character stands in:
 * `head.front` and `head.side`, with the face drawn for each (`eyes['open.front']`).
 */
export const VIEWS = ['front', 'side'] as const;
export type View = (typeof VIEWS)[number];
const isView = (k: string): boolean =>
  (VIEWS as readonly string[]).includes(k) || VIEWS.some((v) => k.endsWith(`.${v}`));

/** Whether the head is drawn at other angles, so the face is never slid across it. */
export function drawsViews(parts: Record<string, string | Record<string, string>>): boolean {
  const head = parts.head;
  return typeof head === 'object' && VIEWS.some((v) => head[v] !== undefined);
}

/**
 * The angle a head drawn at several angles shows at this turn (`Pose.yaw`): front-on
 * through the middle of a turn and coming toward the viewer, side-on turning away, the
 * three-quarter drawing otherwise. A drawn head turns by changing drawings, as a hand-drawn
 * turnaround does, since a face slid across a fixed drawing comes off its middle line.
 */
export function faceView(
  parts: Record<string, string | Record<string, string>>,
  yaw: number
): View | undefined {
  const head = parts.head;
  if (typeof head !== 'object') return undefined;
  if (yaw < 0.5 && head.front !== undefined) return 'front';
  if (yaw > 1.5 && head.side !== undefined) return 'side';
  return undefined;
}

/**
 * Every part drawn at this angle switches to that drawing: the head to `front`, the eyes
 * and mouth to the same variant at it (`happy.front`), or, not drawn so, to the first one
 * that is (a profile drawn only open, shut and talking).
 */
export function inView(
  parts: Record<string, string | Record<string, string>>,
  face: Record<string, string>,
  view: View
): void {
  for (const [name, part] of Object.entries(parts)) {
    if (typeof part === 'string') continue;
    if (part[view] !== undefined) {
      face[name] = view;
      continue;
    }
    const at = Object.keys(part).filter((k) => k.endsWith(`.${view}`));
    if (!at.length) continue;
    const want = `${face[name]}.${view}`;
    face[name] = part[want] !== undefined ? want : at[0];
  }
}

export type Locomotion = 'idle' | 'walk' | 'run' | 'move' | 'fly' | 'climb';

export function emptyPose(): Pose {
  return {
    rot: {},
    bend: {},
    off: {},
    dx: 0,
    dy: 0,
    sx: 1,
    sy: 1,
    spin: 0,
    face: {},
    yaw: 1,
    back: false,
    depth: 0,
  };
}

/**
 * A person's arms by role: the holding one (`Rig.hold`, the front shoulder's) does what one
 * hand does unless an action names the other (`Rig.farHold`), and `nearOf` is the one
 * drawn in front (`Rig.near`): the same arm, except on a body drawn three-quarters.
 */
export const holdArmOf = (rig: Rig): string => rig.hold.part;
export const otherArmOf = (rig: Rig): string => rig.farHold?.part ?? 'armL';
/** The holding arm, or with `far` the other one. */
const armOf = (rig: Rig, far: boolean): string => (far ? otherArmOf(rig) : holdArmOf(rig));
const nearOf = (rig: Rig): string => rig.near ?? holdArmOf(rig);

/** Add to a part's offset: a verb layered on a held one (a shiver while sat) keeps it. */
function nudge(pose: Pose, part: string, x: number, y: number): void {
  const [ox, oy] = pose.off[part] ?? [0, 0];
  pose.off[part] = [ox + x, oy + y];
}

/** Pixels per second in scene space for locomotion verbs. */
export const SPEED: Record<string, number> = {
  walk: 220,
  run: 420,
  move: 300,
  fly: 260,
  jump: 300,
  // A ladder or a trunk, hand over hand: about 0.4 m a second for a grown-up.
  climb: 70,
};

/**
 * A climb's cycle: both hands and both feet have moved up one rung each, over this share
 * of the climber's height (a rung is about a sixth of a person: 30 cm).
 */
const CLIMB_CYCLE = 0.4;

/** Default seconds for timed verbs. */
export const VERB_DURATION: Partial<Record<Verb, number>> = {
  jump: 0.8,
  wave: 1.5,
  nod: 0.8,
  shake: 0.8,
  point: 1.5,
  tremble: 1.2,
  bounce: 1.0,
  spin: 0.8,
  appear: 0.4,
  disappear: 0.4,
  pickup: 1.2,
  putdown: 1.2,
  give: 1.4,
  wipe: 2.4,
  kick: 0.9,
  eat: 1.6,
  strike: 0.7,
  swim: 3,
  dig: 2.5,
  hold: 2,
  aim: 3,
  bow: 1.6,
  duck: 0.9,
  kneel: 2.5,
  laugh: 1.5,
  pull: 3,
  play: 4,
};

/**
 * What else a verb is told (`Action`): which hand does it, how big it is, how the body gets
 * down to something low, how many knees, and whether a hold rests on someone's shoulder.
 */
export interface VerbHow {
  far?: boolean;
  amount?: number;
  stoop?: 'knees' | 'waist';
  knees?: 1 | 2;
  shoulder?: boolean;
  /** A pull's jerks (`Action.count`). */
  count?: number;
  /** A pull that frees what it hauls on: it comes loose on the last jerk (`pullFree`). */
  free?: boolean;
  /**
   * A `play`: where the instrument's strings are from the hand that carries it, in the
   * player's box as it faces (`Character.strings`, scaled to the player).
   */
  strings?: Pt;
}

/** How big a bow, a duck, a laugh and a pull are left to themselves (`Action.amount`). */
export const AMOUNT: Partial<Record<Verb, number>> = { bow: 0.5, duck: 0.6, laugh: 0.6, pull: 0.6 };

/** A pull's jerks when it does not say (`Action.count`). */
export const PULL_COUNT = 3;
/**
 * A pull, seconds: getting a grip and setting the feet, letting go and straightening, and
 * the stagger back once what it hauls on comes free. `peak` is the share of each jerk at
 * which the haul is hardest: a sharp yank, then a slower give as the thing holds.
 */
const PULL = { in: 0.45, out: 0.4, stagger: 0.7, peak: 0.3 };

function pullShares(span: number, count: number, free: boolean) {
  const a = Math.min(0.3, PULL.in / span);
  const b = Math.min(free ? 0.45 : 0.3, (free ? PULL.stagger : PULL.out) / span);
  const beat = (1 - a - b) / count;
  return { a, b, beat, free: a + beat * (count - 1 + PULL.peak) };
}

/** The share of a pull, `span` seconds of `count` jerks, at which what it frees comes loose: the top of the last jerk. */
export function pullFree(span: number, count = PULL_COUNT): number {
  return pullShares(span, count, true).free;
}

/**
 * A pull `u` of the way through: `k` how far into the hauling stance (0..1), `haul` how hard
 * this jerk is pulling now (0..1), and once a freed thing has come loose, `stagger` how far
 * through the stagger back (0..1).
 */
export function pullBeats(
  u: number,
  span: number,
  count = PULL_COUNT,
  free = false
): { k: number; haul: number; stagger: number } {
  const s = pullShares(span, count, free);
  if (free && u >= s.free) {
    const st = clamp01((u - s.free) / (1 - s.free));
    return { k: 1 - easeInOut(st), haul: 0, stagger: st };
  }
  const k = u < s.a ? easeInOut(u / s.a) : u > 1 - s.b ? 1 - easeInOut((u - (1 - s.b)) / s.b) : 1;
  const into = (u - s.a) / s.beat;
  let haul = 0;
  if (into >= 0 && into < count) {
    const p = into - Math.floor(into);
    haul =
      p < PULL.peak ? easeOut(p / PULL.peak) : 1 - easeInOut((p - PULL.peak) / (1 - PULL.peak));
  }
  return { k, haul, stagger: 0 };
}

/**
 * A stoop to the floor (`pickup`, `putdown`): down over the first part, a beat at the
 * bottom, back up. `grab` is the share of the action at which the hand is down: where a
 * pickup takes hold of the prop and a putdown lets go of it.
 */
export const STOOP = { down: 0.42, grab: 0.5, up: 0.58 };

/** How far down a stoop is at progress u: 0 standing, 1 with the hand at the floor. */
function stoopDepth(u: number): number {
  if (u < STOOP.down) return easeInOut(u / STOOP.down);
  if (u < STOOP.up) return 1;
  return 1 - easeInOut((u - STOOP.up) / (1 - STOOP.up));
}

/** Resting face for an emotion, in order of preference per part. */
export const EMOTION_FACE: Record<Emotion, Record<string, string[]>> = {
  neutral: { mouth: ['closed', 'smile'], eyes: ['open'] },
  happy: { mouth: ['smile', 'closed'], eyes: ['happy', 'open'] },
  sad: { mouth: ['sad', 'closed'], eyes: ['sad', 'open'] },
  surprised: { mouth: ['open', 'closed'], eyes: ['wide', 'open'] },
  angry: { mouth: ['angry', 'sad', 'closed'], eyes: ['angry', 'open'] },
  scared: { mouth: ['scared', 'open', 'closed'], eyes: ['wide', 'open'] },
};

/** The tallest body that breathes in full; see `breathe`. */
const BREATH_HEIGHT = 400;

/**
 * Breathing: a slow stretch about the feet, so they stay on the line. Art taller than a
 * body (`height`) breathes less by the square of how much taller: a 1.5% stretch of a
 * 2000-unit prop heaves the whole picture by 30 px.
 */
function breathe(p: Pose, t: number, phase: number, depth: number, height: number): void {
  const fade = height > BREATH_HEIGHT ? (BREATH_HEIGHT / height) ** 2 : 1;
  p.sy *= 1 + depth * fade * Math.sin((TAU * (t + phase * 3.6)) / 3.6);
}

/**
 * Quadruped cycles. Walk and run plant their feet (see gait.ts); this adds what rides on
 * top: the head rising as the body dips, the tail and ears swinging, the gallop's
 * reach and tuck of the head.
 */
function quadrupedBase(
  rig: Rig,
  p: Pose,
  loco: Locomotion,
  t: number,
  phase: number,
  height: number,
  travel?: Travel
): void {
  switch (loco) {
    case 'idle':
      breathe(p, t, phase, 0.012, height);
      p.rot.tail = 7 * Math.sin((TAU * (t + phase * 2.6)) / 2.6);
      p.rot.head = 2 * Math.sin((TAU * (t + phase * 5)) / 5);
      break;
    case 'walk':
    case 'climb': {
      // Up a trunk an animal walks, tipped up the slope (see `climbTilt`).
      const { phi } = stride(rig, p, 'walk', t, travel);
      p.rot.head = 2.5 * Math.cos(2 * phi);
      p.rot.tail = 9 * Math.sin(phi);
      p.rot.earL = p.rot.earR = 3 * Math.cos(2 * phi);
      break;
    }
    case 'run': {
      const { phi } = stride(rig, p, 'run', t, travel);
      const g = Math.sin(phi);
      p.rot.head = -5 * g;
      p.rot.tail = -18 + 8 * g;
      p.rot.earL = p.rot.earR = -14 + 4 * g;
      break;
    }
    case 'move':
      break;
    case 'fly':
      p.dy = 6 * Math.sin(TAU * t * 1.2);
      p.rot.body = 3 * Math.sin(TAU * t * 0.8);
      p.rot.legFL = p.rot.legFR = -32;
      p.rot.legBL = p.rot.legBR = 32;
      p.rot.tail = -20;
      p.rot.earL = p.rot.earR = -16;
      break;
  }
}

/**
 * An arm's elbow bend hanging at rest: none for an arm drawn relaxed (`Rig.relaxed`), which
 * hangs as drawn. What bends it further (a walk, a run, sitting) adds to this.
 */
export const restBend = (rig: Rig, arm: string): number =>
  rig.relaxed?.includes(arm) ? 0 : REST_BEND;

/**
 * Base locomotion cycle, `t` seconds in. `travel` drives the leg cycle so feet do not slide;
 * without it (sheets, tests) a gait cycles at its own cadence. `height` only damps breathing.
 */
export function basePose(
  rig: Rig,
  loco: Locomotion,
  t: number,
  phase: number,
  travel?: Travel,
  height = 0
): Pose {
  const p = emptyPose();
  if (rig.name === 'quadruped') {
    quadrupedBase(rig, p, loco, t, phase, height, travel);
    return p;
  }
  const humanoid = rig.name === 'humanoid';
  switch (loco) {
    case 'idle': {
      breathe(p, t, phase, humanoid ? 0.008 : 0.015, height);
      if (humanoid) {
        const sway = 2 * Math.sin((TAU * (t + phase * 4)) / 4);
        p.rot.armL = sway;
        p.rot.armR = -sway;
        // A hanging arm is never quite straight.
        p.bend.armL = restBend(rig, 'armL');
        p.bend.armR = restBend(rig, 'armR');
        p.rot.head = 1.5 * Math.sin((TAU * (t + phase * 5)) / 5);
      }
      break;
    }
    case 'walk':
    case 'run': {
      const run = loco === 'run';
      if (humanoid) {
        const { phi, env, swing } = stride(rig, p, loco, t, travel);
        // On the move a person turns further toward the way they go than standing.
        p.yaw = 1 + (run ? 0.5 : 0.35) * env;
        // Each arm swings against the leg on its side, from the shoulder, and bends at the
        // elbow as it comes forward; a runner holds the elbows bent and pumps them, from
        // the first stride to the last. The leg on an arm's side is the one whose hip is
        // drawn on that side, not the one of the same name: a body drawn three-quarters
        // has armL and legR on the left, and paired by name each arm swung with its leg.
        // A walking arm swings about 0.6 of its leg's angle and keeps the idle elbow at the
        // back, folding only half as far again as it comes forward: at 0.8 of the leg, with
        // the forearm folding 0.9 of the swing, the arms flailed out wide at each step, the
        // front hand a forearm's length ahead of where a walker's (Gemini's) hangs.
        // A runner's arms answer the leg's plain swing, not its kick: at their widest as the
        // foot lands, the arm behind thrown well back and the one in front held up, folded
        // tight with the fist at the chest. Following the thigh, which drives up in front
        // late, the arm on its side flung back past 65° mid-flight.
        // A walking arm is never straight, even one that hangs straight standing (`relaxed`):
        // into the stride its elbow takes the bend a straight stroke rests at. Walking from a
        // straight rest, the forearm swung through less of a fold than Gemini's walkers'.
        const [left, right] = sideways(rig, 'legL', 'legR');
        const [leftArm, rightArm] = sideways(rig, 'armL', 'armR');
        for (const [arm, leg] of [
          [leftArm, left],
          [rightArm, right],
        ]) {
          const a = run ? 10 * env - 30 * swing[leg] : -0.6 * p.rot[leg]!;
          p.rot[arm] = a;
          const rest = restBend(rig, arm);
          const held = rest + (REST_BEND - rest) * env;
          p.bend[arm] = run ? rest + (-110 + 0.6 * a) * env : held - 0.5 * Math.max(0, -a);
        }
        p.rot.torso = (run ? 9 : 3) + (run ? 2 : 1) * Math.cos(2 * phi);
        p.rot.head = -(run ? 6 : 2) - (run ? 2 : 1) * Math.cos(2 * phi);
      } else {
        // No legs: a hop per stride, paced by the distance covered when there is one.
        const hop = 0.9 * rig.height;
        const u = travel ? travel.dist / hop : t / (run ? 0.21 : 0.31);
        const s = Math.sin(Math.PI * u);
        p.dy = -(run ? 10 : 6) * Math.abs(s);
        p.rot.body = (run ? 6 : 4) * Math.sin(TAU * u * 0.5);
      }
      break;
    }
    case 'move':
      break;
    case 'climb': {
      if (humanoid) climbCycle(rig, p, t, travel);
      else {
        // No hands: hops up it, as it walks.
        const hop = 0.9 * rig.height;
        const u = travel ? travel.dist / hop : t / 0.31;
        p.dy = -6 * Math.abs(Math.sin(Math.PI * u));
      }
      break;
    }
    case 'fly': {
      p.dy = 6 * Math.sin(TAU * t * 1.2);
      p.rot[humanoid ? 'torso' : 'body'] = 5 * Math.sin(TAU * t * 0.8);
      if (humanoid) {
        p.rot.armL = -140;
        p.rot.armR = -140;
      }
      break;
    }
  }
  return p;
}

/**
 * Hand over hand up or down a ladder or trunk, seen from behind, opposite hand and foot
 * reaching together; paced by the distance climbed, so it never runs on the spot.
 */
function climbCycle(rig: Rig, p: Pose, t: number, travel?: Travel): void {
  const u = travel ? travel.dist / (CLIMB_CYCLE * rig.height) : t / 1.1;
  // Into it over the first rung, out of it over the last.
  const env = travel
    ? Math.min(1, travel.dist / 12, Math.max(0, travel.total - travel.dist) / 12)
    : 1;
  const k = Math.max(env, 0.65);
  const phi = TAU * u;
  // Seen from behind, the arms swing out to either side across the screen: the near one
  // (armR) turning one way and the far one the other, the elbow folding in toward the head.
  p.flat = ['armL', 'armR'];
  for (const [arm, leg, at, side] of [
    ['armR', 'legL', 0, -1],
    ['armL', 'legR', Math.PI, 1],
  ] as const) {
    // 1 reaching up for the next rung (and the other foot lifting), -1 gripping at the
    // shoulder with the elbow bent out.
    const s = Math.sin(phi + at);
    const reach = (1 + s) / 2;
    p.rot[arm] = side * k * (100 + 48 * reach);
    p.bend[arm] = side * k * (62 - 52 * reach);
    const lift = Math.max(0, s);
    // The thigh swings into the screen, foreshortened; the knee bend is not, so a small one
    // leaves the shin hanging straight down under the lifted knee.
    p.rot[leg] = -62 * lift * env;
    p.bend[leg] = (8 + 22 * lift) * env;
  }
  // The body rises a little on each push off the lower foot, and the head is up.
  p.dy += -3 * Math.abs(Math.sin(phi)) * env;
  p.rot.head = -6 * k;
}

/**
 * How far an animal or a simple character is tipped up a climb, in degrees (nose up is
 * positive): the slope of the climb, but never past the steepest it can cling on at.
 */
export function climbTilt(ascent: number): number {
  return Math.max(-70, Math.min(70, ascent));
}

/** 0 to 1, passing 1 by a few percent and settling back: a limb thrown to a pose. */
const backOut = (x: number, s = 1.2): number => {
  const y = clamp01(x) - 1;
  return 1 + y * y * ((s + 1) * y + s);
};

/** A held pose: in with overshoot over the first `a` of the action, eased out over the last `b`. */
function settle(u: number, a = 0.2, b = 0.2): number {
  if (u < a) return backOut(u / a);
  if (u > 1 - b) return 1 - easeInOut((u - (1 - b)) / b);
  return 1;
}

/**
 * The three beats of a jump as fractions of its duration: crouch, flight, landing. The
 * timeline moves the actor across the ground only during the flight.
 */
export const JUMP = { launch: 0.2, land: 0.82, height: 90 };
/** How far through a jump the far arm trails the near one. */
const JUMP_LAG = 0.06;
/** A pointing arm's elbow: this share of its bend at rest (`restBend`), all but straight. */
const POINT_BEND = 0.75;

/** Where in the jump: crouch depth (0..1) before take-off and after landing, and the arc. */
function jumpBeats(u: number): { crouch: number; air: number; arc: number; squash: number } {
  const { launch, land } = JUMP;
  if (u < launch)
    return { crouch: Math.sin((u / launch) * Math.PI * 0.85), air: 0, arc: 0, squash: 0 };
  if (u < land) {
    const v = (u - launch) / (land - launch);
    return { crouch: 0, air: Math.sin(v * Math.PI), arc: 4 * v * (1 - v), squash: 0 };
  }
  // The give starts on contact: down fast, back up slowly.
  const w = (u - land) / (1 - land);
  const k = w < 0.3 ? Math.sin((w / 0.3) * Math.PI * 0.5) : 1 - easeInOut((w - 0.3) / 0.7);
  return { crouch: 0.8 * k, air: 0, arc: 0, squash: k };
}

const QUAD_LEGS = ['legFL', 'legFR', 'legBL', 'legBR'];
const DEG = 180 / Math.PI;
/** How far behind the hips a person's back is (the torso spans x 60..140): what lies on the floor. */
const BACK_DEPTH = 40;
/** How far short of the floor a lying animal's folded feet stop (see `lie`). */
const LIE_TUCK = 10;
/**
 * Lying propped up (`propped`), degrees the back is raised off the floor about the hips, as
 * a lap raises it, and the head tipped on toward the chest; enough that a face drawn turned
 * up to the sky is seen across the room.
 */
const PROPPED = { back: 28, head: 8 };

/**
 * A person lying (`lie`, `l` of the way down) with the head and shoulders raised, `p` of
 * the way up: on someone's lap, a pillow, a rock. Only a person: an animal lies as it does.
 */
export function propUp(rig: Rig, pose: Pose, p: number, l = 1): void {
  if (rig.name !== 'humanoid' || p <= 0) return;
  const k = easeInOut(p) * easeInOut(l);
  pose.rot.torso = (pose.rot.torso ?? 0) + PROPPED.back * k;
  pose.rot.head = (pose.rot.head ?? 0) + PROPPED.head * k;
  pose.propped = k;
}

/** How far a lying animal's head sinks into its shoulders. */
const LIE_HEAD = 10;
/** How steeply a lying animal's forearm comes down to the paw, at most, degrees. */
const LIE_PAW = 40;

/**
 * A front leg stretched out in front of a lying animal, its shoulder `h` above the floor:
 * the upper leg reaches forward and down, no lower than will let the forearm come down at
 * `LIE_PAW` (less steeply, when the shoulder is lower than that), and the forearm reaches
 * on to the paw on the floor. Returns the turn and the elbow's bend, as foldLeg.
 */
function reachOut(rig: Rig, leg: string, h: number): [number, number] {
  const upper = rig.bends[leg][1] - rig.parts[leg].pivot[1];
  const forearm = rig.height - rig.bends[leg][1];
  const elbow = Math.max(0, Math.min(h, forearm * Math.sin(LIE_PAW / DEG)));
  const turn = -Math.acos(Math.min(1, (h - elbow) / upper)) * DEG;
  return [turn, -90 + Math.asin(elbow / forearm) * DEG - turn];
}

/**
 * A hooved front leg folded under a lying animal, its shoulder `h` above the floor: the
 * upper leg forward to a knee on the floor in front of the chest, the cannon folded back
 * under it, the hoof tucked beneath the chest. Returns the turn and the bend, as foldLeg.
 */
function tuckUnder(rig: Rig, leg: string, h: number): [number, number] {
  const upper = rig.bends[leg][1] - rig.parts[leg].pivot[1];
  const turn = -90 + Math.asin(Math.min(1, Math.max(0, h / upper))) * DEG;
  return [turn, 80 - turn];
}

/**
 * How far above the seat a person's hips are, with the floor `seat` below it: on the seat
 * of their trousers, unless a kurta or a coat drawn longer (`Rig.hem`) would reach through
 * the floor. Then on that, as cloth bunched on the ground; over a seat it just hangs. Sat
 * in a lap drawn meeting the seat lower (`Rig.lap.seat`), as low as it is drawn there.
 */
const seatDepth = (rig: Rig, seat: number): number => {
  const drawn = rig.lap?.seat;
  if (drawn !== undefined && lapShows(rig, seat, drawn)) return drawn;
  return Math.max(SEAT_DEPTH, (rig.hem ?? 0) - rig.parts.legR.pivot[1] - seat);
};

/**
 * Whether a person sat `depth` above a seat `seat` high is drawn in their `sit` lap
 * (`Rig.lap`): on a seat about as high as it is drawn on, as `takePosture` decides.
 */
const lapShows = (rig: Rig, seat: number, depth: number): boolean => {
  if (!rig.lap || seat <= 0) return false;
  const fits = rig.lap.bottom - rig.parts.legR.pivot[1] - depth;
  return seat >= 0.9 * fits && seat <= 1.5 * fits;
};

/** How far along a thigh, hip to knee, a hand rests on a lap. */
const LAP_REST = 0.7;
/**
 * A hand resting on a lap or a knee out of its reach: the upper arm hangs from the shoulder,
 * at most this far (radians) forward of straight down, and the elbow bends toward it. Swung
 * in straight from the shoulder, an arm too short for the lap reads as reaching, not resting.
 */
const REST_HANG = 5 / DEG;
/** How far out of reach (a share of the arm) a resting hand's upper arm is all the way down. */
const REST_GIVE = 0.05;

/**
 * Both hands down onto a lap drawn sitting (`Rig.lap`), by `k`: each on the thigh under its
 * shoulder, most of the way to the knee, the knees as far in front of the hips as the
 * drawing reaches. The rig's own thighs, level and full length, reach further than a
 * three-quarter lap drawn coming toward the viewer, and the hands would hang off it. Sat
 * `depth` above the seat, deeper than on the seat of the trousers, the lap is drawn that
 * much lower than the hips, and so are the hands.
 */
function restOnLap(rig: Rig, pose: Pose, k: number, depth: number): void {
  const { reach } = rig.lap!;
  for (const far of [false, true]) {
    const grip = (far && rig.farHold) || rig.hold;
    const sx = rig.parts[grip.part].pivot[0] + (pose.shoulders?.[grip.part]?.[0] ?? 0);
    const leg = ['legL', 'legR'].reduce((a, b) =>
      Math.abs(rig.parts[a].pivot[0] - sx) <= Math.abs(rig.parts[b].pivot[0] - sx) ? a : b
    );
    // The lap is drawn hanging from the hips unturned, as the posture shows it.
    const as = { ...pose, rot: { ...pose.rot, [leg]: 0 }, bend: { ...pose.bend, [leg]: 0 } };
    const [hx, hy] = rig.parts[leg].pivot;
    const [x, y] = toRoot(rig, as, leg, [
      hx + LAP_REST * reach,
      hy + Math.max(0, depth - SEAT_DEPTH),
    ]);
    reachTo(rig, pose, [x + pose.dx, y + pose.dy], k, 'none', far, REST_HANG);
  }
}

/**
 * The arms' shoulders `f` of the way to where the lap drawn sitting has them
 * (`Rig.lap.shoulders`), as far as `shoulders` says they have come so far (`Pose.shoulders`),
 * none for the arms in `drawn` (shown as drawn in the posture, where their drawing puts them).
 */
export function moveShoulders(rig: Rig, pose: Pose, f: number, drawn: string[] = []): void {
  for (const [arm, [dx, dy]] of Object.entries(rig.lap?.shoulders ?? {})) {
    const w = drawn.includes(arm) ? 0 : f;
    const [ax, ay] = pose.shoulders?.[arm] ?? [0, 0];
    if (!w && !ax && !ay) continue;
    nudge(pose, arm, dx * w - ax, dy * w - ay);
    pose.shoulders = { ...pose.shoulders, [arm]: [dx * w, dy * w] };
  }
}

/**
 * Astride a mount: the thighs forward and down over its flanks, the shins hanging a little
 * back, the hands forward on its neck; leaning into its stride up to `lean` degrees.
 */
const ASTRIDE = { thigh: -44, knee: 56, arm: -30, elbow: -32, lean: 16 };

/**
 * A person sat astride, `u` of the way down (0 standing on the saddle, 1 sat on it), the hips
 * coming down onto the anchor; `lean` (0..1) leans it forward from the hips. `legsOnly` puts
 * back only the legs and the drop, over a verb that set them (the hop up).
 */
export function sitAstride(rig: Rig, pose: Pose, u: number, lean: number, legsOnly = false): void {
  if (rig.name !== 'humanoid') return;
  const k = easeInOut(u);
  for (const leg of ['legL', 'legR']) {
    pose.rot[leg] = lerp(pose.rot[leg] ?? 0, ASTRIDE.thigh, k);
    pose.bend[leg] = lerp(pose.bend[leg] ?? 0, ASTRIDE.knee, k);
  }
  if (legsOnly) return;
  pose.dy += (rig.height - rig.parts.legR.pivot[1] - SEAT_DEPTH) * k;
  for (const arm of ['armL', 'armR']) {
    pose.rot[arm] = lerp(pose.rot[arm] ?? 0, ASTRIDE.arm, k);
    pose.bend[arm] = lerp(pose.bend[arm] ?? 0, ASTRIDE.elbow, k);
  }
  pose.rot.torso = 0;
  if (lean > 0) fromSeat(rig, pose, ASTRIDE.lean * lean * k);
}

/**
 * A leg folding to sit, its foot on a floor `h` below the hip: the thigh up to `raise`
 * degrees above level (never below `lowest`), the shin reaching the floor or hanging
 * straight. Returns the thigh's turn and the knee's bend, in degrees.
 */
function foldLeg(
  rig: Rig,
  leg: string,
  h: number,
  raise: number,
  lowest: number
): [number, number] {
  const thigh = rig.bends[leg][1] - rig.parts[leg].pivot[1];
  const shin = rig.height - rig.bends[leg][1];
  // A knee raised too high would leave the foot in the air: lower it until the shin reaches.
  const fits = Math.asin(Math.max(-1, Math.min(1, (shin - h) / thigh))) * DEG;
  const e = Math.max(lowest, Math.min(raise, fits)) / DEG;
  const drop = h + thigh * Math.sin(e);
  const reach = Math.acos(Math.min(1, Math.max(0, drop) / shin));
  const turn = -90 - e * DEG;
  return [turn, -reach * DEG - turn];
}

/**
 * A sprawling reptile letting its belly down onto the floor, `k` of the way (0 standing):
 * the body comes straight down, level, and the feet stay where they stand, so the knees
 * and elbows rise out at its sides.
 */
function sprawlDown(rig: Rig, pose: Pose, k: number): void {
  nudge(pose, 'body', 0, (rig.height - (rig.belly ?? rig.height)) * k);
  plantFeet(rig, pose, QUAD_LEGS);
}

/**
 * A four-legged animal turning round (the mirror flips halfway, `sideOf`): head leading,
 * body dipping, tail wide and lagging; standing, the feet step round in diagonal pairs.
 * `busy` (walking, sitting) leaves the legs alone.
 */
export function quadrupedTurn(rig: Rig, pose: Pose, u: number, busy: boolean): void {
  const add = (part: string, deg: number) => (pose.rot[part] = (pose.rot[part] ?? 0) + deg);
  const lead = Math.sin(Math.PI * clamp01(u / 0.6));
  add('head', -16 * lead);
  nudge(pose, 'head', -3 * lead, -2 * lead);
  // A sprawling reptile's tail sweeps round along the ground, not up off it.
  if (!rig.sprawl) add('tail', 28 * Math.sin(Math.PI * u));
  add('earL', -10 * lead);
  add('earR', -10 * lead);
  pose.dy += 4 * Math.sin(Math.PI * u);
  if (busy) return;
  const step = (a: number, b: number) =>
    u > a && u < b ? 9 * Math.sin((Math.PI * (u - a)) / (b - a)) : 0;
  for (const [leg, lift] of [
    ['legFR', step(0.08, 0.5)],
    ['legBL', step(0.08, 0.5)],
    ['legFL', step(0.5, 0.92)],
    ['legBR', step(0.5, 0.92)],
  ] as const)
    if (lift > 0.01) raiseFoot(rig, pose, leg, lift);
}

/**
 * The beats of a kick: `draw` (0..1) pulls the leg back with the knee bent, then `out`
 * snaps it out straight past where it ends, holds and brings it home.
 */
function kickBeats(u: number): { draw: number; out: number } {
  if (u < 0.3) return { draw: easeInOut(u / 0.3), out: 0 };
  if (u < 0.45)
    return { draw: 1 - easeInOut((u - 0.3) / 0.15), out: backOut((u - 0.3) / 0.15, 1.4) };
  if (u < 0.7) return { draw: 0, out: 1 };
  return { draw: 0, out: 1 - easeInOut((u - 0.7) / 0.3) };
}

/** A `strike`: the share of it at which the blow lands (where to put the thud). */
export const STRIKE_HIT = 0.55;

/**
 * The beats of a `strike`: `up` winds the arm up and back over the head, `down` chops it
 * forward through the blow, fast, which lands at STRIKE_HIT; a beat there, then back.
 */
function strikeBeats(u: number): { up: number; down: number } {
  if (u < 0.4) return { up: easeInOut(u / 0.4), down: 0 };
  if (u < STRIKE_HIT) {
    const s = Math.pow((u - 0.4) / (STRIKE_HIT - 0.4), 1.6);
    return { up: 1 - s, down: s };
  }
  if (u < 0.75) return { up: 0, down: 1 };
  return { up: 0, down: 1 - easeInOut((u - 0.75) / 0.25) };
}

/** Seconds a stroke of a `dig` takes, about: a `dig` is as many whole strokes as fit. */
const DIG_STROKE = 1.25;
/** A `dig` stroke: the share of it at which the blade bites the soil. */
const DIG_HIT = 0.5;

/** How long a `dig`'s clods fly and settle after each blow, seconds. */
export const SOIL_TIME = 0.75;

/** How many strokes a `dig` of `span` seconds makes. */
function digStrokes(span: number): number {
  return Math.max(1, Math.round(span / DIG_STROKE));
}

/** When each stroke of a `dig` of `span` seconds bites, in seconds from its start. */
export function digHits(span: number): number[] {
  const n = digStrokes(span);
  return Array.from({ length: n }, (_, i) => ((i + DIG_HIT) * span) / n);
}

/**
 * The beats of a `dig`: `k` into the digging stance; per stroke `up` the tool over the
 * shoulder, `bite` the blade in the soil (blow to end of pull), `pull` drawn back toward
 * the feet. The blow is fast; the pull and the lift are heavy.
 */
function digBeats(u: number, span: number): { k: number; up: number; bite: number; pull: number } {
  const n = digStrokes(span);
  const p = (u * n) % 1;
  const first = u * n < 1;
  const ramp = Math.min(0.4, 0.4 / n);
  const k = settle(u, ramp, ramp);
  const LIFT = 0.38;
  if (p < LIFT) {
    // Up out of the soil (where the last stroke left it) and over the shoulder.
    const up = easeInOut(p / LIFT);
    if (first) return { k, up, bite: 0, pull: 0 };
    return { k, up, bite: 1 - easeInOut(Math.min(1, p / 0.14)), pull: 1 - up };
  }
  if (p < DIG_HIT) {
    // The blow: fast, the blade arriving at the soil as the arm comes down.
    const s = (p - LIFT) / (DIG_HIT - LIFT);
    return { k, up: 1 - Math.pow(s, 1.7), bite: Math.pow(s, 3), pull: 0 };
  }
  // In the soil: drawn back toward the feet, then a beat before the next lift.
  return { k, up: 0, bite: 1, pull: easeInOut(Math.min(1, (p - DIG_HIT) / 0.35)) };
}

/**
 * The timing of an `aim`, seconds: the bow comes up and the string is drawn over `draw`; a
 * shot is followed through for `follow` before the bow comes down, which takes `lower`.
 */
export const AIM = { draw: 0.6, follow: 0.45, lower: 0.5 };

/** How an arrow at rest on a lowered bow points: this many degrees below level. */
export const NOCKED_DOWN = -25;

/**
 * Where the drawing hand comes to on the face, in the head's frame as drawn (a person facing
 * right): the near jaw, under the cheekbone, behind the mouth the turn slides forward.
 */
export const ANCHOR: Pt = [94, 141];
/** The far hand, at the end of the far arm hanging straight: the bow hand (`Rig.farHold`). */
const farHand = (rig: Rig): Pt => (rig.farHold ?? HUMANOID.farHold!).point;
/**
 * How far the near shoulder comes back and up as the string is drawn (box units): the
 * shoulder blade pulled in behind the draw, so the folded arm's elbow goes back past the
 * head instead of dropping under the chin.
 */
const DRAW_SHOULDER: Pt = [-34, -10];
/**
 * How far the far shoulder comes forward and up behind the bow (box units): side-on, it
 * lies behind the near one, and pushing the bow out it puts the bow hand clear of the face.
 */
const BOW_SHOULDER: Pt = [14, -4];
/**
 * The hand-over of a carried bow as an aim begins, seconds in: the near hand, carrying it,
 * brings it out in front to meet the far hand coming up, where that is at `meet`; it
 * passes to the far hand from `pass`, over `passing`, both hands on it; the near hand
 * leaves it from `leave` and is on the string `toString` later.
 */
const HAND_OVER = { meet: 0.26, pass: 0.21, passing: 0.08, leave: 0.28, toString: 0.14 };
/**
 * Seconds into an aim the drawing hand is on the string, so the arrow can be nocked: once
 * the hand-over is done, if there is one; at once on a bow already in the bow hand.
 */
export const nockDelay = (handOver: boolean): number =>
  handOver ? HAND_OVER.leave + HAND_OVER.toString / 2 : 0;
/** Box units from the bow hand back to the string at rest, about: where the draw starts. */
const BRACE = 30;
/** How far the drawing hand flicks back past the anchor as it lets go (box units). */
const FLICK = 16;

/**
 * The beats of an `aim` at `e` seconds into one of `span` seconds, loosed `loose` seconds in
 * (if it is): `raise` the bow arm up to the line and the drawing arm up to the string,
 * `pull` the string back from rest to the cheek, `flick` the hand thrown back as it lets
 * go, `down` the bow coming down at the end.
 */
function aimBeats(
  e: number,
  span: number,
  loose?: number
): { raise: number; pull: number; flick: number; down: number } {
  const down = easeInOut(clamp01((e - (span - AIM.lower)) / AIM.lower));
  let raise = easeInOut(clamp01(e / (0.75 * AIM.draw)));
  let pull = easeInOut(clamp01((e - 0.3 * AIM.draw) / (0.7 * AIM.draw)));
  let flick = 0;
  if (loose !== undefined && e >= loose) {
    pull = 0;
    flick = easeOut(clamp01((e - loose) / 0.1));
  } else pull *= 1 - easeInOut(clamp01((e - (span - AIM.lower)) / (0.5 * AIM.lower)));
  raise *= 1 - down;
  return { raise, pull, flick, down };
}

/**
 * Put the hand at the end of `arm` on `target` (box units, before the body offset), the
 * elbow above the shoulder-hand line if `up`; out of reach, as near as straight goes. Mixed
 * in by `k` the short way round, or (`forward`) up in front; the elbow by `fold` if given.
 */
function armTo(
  rig: Rig,
  pose: Pose,
  arm: string,
  hand: Pt,
  target: Pt,
  up: boolean,
  k: number,
  forward = false,
  fold = k
) {
  const part = rig.parts[arm];
  const elbow = rig.bends[arm];
  if (!part || !elbow || k <= 0) return;
  const upper = Math.hypot(elbow[0] - part.pivot[0], elbow[1] - part.pivot[1]);
  const fore = Math.hypot(hand[0] - elbow[0], hand[1] - elbow[1]);
  const [sx, sy] = toRoot(rig, pose, arm, part.pivot);
  const gx = target[0] - sx;
  const gy = target[1] - sy;
  const d = Math.min(
    Math.max(Math.hypot(gx, gy), Math.abs(upper - fore) + 1),
    0.999 * (upper + fore)
  );
  const side = up ? -1 : 1;
  const spread = Math.acos(clampCos((upper ** 2 + d ** 2 - fore ** 2) / (2 * upper * d)));
  const folded =
    Math.PI - Math.acos(clampCos((upper ** 2 + fore ** 2 - d ** 2) / (2 * upper * fore)));
  const ua = Math.atan2(gy, gx) + side * spread;
  const fa = ua - side * folded;
  const swing = (ua - Math.atan2(elbow[1] - part.pivot[1], elbow[0] - part.pivot[0])) * DEG;
  const forearm = (fa - Math.atan2(hand[1] - elbow[1], hand[0] - elbow[0])) * DEG;
  const rot = wrap180(swing - parentTurn(rig, pose, arm));
  const bend = wrap180(forearm - swing);
  // Mixed from the arm as it is, the short way round; or `forward`, swung up in front of
  // the body rather than back behind it, however far round that is.
  const from = pose.rot[arm] ?? 0;
  let turn = wrap180(rot - from);
  if (forward && turn > 90) turn -= 360;
  pose.rot[arm] = from + turn * k;
  pose.bend[arm] = lerp(pose.bend[arm] ?? 0, bend, fold);
}

const clampCos = (c: number) => Math.max(-1, Math.min(1, c));
/** An angle in degrees brought into -180..180. */
export const wrap180 = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

/**
 * Drawing a bow at `to` (box units with the body offset), a right-handed archer seen from
 * his right: far arm (`Rig.farHold`) straight out with the bow on the line, near elbow up
 * behind the head, its hand on the string at the near jaw. `e` seconds into an aim of
 * `span`, loosed at `loose`. With `handOver` the near hand still carries the bow and passes
 * it to the far one as it comes up.
 */
function aimPose(
  rig: Rig,
  pose: Pose,
  to: Pt,
  e: number,
  span: number,
  loose?: number,
  handOver = false
): void {
  const { raise, pull, flick, down } = aimBeats(e, span, loose);
  const k = raise;
  if (rig.name !== 'humanoid') {
    // No arms: lean toward it a little.
    pose.rot.body = (pose.rot.body ?? 0) - 8 * k;
    return;
  }
  // The line of the aim, worked out again as the head tips up along it.
  let deg = 0;
  const arm = rig.parts.armL;
  const reach =
    Math.hypot(rig.bends.armL[0] - arm.pivot[0], rig.bends.armL[1] - arm.pivot[1]) +
    Math.hypot(farHand(rig)[0] - rig.bends.armL[0], farHand(rig)[1] - rig.bends.armL[1]);
  const torso0 = pose.rot.torso ?? 0;
  const head0 = pose.rot.head ?? 0;
  const yaw0 = pose.yaw;
  let anchor: Pt = [0, 0];
  for (let i = 0; i < 4; i++) {
    const lift = Math.max(-25, Math.min(65, deg));
    // Up, the body leans back from the hips and the head tips back further; down, it is
    // more the body that bends over, so the face stays clear of the string.
    pose.rot.torso = lerp(torso0, -(lift > 0 ? 0.3 : 0.45) * lift, k);
    pose.rot.head = lerp(head0, -(lift > 0 ? 0.62 : 0.3) * lift, k);
    pose.yaw = lerp(yaw0, 1.45, k);
    anchor = toRoot(rig, pose, 'head', ANCHOR);
    const gx = to[0] - pose.dx - anchor[0];
    const gy = to[1] - pose.dy - anchor[1];
    deg = Math.max(-30, Math.min(70, (-Math.atan2(gy, Math.max(1, gx)) * 180) / Math.PI));
  }
  const rad = (deg * Math.PI) / 180;
  const u: Pt = [Math.cos(rad), -Math.sin(rad)];
  // Feet set apart and planted, the near foot forward.
  pose.rot.legR = lerp(pose.rot.legR ?? 0, -6, k);
  pose.rot.legL = lerp(pose.rot.legL ?? 0, 6, k);
  pose.bend.legR = lerp(pose.bend.legR ?? 0, 0, k);
  pose.bend.legL = lerp(pose.bend.legL ?? 0, 0, k);
  plantFeet(rig, pose, ['legL', 'legR']);
  // The bow hand: on the line from the anchor, an arm's length (just short of straight)
  // from the far shoulder.
  nudge(pose, 'armL', BOW_SHOULDER[0] * k, BOW_SHOULDER[1] * k);
  const [sx, sy] = toRoot(rig, pose, 'armL', arm.pivot);
  const ax = anchor[0] - sx;
  const ay = anchor[1] - sy;
  const b = u[0] * ax + u[1] * ay;
  const c = ax * ax + ay * ay - (0.985 * reach) ** 2;
  const s = -b + Math.sqrt(Math.max(0, b * b - c));
  const bowHand: Pt = [anchor[0] + s * u[0], anchor[1] + s * u[1]];
  const farFrom = { rot: pose.rot.armL, bend: pose.bend.armL };
  armTo(rig, pose, 'armL', farHand(rig), bowHand, false, k);
  // The drawing hand: on the string by the bow, pulled back to the anchor; let go, thrown
  // back a little past it and open. The near shoulder comes back for the draw.
  nudge(pose, 'armR', DRAW_SHOULDER[0] * k, DRAW_SHOULDER[1] * k);
  const rest: Pt = [bowHand[0] - BRACE * u[0], bowHand[1] - BRACE * u[1]];
  let hand: Pt = [lerp(rest[0], anchor[0], pull), lerp(rest[1], anchor[1], pull)];
  if (flick > 0)
    hand = [anchor[0] - FLICK * flick * u[0], anchor[1] - FLICK * flick * u[1] - 4 * flick];
  // Handed over: the near hand, carrying the bow, goes with the far one as it comes up,
  // passes the bow to it, and only then leaves it for the string.
  let kNear = k;
  let onString = 1;
  let held = 1;
  if (handOver && down === 0) {
    // Where they meet: the far hand as it will be then, out in front of the chest, clear of
    // the body and the face; once there, the far hand itself, going on up with the bow.
    const ghost: Pose = { ...pose, rot: { ...pose.rot }, bend: { ...pose.bend } };
    ghost.rot.armL = farFrom.rot ?? 0;
    ghost.bend.armL = farFrom.bend ?? 0;
    armTo(rig, ghost, 'armL', farHand(rig), bowHand, false, aimBeats(HAND_OVER.meet, span).raise);
    const meet = toRoot(rig, ghost, 'armL', farHand(rig));
    const far = toRoot(rig, pose, 'armL', farHand(rig));
    const there = easeInOut(clamp01((e - HAND_OVER.pass) / HAND_OVER.passing));
    const grip: Pt = [lerp(meet[0], far[0], there), lerp(meet[1], far[1], there)];
    onString = easeInOut(clamp01((e - HAND_OVER.leave) / HAND_OVER.toString));
    hand = [lerp(grip[0], hand[0], onString), lerp(grip[1], hand[1], onString)];
    kNear = easeInOut(clamp01(e / HAND_OVER.meet));
    held = easeInOut(clamp01((e - HAND_OVER.pass) / HAND_OVER.passing));
  }
  // The elbow kept on the side that ends up and back, so it never flips as the hand comes
  // back. Coming down it drops first, still folded, so the hand passes the neck, not the face.
  const fold = down > 0 ? Math.min(1, 2 * kNear) : kNear;
  armTo(rig, pose, 'armR', rig.hold.point, hand, true, kNear, down === 0, fold);
  const loosed = loose !== undefined && e >= loose;
  pose.bow = {
    // Lowered with the arrow still on the string, it comes to point at the floor in front.
    deg: loosed ? deg : lerp(deg, NOCKED_DOWN, down),
    // Turned as it comes up; lowered unloosed, it stays turned to point down.
    turn: loosed || down === 0 ? raise : 1,
    draw: pull * k * onString,
    twang: loosed ? e - loose! : undefined,
    raise,
    hand: handOver && down === 0 ? held : 1,
  };
}

/**
 * Playing: `hz` strokes a second across the strings, each `sweep` box units wide; the
 * strings held `out` of the hip-to-shoulder length in front of the hips and `up` of it above
 * them, whatever the instrument; the head bowed `nod` degrees to it. `up` puts the strings at
 * the chest, where a lyre is held against it: half the length is the belly, which hangs the
 * instrument at the belt and the plucking hand under it. Sat, `sat` instead: a player rests
 * the instrument on the thigh, as a lyre is played seated; held up at the chest it floated in
 * front of him over an empty lap.
 */
const PLAY = { hz: 1.6, sweep: 9, out: 0.56, up: 0.72, sat: 0.55, nod: 7 };

/**
 * An instrument played `e` seconds in, `k` of the way into the pose: the arm drawn behind
 * the body holds it before the chest, taking it from the other hand if that carried it
 * (`Pose.played`), and the arm drawn in front goes to its strings (`strings` from the
 * holding hand) and strokes across them, drawn over it (`Pose.pluck`), as a lyre is held
 * and played.
 */
function playPose(rig: Rig, pose: Pose, k: number, e: number, strings: Pt): void {
  // The holding hand is the far one drawn behind: on a three-quarter body, the front
  // shoulder's own; front-on, the other.
  const far = !!rig.farHold && nearOf(rig) === holdArmOf(rig);
  const hip = rig.parts.torso.pivot;
  const shoulder = rig.parts.armR.pivot;
  const len = hip[1] - shoulder[1];
  const seated = pose.posture?.name === 'sit' || pose.posture?.name === 'floor';
  const up = lerp(PLAY.up, PLAY.sat, seated ? pose.posture!.w : 0);
  const [x, y] = toRoot(rig, pose, 'torso', [hip[0] + PLAY.out * len, hip[1] - up * len]);
  const chest: Pt = [x + pose.dx, y + pose.dy];
  const at: Pt = [chest[0] - strings[0], chest[1] - strings[1]];
  pose.rot.head = (pose.rot.head ?? 0) + PLAY.nod * k;
  reachTo(rig, pose, at, k, 'none', far);
  // A stroke: quick across, easing back; a little lift at the end of each.
  const s = (e * PLAY.hz) % 1;
  const across = s < 0.35 ? easeInOut(s / 0.35) : 1 - easeInOut((s - 0.35) / 0.65);
  const on: Pt = [
    chest[0] + PLAY.sweep * (across - 0.5),
    chest[1] - 3 * Math.sin(Math.PI * across),
  ];
  reachTo(rig, pose, fingersOn(rig, pose, on, !far), k, 'none', !far);
  if (rig.farHold) pose.played = { k, far };
  if (k > 0.5) pose.pluck = armOf(rig, !far);
}

/**
 * Where the hold point of a hand goes for its fingertips to be on `to` (`Rig.fingers`): back
 * from it along the forearm as it lies when the hand is there, so the palm is before the
 * strings and the fingers across them, not past the instrument in the air.
 */
function fingersOn(rig: Rig, pose: Pose, to: Pt, far: boolean): Pt {
  const { part, point } = (far && rig.farHold) || rig.hold;
  const past = rig.fingers?.[part];
  const elbow = rig.bends[part];
  if (!past || !elbow) return to;
  const trial = { ...pose, rot: { ...pose.rot }, bend: { ...pose.bend }, off: { ...pose.off } };
  reachTo(rig, trial, to, 1, 'none', far);
  const [ex, ey] = toRoot(rig, trial, part, elbow);
  const [hx, hy] = toRoot(rig, trial, part, point);
  const d = Math.hypot(hx - ex, hy - ey) || 1;
  return [to[0] - (past * (hx - ex)) / d, to[1] - (past * (hy - ey)) / d];
}

/** Strokes a second of a `swim`: the quick churn of a paddle, not a stride. */
const SWIM_HZ = 2.2;

/**
 * A `swim`, at u of a span of `span` seconds: how far it has come in (eased in and out over
 * a third of a second, so it does not pop) and the stroke phase in radians.
 */
function swimBeats(u: number, span: number): { k: number; phi: number } {
  const ramp = Math.min(0.45, 0.3 / Math.max(span, 0.3));
  return { k: settle(u, ramp, ramp), phi: TAU * SWIM_HZ * u * span };
}

/** An `eat`: the share of it at which the food reaches the mouth, the bites a second. */
const EAT = { at: 0.22, hz: 4 };
/**
 * An `eat` with `to` (food on a plate, a fruit on the floor): the hand is down on it by
 * `down`, takes it up from `lift`, and has it at the mouth by `at`.
 */
const EAT_FROM = { down: 0.14, lift: 0.24, at: 0.4 };

/**
 * The beats of an `eat`: `k` (0..1) brings the food to the mouth (or the head down to it)
 * and away again, and `chew` is a bob, -1..1, four a second from when it gets there.
 */
function eatBeats(u: number, span: number): { k: number; chew: number } {
  const k = u < EAT.at ? easeInOut(u / EAT.at) : u > 0.8 ? 1 - easeInOut((u - 0.8) / 0.2) : 1;
  const chew = u < EAT.at ? 0 : Math.sin((u - EAT.at) * span * TAU * EAT.hz) * k;
  return { k, chew };
}

/**
 * Whether an `eat` under way has the mouth open now, chewing open and shut from when the
 * food reaches it to just before the end; undefined when nobody is eating.
 */
export function chewing(
  verbs: { verb: Verb; u: number; span?: number; to?: Pt }[]
): boolean | undefined {
  const eat = verbs.find(
    (v) => v.verb === 'eat' && v.u >= (v.to ? EAT_FROM.at : EAT.at) && v.u < 0.95
  );
  if (!eat) return undefined;
  const at = eat.to ? EAT_FROM.at : EAT.at;
  return Math.sin((eat.u - at) * (eat.span ?? 1) * TAU * EAT.hz) > 0;
}

/**
 * The hand of someone eating from `to`: how far it is out of its rest (`k`), and how far
 * along from the food to the mouth (`m`, 0 on the food, 1 at the mouth), with the chewing
 * bob from when it gets there.
 */
function eatFromBeats(u: number, span: number): { k: number; m: number; chew: number } {
  const { down, lift, at } = EAT_FROM;
  const k = u < down ? easeInOut(u / down) : u > 0.82 ? 1 - easeInOut((u - 0.82) / 0.18) : 1;
  const m = u < lift ? 0 : u < at ? easeInOut((u - lift) / (at - lift)) : 1;
  const chew = u < at ? 0 : Math.sin((u - at) * span * TAU * EAT.hz) * k;
  return { k, m, chew };
}

/** How far an animal eating off the floor tips its body forward, and its head at least. */
const EAT_DIP = 6;
const EAT_BOW = 44;
/**
 * How far a head too short to reach the floor bows (a crocodile's, low on a short neck):
 * a nod down toward it, not a snout turned straight down off the neck.
 */
const SHORT_BOW = 22;

/**
 * Where an eating animal's neck pivot comes to as its body tips forward, and the mouth
 * (`hold`, a `muzzle`) as a reach `r` at angle `alpha` from it.
 */
function eatNeck(rig: Rig): { neck: number; r: number; alpha: number } {
  const [hx, hy] = rig.parts.body.pivot;
  const [nx, ny] = rig.parts.head.pivot;
  const [mx, my] = rig.hold.point;
  const d = (EAT_DIP * Math.PI) / 180;
  const neck = hy + (nx - hx) * Math.sin(d) + (ny - hy) * Math.cos(d) + 14;
  return { neck, r: Math.hypot(mx - nx, my - ny), alpha: Math.atan2(my - ny, mx - nx) };
}

/**
 * Where an animal drawn with its own `muzzle` (a camel's, far up a long neck) brings its
 * mouth down to: just above the floor, so the lips reach the grass. The library's animals
 * keep their usual bow, which puts the underside of their round heads on the floor.
 */
const EAT_MOUTH = 184;

/**
 * How far the head bows to eat: further for a mouth up a long neck, down to EAT_MOUTH; a
 * nod for a mouth that is low already or that no bow would bring down there.
 */
function eatBow(rig: Rig): number {
  const [mx, my] = rig.hold.point;
  if (mx === QUADRUPED.hold.point[0] && my === QUADRUPED.hold.point[1]) return EAT_BOW;
  const { neck, r, alpha } = eatNeck(rig);
  if (EAT_MOUTH - neck > r) return SHORT_BOW;
  const turn = (Math.asin((EAT_MOUTH - neck) / r) - alpha) * DEG - EAT_DIP;
  // A mouth low already (a crocodile's long jaw, close over the ground) only nods.
  if (turn < EAT_BOW) return SHORT_BOW;
  return Math.min(130, turn);
}

/** Quadruped verbs: the near front paw does what the humanoid's near arm does. */
function quadrupedVerb(
  rig: Rig,
  pose: Pose,
  verb: Verb,
  u: number,
  span: number,
  amount: number,
  how: VerbHow
): boolean {
  const add = (part: string, deg: number) => (pose.rot[part] = (pose.rot[part] ?? 0) + deg);
  switch (verb) {
    case 'pull': {
      // A tug with the teeth: braced back on all four legs, the rump down and the head low
      // at the rope, yanked back on each jerk.
      const { k, haul, stagger } = pullBeats(u, span, how.count, how.free);
      const effort = amount * (0.6 + 0.4 * haul);
      pose.dx -= 14 * effort * k + 10 * Math.sin(Math.PI * stagger);
      pose.dy += 8 * amount * k;
      add('body', -6 * effort * k);
      add('head', 14 * k - 8 * haul * k);
      add('tail', -12 * k);
      plantFeet(rig, pose, QUAD_LEGS);
      return true;
    }
    case 'bow':
    case 'kneel': {
      // The front goes down over the forelegs, which bend under it (a play bow; a camel
      // going down onto its knees), the head with it; the hind legs stay up.
      const ease = Math.min(0.35, 0.5 / Math.max(span, 0.5));
      const k = smoothHold(u, ease, ease);
      add('body', (verb === 'kneel' ? 16 : 14 * amount) * k);
      add('head', 10 * k);
      plantFeet(rig, pose, QUAD_LEGS);
      return true;
    }
    case 'duck': {
      // Flattened: the body down on bent legs, the head low and the ears back.
      const down = Math.min(0.4, DUCK.down / span);
      const up = Math.min(0.5, DUCK.up / span);
      const k = u < down ? easeOut(u / down) : u > 1 - up ? 1 - easeInOut((u - (1 - up)) / up) : 1;
      nudge(pose, 'body', 0, 34 * amount * k);
      add('head', 14 * amount * k);
      add('earL', 30 * k);
      add('earR', 30 * k);
      plantFeet(rig, pose, QUAD_LEGS);
      return true;
    }
    case 'wave': {
      const k = settle(u, 0.18, 0.18);
      pose.rot.legFR = k * (-78 + 16 * Math.sin(u * TAU * 2.5));
      add('head', -4 * k);
      return true;
    }
    case 'strike': {
      // A butt: the head drawn back and up, then thrust forward and down with the body.
      const { up, down } = strikeBeats(u);
      add('head', -14 * up + 22 * down);
      add('body', -3 * up + 5 * down);
      pose.dx += 12 * down - 4 * up;
      return true;
    }
    case 'swim': {
      // A paddle: legs churn under a still body, rump low and nose up. Nothing bobs; a `move`
      // or a river carries it.
      const { k, phi } = swimBeats(u, span);
      const s = Math.sin(phi);
      const c = Math.sin(phi + Math.PI);
      add('legFR', k * (-40 + 32 * s));
      add('legFL', k * (-40 + 32 * c));
      add('legBR', k * (22 + 20 * c));
      add('legBL', k * (22 + 20 * s));
      add('body', -12 * k);
      add('head', -14 * k);
      add('tail', 10 * k + 4 * k * Math.sin(phi * 0.5));
      return true;
    }
    case 'kick': {
      // A buck: weight onto the front legs, both hind legs lash out behind.
      const { draw, out } = kickBeats(u);
      add('legBL', -12 * draw + 55 * out);
      add('legBR', -12 * draw + 62 * out);
      add('body', 4 * draw - 10 * out);
      add('head', 6 * out);
      return true;
    }
    case 'eat': {
      // Eating off the floor: the head goes down in front of the forepaws, as for a pickup,
      // and stays there chewing, then comes back up.
      // Lying, the mouth is down there already: a much smaller nod.
      const { k, chew } = eatBeats(u, span);
      const low = k * (1 - 0.75 * (pose.lying ?? 0));
      add('body', EAT_DIP * low);
      add('head', eatBow(rig) * low + 5 * chew);
      nudge(pose, 'head', 6 * low, 14 * low + 2 * chew);
      add('tail', -8 * k);
      return true;
    }
    case 'point': {
      const k = settle(u);
      pose.rot.legFR = -58 * k;
      add('head', -5 * k);
      add('tail', -10 * k);
      return true;
    }
    case 'tremble': {
      const j = Math.sin(u * TAU * 11) * 4 * Math.sin(u * Math.PI);
      nudge(pose, 'body', j, 0);
      nudge(pose, 'head', j * 0.5, 0);
      add('tail', 6 * Math.sin(u * TAU * 9));
      return true;
    }
    case 'nod': {
      const n = Math.sin(u * TAU * 2);
      add('head', 8 * n);
      return true;
    }
    case 'shake': {
      // A profile head cannot turn away from the camera, so the "no" is a wide swing in the
      // plane with the ears flung after it and the shoulders answering; smaller reads as a
      // twitch at reel size.
      const n = Math.sin(u * TAU * 3) * Math.min(1, u * 8, (1 - u) * 8);
      add('head', 16 * n);
      nudge(pose, 'head', 6 * n, 0);
      add('body', -3 * n);
      add('earL', -16 * n);
      add('earR', -16 * n);
      return true;
    }
    case 'jump': {
      // Gather on bent legs with the haunches low, a stretched leap, a squash on landing.
      const { crouch, air, arc, squash } = jumpBeats(u);
      pose.dy += 12 * crouch - JUMP.height * arc;
      add('body', -5 * crouch - 7 * air * Math.cos(Math.PI * arc));
      pose.rot.legFL = pose.rot.legFR = -38 * air;
      pose.rot.legBL = pose.rot.legBR = 38 * air;
      add('tail', 10 * crouch - 22 * air);
      add('earL', -16 * air);
      add('earR', -16 * air);
      if (!air) plantFeet(rig, pose, QUAD_LEGS);
      pose.sy *= 1 - 0.1 * squash;
      pose.sx *= 1 + 0.08 * squash;
      return true;
    }
    case 'sit': {
      // The body tips back about the hips and drops until the rump meets the floor; the
      // hind legs fold at the knee with the paws forward on the floor, the front legs stay
      // straight and keep their paws planted on the way down. `u` is how far down (0
      // standing, 1 sat). A sprawling reptile only lets its belly down.
      const k = easeInOut(u);
      if (rig.sprawl) {
        sprawlDown(rig, pose, k);
        return true;
      }
      pose.off.body = [0, 46 * k];
      pose.rot.body = -24 * k;
      for (const leg of ['legBL', 'legBR']) {
        // Folded for how high the hip is now, so the paw stays on the floor all the way down.
        const hip = toRoot(rig, pose, 'body', rig.parts[leg].pivot);
        const h = rig.height - hip[1];
        const [turn, bend] = foldLeg(rig, leg, h, 0, -90 * (1 - k));
        pose.rot[leg] = turn - pose.rot.body;
        pose.bend[leg] = bend;
      }
      pose.rot.legFL = pose.rot.legFR = 24 * k;
      add('head', 18 * k);
      add('tail', -40 * k);
      if (k < 1) plantFeet(rig, pose, ['legFL', 'legFR']);
      return true;
    }
    case 'lie': {
      // From sitting: the body comes level and down onto its belly, the front legs fold
      // forward along the floor, the hind legs stay folded, and the head goes down onto the
      // paws. `u` is how far down (0 sitting, 1 lying).
      const l = easeInOut(u);
      if (rig.sprawl) {
        // Down on its belly already (`sit` comes first): the chin comes down too.
        add('head', 6 * l);
        pose.lying = Math.max(pose.lying ?? 0, l);
        return true;
      }
      const [ox, oy] = pose.off.body ?? [0, 0];
      pose.off.body = [ox, lerp(oy, rig.height - (rig.belly ?? rig.height), l)];
      pose.rot.body = (pose.rot.body ?? 0) * (1 - l);
      for (const leg of QUAD_LEGS) {
        const hip = toRoot(rig, pose, 'body', rig.parts[leg].pivot);
        // Folded to a floor a little higher than the real one: a hoof across the end of a
        // slanted shin would reach below the belly with its corner.
        const floor = rig.height - hip[1] - LIE_TUCK * l;
        const hind = leg.startsWith('legB');
        // Hind legs stay folded as sat, the haunch drawn whole (`loose`). Paws stretch out in
        // front, where they show (folded under they would be lost in the body); hooves fold
        // back under the chest.
        const [turn, bend] = hind
          ? foldLeg(rig, leg, rig.hooves ? floor : floor + LIE_TUCK * l, 0, -90)
          : rig.hooves
            ? tuckUnder(rig, leg, floor)
            : reachOut(rig, leg, floor + LIE_TUCK * l);
        pose.rot[leg] = hind
          ? turn - pose.rot.body
          : lerp(pose.rot[leg] ?? 0, turn - pose.rot.body, l);
        pose.bend[leg] = hind ? bend : lerp(pose.bend[leg] ?? 0, bend, l);
      }
      if (!rig.hooves && l > 0) pose.loose = ['legBR'];
      // The neck sinks into the shoulders rather than the head tipping onto its face, and
      // the chin stays up off the paws.
      add('head', 8 * l);
      nudge(pose, 'head', 4 * l, LIE_HEAD * l);
      add('tail', 30 * l);
      pose.lying = Math.max(pose.lying ?? 0, l);
      return true;
    }
    case 'pickup':
    case 'putdown': {
      // The head goes down to the floor in front, where the mouth takes or leaves it.
      const k = stoopDepth(u);
      add('body', 6 * k);
      add('head', Math.min(EAT_BOW, eatBow(rig)) * k);
      nudge(pose, 'head', 6 * k, 14 * k);
      add('tail', -10 * k);
      return true;
    }
    default:
      return false;
  }
}

/**
 * The stoop's lean, by `l` (0 upright, 1 with the near hand down at the floor): the knees
 * bend with the feet planted, the back leans over from the hips and the head keeps half an
 * eye on what is down there.
 */
function lean(rig: Rig, pose: Pose, l: number): void {
  pose.dy += 58 * l;
  pose.rot.torso = (pose.rot.torso ?? 0) + 44 * l;
  pose.rot.head = (pose.rot.head ?? 0) - 16 * l;
  plantFeet(rig, pose, ['legL', 'legR']);
}

/**
 * Where `eat` puts the near hand, in the head's frame: just in front of and under the
 * mouth of a face turned the way the character faces, so what it holds is at the lips.
 */
const EAT_AT: Pt = [136, 132];

/** Where a `give` reaches with nowhere worked out: out in front, a little under the chest. */
const GIVE_AT: Pt = [206, 228];

/** Where a `wipe` with nothing named goes: in front of the chest (box units). */
const WIPE_AT: Pt = [206, 214];

/** Where a hand bent down from the waist goes with nowhere named: the floor in front. */
const FLOOR_AT: Pt = [210, 388];

/**
 * The share of a forward bend that an arm hanging from the shoulder turns back by: near
 * plumb, the hand a little forward of the shoulder.
 */
const ARM_HANG = 0.92;

/** How far a bow of amount 1 bends from the waist, degrees: the back level with the floor. */
export const BOW_DEEP = 85;

/** A duck: seconds down and up again, and how far down it goes at amount 1 (box units). */
const DUCK = { down: 0.14, up: 0.32, drop: 95 };

/** A laugh's "ha"s a second, and how far back it throws the head at amount 1 (degrees). */
const LAUGH_HZ = 4;
const LAUGH_HEAD = 30;

/** A held pose with no overshoot: eased in over the first `a`, out over the last `b`. */
function smoothHold(u: number, a: number, b: number): number {
  if (u < a) return easeInOut(u / a);
  if (u > 1 - b) return 1 - easeInOut((u - (1 - b)) / b);
  return 1;
}

/** Where a kneeling knee's middle is above the floor (box units): half the joint. */
const KNEE_UP = 9;
/** How far in front of the hip the front foot is planted, kneeling (box units). */
const KNEEL_STEP = 66;
/** How far forward of upright the thigh of a knee on the floor leans, degrees. */
const KNEEL_LEAN = 8;
/** How far off the floor the sole of a foot behind a knee on the floor is: the toes go under. */
const TOES_UP = 30;
/**
 * A body drawn three-quarters kneels toward the way it faces, partly out of the screen: the
 * share of their length the front thigh and the back shin show (about 45° off the screen),
 * and how much nearer the viewer, so lower on screen, the front foot is planted than the
 * knee on the floor (box units).
 */
const KNEEL_TURNED = 0.7;
const KNEEL_NEAR = 12;

/**
 * Down onto the back knee (`knees` 1: the front foot steps out in front, the holding hand
 * comes to rest on that knee) or both (2: hands on the thighs), `k` of the way. The shin of
 * a knee on the floor lies back along it. A body drawn kneeling (`Rig.kneel`) kneels to fit
 * the drawing rather than its bends: the hips come down until the drawing's lowest point
 * (the front foot) is on the floor, and the legs reach to the knees as drawn, each half
 * as long as it takes (`Pose.fore`), so the joints and the hand are where the drawing is.
 */
function kneel(rig: Rig, pose: Pose, k: number, knees: 1 | 2): void {
  // The leg whose hip is drawn further back kneels and the other steps out, so the legs never
  // cross: the far leg of a body drawn front-on, the near one of a body drawn three-quarters
  // (its near hip on the left of the box).
  const [back, front] =
    rig.parts.legL.pivot[0] <= rig.parts.legR.pivot[0] ? ['legL', 'legR'] : ['legR', 'legL'];
  // Kneeling on the near knee, the body is drawn three-quarters: the front leg steps out
  // toward the viewer and the back shin lies back away, both foreshortened.
  const turned = knees === 1 && back === 'legR';
  const share = turned ? lerp(1, KNEEL_TURNED, k) : 1;
  const drawn = knees === 1 ? rig.kneel : rig.knees;
  const hip = rig.parts[front].pivot[1];
  const lean = KNEEL_LEAN / DEG;
  const thigh = rig.bends[front][1] - hip;
  const shin = (rig.height - rig.bends[front][1]) * share;
  // The front foot (one knee down, planted nearer the viewer when turned) or the cloth pooled
  // round the knees (both) is the drawing's lowest point.
  const drop = drawn
    ? rig.height + (turned ? KNEEL_NEAR : 0) - drawn.bottom
    : rig.height - KNEE_UP - thigh * Math.cos(lean) - hip;
  pose.dy += drop * k;
  const floor = rig.height - pose.dy;
  // A foot going down onto its knee slides back until the shin lies back along the floor,
  // rising a little to the heel so the toes, turned down, rest on the floor rather than in it.
  for (const leg of knees === 2 ? ['legL', 'legR'] : [back]) {
    const [px, py] = rig.parts[leg].pivot;
    // Drawn, the thigh reaches from its hip down to the knee on the floor.
    const t = drawn ? (rig.height - KNEE_UP - drop - py) / Math.cos(lean) : thigh;
    const s = drawn ? (rig.height - rig.bends[leg][1]) * share : shin;
    if (drawn) (pose.fore ??= {})[leg] = [lerp(1, legShare(rig, leg, 0, t), k), share];
    else if (turned) (pose.fore ??= {})[leg] = [1, share];
    const heel = px + t * Math.sin(lean) - Math.sqrt(s ** 2 - (TOES_UP - KNEE_UP) ** 2);
    footTo(rig, pose, leg, [lerp(px, heel, k), floor - TOES_UP * k]);
  }
  // Drawn kneeling, the legs and skirt give way to the drawing as the knees come down.
  pose.posture = { name: knees === 2 ? 'knees' : 'kneel', w: k, depth: 0, seat: 0, drop: 0 };
  if (knees === 2) {
    for (const arm of ['armL', 'armR']) {
      pose.rot[arm] = lerp(pose.rot[arm] ?? 0, -14, k);
      pose.bend[arm] = lerp(pose.bend[arm] ?? 0, -28, k);
    }
    return;
  }
  // The front foot is lifted on its way forward, not slid along the floor.
  const [px] = rig.parts[front].pivot;
  const lift = 14 * Math.sin(Math.PI * k);
  if (rig.kneel) {
    // Hip to the drawn knee, and on to where the foot is planted once down. The drawing
    // hangs from the hips unturned, carried with the leg's own offset, as the posture shows it.
    const as = {
      ...pose,
      rot: { ...pose.rot, [front]: 0 },
      bend: { ...pose.bend, [front]: 0 },
      fore: undefined,
    };
    const [hx, hy] = toRoot(rig, as, front, rig.parts[front].pivot);
    const [kx, ky] = toRoot(rig, as, front, rig.kneel.knee);
    const step = KNEEL_STEP * (turned ? KNEEL_TURNED : 1);
    const upper = legShare(rig, front, 0, Math.hypot(kx - hx, ky - hy));
    const lower = legShare(rig, front, 1, Math.hypot(px + step - kx, rig.kneel.bottom - ky));
    (pose.fore ??= {})[front] = [lerp(1, upper, k), lerp(1, lower, k)];
  } else if (turned) (pose.fore ??= {})[front] = [share, 1];
  const near = turned ? KNEEL_NEAR * k : 0;
  footTo(rig, pose, front, [px + KNEEL_STEP * share * k, floor + near - lift]);
  // The hand rests on top of the knee; coming toward the viewer, the knee's top is seen
  // behind its front (a drawn knee is drawn as seen).
  // It is the hand on that side.
  const [kx, ky] = toRoot(rig, pose, front, rig.bends[front]);
  const behind = turned && !drawn ? -8 : 4;
  const [fx] = rig.parts[front].pivot;
  const sideOf = (arm: string) => Math.abs((rig.parts[arm]?.pivot[0] ?? Infinity) - fx);
  const far = sideOf(otherArmOf(rig)) < sideOf(holdArmOf(rig));
  reachTo(rig, pose, [kx + pose.dx + behind, ky + pose.dy - 16], k, 'none', far, REST_HANG);
}

/** Two parts, the one whose pivot is drawn further left first. */
function sideways(rig: Rig, a: string, b: string): [string, string] {
  return rig.parts[a].pivot[0] <= rig.parts[b].pivot[0] ? [a, b] : [b, a];
}

/**
 * The share of its drawn length (`Pose.fore`) a leg's thigh (`half` 0) or shin (1) shows to
 * be `length` long: it closes or opens down the leg, so its slant across stays.
 */
function legShare(rig: Rig, leg: string, half: 0 | 1, length: number): number {
  const [hx, hy] = rig.parts[leg].pivot;
  const [kx, ky] = rig.bends[leg];
  const [across, down] = half ? [hx - kx, rig.height - ky] : [kx - hx, ky - hy];
  return Math.sqrt(Math.max(length ** 2 - across ** 2, 1)) / Math.max(down, 1);
}

/**
 * The face of a `laugh` `u` of the way through: the mouth opening on each "ha" (its `laugh`
 * variant where it has one, else `open`, between them `smile`), the eyes `happy`, unless the
 * shot forces those parts. A chuckle (a small amount) opens the mouth only now and then.
 */
export function laughFace(
  parts: Record<string, string | Record<string, string>>,
  face: Record<string, string>,
  forced: Record<string, string>,
  u: number,
  span: number,
  amount: number
): void {
  const ha = Math.abs(Math.sin(u * span * Math.PI * LAUGH_HZ));
  const big = amount >= 0.5;
  const mouth = parts.mouth;
  if (typeof mouth === 'object' && !forced.mouth) {
    const open = ha > (big ? 0.3 : 0.8);
    face.mouth = pickVariant(
      mouth,
      'mouth',
      open ? ['laugh', 'open', 'smile'] : big ? ['laugh', 'smile'] : ['smile', 'closed']
    );
  }
  const eyes = parts.eyes;
  if (typeof eyes === 'object' && !forced.eyes && eyes.happy !== undefined) face.eyes = 'happy';
}

/** How a person gets down to what a hand reaches for (`Action.stoop`), a short lean, or not at all. */
type Stoop = 'knees' | 'waist' | 'lean' | 'seat' | 'none';

/** How a reach gets down: sat, forward from the hips, never crouching off the seat. */
const stoopOf = (pose: Pose, stoop?: Stoop): Stoop | undefined =>
  !kneeling(pose) && (pose.posture?.w ?? 0) > 0.5 ? 'seat' : stoop;

/** Furthest someone sat leans forward from the hips to reach (degrees). */
const SEAT_BEND = 75;

/**
 * Sat, leant forward from the hips by `deg` (back, negative): the hips stay on the seat and
 * the legs as they are; the head keeps half an eye on what is in front.
 */
function fromSeat(rig: Rig, pose: Pose, deg: number): void {
  pose.rot.torso = (pose.rot.torso ?? 0) + deg;
  if (rig.waist) pose.bend.torso = (pose.bend.torso ?? 0) - SKIRT_HANG * deg;
  pose.rot.head = (pose.rot.head ?? 0) - 0.5 * deg;
}

/** Furthest a bend from the waist goes to reach (degrees): past level, the hand on the floor. */
const WAIST_BEND = 100;
/** Furthest a hold on someone's shoulder leans from the waist to reach it (degrees). */
const SHORT_LEAN = 15;
/** How far the hips go back over the heels with the body bent level from them (box units). */
const HIPS_BACK = 22;
/** The share of a bend from the waist that what hangs below the waist turns back by. */
const SKIRT_HANG = 0.85;

/**
 * Bent over from the hips by `deg`, the legs straight: the hips go back over the heels to
 * balance what leans out in front, and the head turns `head` of the bend further down
 * (negative: back up, to see what is in front).
 */
function fromWaist(rig: Rig, pose: Pose, deg: number, head: number): void {
  pose.rot.torso = (pose.rot.torso ?? 0) + deg;
  // What hangs below the waist (a kurta's skirt) stays hanging, near enough, as cloth does.
  if (rig.waist) pose.bend.torso = (pose.bend.torso ?? 0) - SKIRT_HANG * deg;
  pose.rot.head = (pose.rot.head ?? 0) + head * deg;
  const legs = rig.height - rig.parts.legR.pivot[1];
  const back = HIPS_BACK * Math.sin(Math.min(Math.abs(deg), 90) / DEG);
  const b = Math.asin(back / legs);
  for (const leg of ['legL', 'legR']) pose.rot[leg] = (pose.rot[leg] ?? 0) - b * DEG;
  pose.dx -= back;
  pose.dy += legs * (1 - Math.cos(b));
}

/**
 * A walk or run bowed forward (`Action.lean`): degrees from the hips at lean 1, the share of
 * its usual step it gives up there, and seconds to tip over setting off and to come up.
 */
export const LEAN = { most: 50, step: 0.35, time: 0.5 };
/** The share of a walking lean the head comes back up by, to see the way ahead. */
const LEAN_LOOK = 0.35;

/**
 * Bowed forward from the hips by `k` of the way (`LEAN.most` at 1), on the move: the legs keep
 * the gait's stride, so the hips stay over the feet rather than going back as a bow's do
 * (planted feet would slide), and the arms keep their swing, about the vertical rather than
 * about the leaned back.
 */
export function leanForward(rig: Rig, pose: Pose, k: number): void {
  if (rig.name !== 'humanoid' || k <= 0) return;
  const deg = LEAN.most * k;
  pose.rot.torso = (pose.rot.torso ?? 0) + deg;
  if (rig.waist) pose.bend.torso = (pose.bend.torso ?? 0) - SKIRT_HANG * deg;
  pose.rot.head = (pose.rot.head ?? 0) - LEAN_LOOK * deg;
  for (const arm of ['armL', 'armR']) pose.rot[arm] = (pose.rot[arm] ?? 0) - ARM_HANG * deg;
}

/** Down `l` of the way (0 upright, 1 as far as it goes) the way `stoop` says. */
function stoopBy(rig: Rig, pose: Pose, l: number, stoop: Stoop): void {
  if (stoop === 'knees') lean(rig, pose, l);
  else if (stoop === 'waist') fromWaist(rig, pose, WAIST_BEND * l, -0.3);
  else if (stoop === 'lean') fromWaist(rig, pose, SHORT_LEAN * l, -0.6);
  else if (stoop === 'seat') fromSeat(rig, pose, SEAT_BEND * l);
}

/** How far `to` is beyond the reach of the near (or far) hand as posed, box units with the offset. */
function armMiss(rig: Rig, pose: Pose, to: Pt, far = false): number {
  const grip = (far && rig.farHold) || rig.hold;
  const arm = rig.parts[grip.part];
  const elbow = rig.bends[grip.part];
  if (!arm || !elbow) return 0;
  const hand = grip.point;
  const reach =
    Math.hypot(elbow[0] - arm.pivot[0], elbow[1] - arm.pivot[1]) +
    Math.hypot(hand[0] - elbow[0], hand[1] - elbow[1]);
  const [x, y] = toRoot(rig, pose, grip.part, arm.pivot);
  return Math.hypot(to[0] - x - pose.dx, to[1] - y - pose.dy) - 0.96 * reach;
}

/**
 * Whether a hand sent to `to` (box units, facing right) should be the other one
 * (`Rig.farHold`): the holding arm can't get there without stooping and the other can (on
 * the far side of someone, out of the front shoulder's reach). Out of both arms' reach the
 * holding one goes, stooping. Stood, or `sit` of the way onto a seat `seat` high.
 */
export function farReaches(rig: Rig, to: Pt, sit = 0, seat = 0): boolean {
  if (rig.name !== 'humanoid' || !rig.farHold) return false;
  const pose = emptyPose();
  if (sit > 0) applyVerb(rig, pose, 'sit', sit, seat);
  return armMiss(rig, pose, to) > 0 && armMiss(rig, pose, to, true) <= 0;
}

/**
 * A hand out to `to` (box units with the body offset, facing right) by `k`, the near one or
 * with `far` the far one, getting down (`stoop`) only as far as needed to bring the shoulder
 * in reach. Out of reach, the hand gets as near as it can: straight out, or for a hand that
 * rests (`hang`, radians) with the upper arm hanging, no further forward of straight down than
 * that, and the elbow bent toward it.
 */
function reachTo(
  rig: Rig,
  pose: Pose,
  to: Pt,
  k: number,
  stoop: Stoop = 'knees',
  far = false,
  hang?: number
): void {
  const grip = (far && rig.farHold) || rig.hold;
  const name = grip.part;
  const arm = rig.parts[name];
  const elbow = rig.bends[name];
  if (!arm || !elbow) return;
  const hand = grip.point;
  const upper = Math.hypot(elbow[0] - arm.pivot[0], elbow[1] - arm.pivot[1]);
  const fore = Math.hypot(hand[0] - elbow[0], hand[1] - elbow[1]);
  const leaned = (l: number): Pose => {
    const p = { ...pose, rot: { ...pose.rot }, bend: { ...pose.bend }, off: { ...pose.off } };
    stoopBy(rig, p, l, stoop);
    return p;
  };
  const gap = (p: Pose): [number, number] => {
    const [x, y] = toRoot(rig, p, name, arm.pivot);
    return [to[0] - x - p.dx, to[1] - y - p.dy];
  };
  // The first lean in reach; out of reach, the one that comes nearest (none, for a shelf
  // above the shoulder).
  let l = 0;
  let best = Infinity;
  for (let step = 0; step <= (stoop === 'none' ? 0 : 20); step++) {
    const miss = Math.hypot(...gap(leaned(step / 20))) - 0.96 * (upper + fore);
    if (miss < best) [l, best] = [step / 20, miss];
    if (miss <= 0) break;
  }
  const [gx, gy] = gap(leaned(l));
  const d = Math.min(
    Math.max(Math.hypot(gx, gy), Math.abs(upper - fore) + 1),
    0.999 * (upper + fore)
  );
  // The upper arm turns past the line to the target, so the elbow drops under it, and the
  // forearm folds back up to it (law of cosines).
  let up = Math.atan2(gy, gx) + Math.acos((upper ** 2 + d ** 2 - fore ** 2) / (2 * upper * d));
  let folded = Math.PI - Math.acos((upper ** 2 + fore ** 2 - d ** 2) / (2 * upper * fore));
  // Out of reach, a resting hand doesn't stretch for it: the upper arm drops back to hanging
  // (all the way a few units out, so it never snaps) and the forearm points at it from there.
  const out = clamp01((Math.hypot(gx, gy) - upper - fore) / (REST_GIVE * (upper + fore)));
  if (hang !== undefined && out > 0 && up < Math.PI / 2 - hang) {
    up = lerp(up, Math.PI / 2 - hang, out);
    const [ex, ey] = [upper * Math.cos(up), upper * Math.sin(up)];
    folded = up - Math.atan2(gy - ey, gx - ex);
  }
  const swing = (up - Math.atan2(elbow[1] - arm.pivot[1], elbow[0] - arm.pivot[0])) * DEG;
  const forearm = (up - folded - Math.atan2(hand[1] - elbow[1], hand[0] - elbow[0])) * DEG;
  const rot = wrap180(swing - parentTurn(rig, leaned(l), name));
  const bend = wrap180(forearm - swing);
  const other = name === 'armR' ? 'armL' : 'armR';
  const free = rig.parts[other] ? other : undefined;
  const upright = free ? parentTurn(rig, pose, free) : 0;
  stoopBy(rig, pose, l * k, stoop);
  // The arm not reaching hangs toward the floor as the body goes over: left at its angle to
  // the body, bent from the waist it would lie along the back, over it on a three-quarter body.
  if (free)
    pose.rot[free] = (pose.rot[free] ?? 0) - ARM_HANG * (parentTurn(rig, pose, free) - upright);
  pose.rot[name] = lerp(pose.rot[name] ?? 0, rot, k);
  pose.bend[name] = lerp(pose.bend[name] ?? 0, bend, k);
}

/**
 * Where the hand goes for a blow at `to` with something `reach` long in it: up and back
 * from the target by that length, so what it swings comes down onto it from above, at
 * STRIKE_SLOPE, as a stick does on a back. Never nearer the body than a third of the arm:
 * closer, what it swings passes over the target.
 */
function strikeHand(rig: Rig, to: Pt, reach: number, far = false): Pt {
  const arm = rig.parts[armOf(rig, far)];
  const elbow = rig.bends[armOf(rig, far)];
  if (!arm || !elbow || reach <= 0) return to;
  const [sx] = arm.pivot;
  const len = Math.hypot(elbow[0] - arm.pivot[0], elbow[1] - arm.pivot[1]) * 2;
  const a = (STRIKE_SLOPE * Math.PI) / 180;
  return [Math.max(sx + len / 3, to[0] - reach * Math.cos(a)), to[1] - reach * Math.sin(a)];
}

/** Degrees below level that a blow at something comes down onto it. */
const STRIKE_SLOPE = 40;

/**
 * Where the hand goes to put the end of a tool `reach` long on `to`: that far short of it
 * on the line from the shoulder. Nearer, the hand stays TOOL_NEAR of an arm out and the
 * tool angles to it (a ladle dipped at the holder's side). Box units, as reachTo takes.
 */
function toolHand(rig: Rig, pose: Pose, to: Pt, reach: number, far = false): Pt {
  const name = armOf(rig, far);
  const arm = rig.parts[name];
  const elbow = rig.bends[name];
  if (!arm || !elbow || reach <= 0) return to;
  // The shoulder where the pose has put it (lower, sat down).
  const [rx, ry] = toRoot(rig, pose, name, arm.pivot);
  const sx = rx + pose.dx;
  const sy = ry + pose.dy;
  const near = TOOL_NEAR * 2 * Math.hypot(elbow[0] - arm.pivot[0], elbow[1] - arm.pivot[1]);
  const ux = to[0] - sx;
  const uy = to[1] - sy;
  const d = Math.hypot(ux, uy) || 1;
  if (d - reach >= near) return [to[0] - (reach * ux) / d, to[1] - (reach * uy) / d];
  // Where the circle the hand keeps to about the shoulder meets the one the tool's length
  // draws about the target; of the two, the one in front, and then the higher (a hand
  // flung back behind the head to put a tool on something near is never right).
  const along = (near * near - reach * reach + d * d) / (2 * d);
  const h2 = near * near - along * along;
  if (h2 < 0) return [sx + (near * ux) / d, sy + (near * uy) / d];
  const h = Math.sqrt(h2);
  const mx = sx + (along * ux) / d;
  const my = sy + (along * uy) / d;
  const a: Pt = [mx - (h * uy) / d, my + (h * ux) / d];
  const b: Pt = [mx + (h * uy) / d, my - (h * ux) / d];
  const score = (p: Pt) => p[0] - 0.3 * p[1];
  return score(a) >= score(b) ? a : b;
}

/** How far out from the shoulder, as a share of the arm, a hand stays that puts a tool on something near. */
const TOOL_NEAR = 0.45;

/**
 * Where a pull with nothing named hauls (box units): in front, at this figure's own waist.
 * Fixed at a built-in's waist, it fell below the hips of a figure drawn with them higher in
 * its box (the traced characters), which then squatted to reach it.
 */
export const pullAt = (rig: Rig, x = 214, dy = -10): Pt => [x, rig.parts.legR.pivot[1] + dy];
/**
 * A pull at full effort (box units, degrees): the hips back and down, the back leant from
 * them, the near foot braced out in front; and the further throw back once it comes free.
 */
const PULL_POSE = { back: 34, drop: 24, lean: 36, brace: 34, fling: 16, crouch: 130 };
/** Sat and leant forward to reach it, how much further forward it gives between jerks (degrees). */
const PULL_SLACK = 20;

/**
 * Hauling on `to` with both hands, `k` of the way into the stance, `haul` the jerk: stood,
 * the hips go back and down over the bent far leg, the near foot braced in front and the
 * back leant from the hips, squatting lower (and leaning less) for something low. Sat,
 * only the back moves: leant back from the hips, or for something below or beyond the lap
 * leant forward to it, as far as keeps both hands on, hauling back straight-armed on each
 * jerk. Once it has come free (`stagger`),
 * thrown back a little further and up again, the near foot stepping back under the body,
 * the near hand coming in with what it now holds and the far one letting go.
 */
function pullPose(
  rig: Rig,
  pose: Pose,
  to: Pt,
  k: number,
  haul: number,
  stagger: number,
  amount: number
): void {
  const seated = !kneeling(pose) && (pose.posture?.w ?? 0) > 0.5;
  const effort = amount * (0.6 + 0.4 * haul);
  const fling = Math.sin(Math.PI * stagger);
  // Below the hips, the hands get down to it by a squat.
  const low = seated ? 0 : clamp01((to[1] - rig.parts.legR.pivot[1] + 30) / PULL_POSE.crouch);
  const lean = PULL_POSE.lean * effort * k * (1 - 0.5 * low) + PULL_POSE.fling * fling;
  if (seated) {
    // Leant back as far as the hands stay on it: forward from the hips, for something low
    // in front, giving a little between jerks.
    const want = -0.8 * PULL_POSE.lean * effort;
    let most = SEAT_BEND;
    for (let deg = want; deg <= SEAT_BEND; deg += 2) {
      const p = { ...pose, rot: { ...pose.rot }, bend: { ...pose.bend } };
      fromSeat(rig, p, deg);
      if (armMiss(rig, p, to) <= 0) {
        most = deg;
        break;
      }
    }
    const deg = most > want ? most + PULL_SLACK * (1 - haul) : want;
    fromSeat(rig, pose, deg * k - 0.8 * PULL_POSE.fling * fling);
  } else {
    pose.dx -= PULL_POSE.back * effort * k + 0.5 * PULL_POSE.fling * fling;
    pose.dy += (PULL_POSE.drop * amount + PULL_POSE.crouch * low) * k;
    // The foot ahead braced out in front, stepping back under the body once it comes free.
    // Ahead by where it is drawn, not by name: a figure traced facing three-quarters right
    // has `legR` on the left, and bracing it crossed it under the other.
    const [ahead, behind] =
      rig.parts.legL.pivot[0] > rig.parts.legR.pivot[0] ? ['legL', 'legR'] : ['legR', 'legL'];
    const near =
      rig.parts[ahead].pivot[0] + PULL_POSE.brace * amount * (stagger ? 1 - easeInOut(stagger) : k);
    const lift = 16 * Math.sin(Math.PI * stagger);
    footTo(rig, pose, ahead, [near - pose.dx, rig.height - pose.dy - lift]);
    plantFeet(rig, pose, [behind]);
    pose.rot.torso = (pose.rot.torso ?? 0) - lean;
    // The head stays on the work.
    pose.rot.head = (pose.rot.head ?? 0) + 0.6 * lean;
  }
  if (!stagger) {
    reachTo(rig, pose, to, k, 'none');
    reachTo(rig, pose, [to[0] - 6, to[1] - 14], k, 'none', true);
    return;
  }
  // Freed: the near hand comes in and up with it, the far one let go of it at once.
  const e = easeInOut(stagger);
  reachTo(rig, pose, [to[0] - 40 * e, to[1] - 30 * e], 1 - e, 'none');
  reachTo(rig, pose, [to[0] - 6, to[1] - 14], 1 - easeOut(clamp01(stagger * 3)), 'none', true);
}

/**
 * Layer a timed verb over the base pose. `u` is progress 0..1 (for `sit`, how far down);
 * `seat` is how far below the hips the floor is (canonical units, 0 on the ground). An `aim`
 * is `span` seconds, loosed at `loose`, with `handOver` taking the bow from the near hand.
 * `how` says the rest: the hand that does it, how big it is (see VerbHow).
 */
export function applyVerb(
  rig: Rig,
  pose: Pose,
  verb: Verb,
  u: number,
  seat = 0,
  to?: Pt,
  span = 1,
  loose?: number,
  handOver = false,
  reach = 0,
  how: VerbHow = {}
): void {
  const humanoid = rig.name === 'humanoid';
  u = clamp01(u);
  const far = !!how.far;
  const amount = how.amount ?? AMOUNT[verb] ?? 1;
  if (verb === 'appear' || verb === 'disappear') {
    // Pop in past full size and settle; on the way out, swell a touch and shrink away.
    const k =
      verb === 'appear'
        ? 0.55 + 0.45 * backOut(u, 2.2)
        : u < 0.25
          ? 1 + 0.06 * Math.sin((u / 0.25) * Math.PI * 0.5)
          : 1.06 - 0.56 * easeInOut((u - 0.25) / 0.75);
    pose.sx *= k;
    pose.sy *= k;
    return;
  }
  if (rig.name === 'quadruped' && quadrupedVerb(rig, pose, verb, u, span, amount, how)) return;
  switch (verb) {
    case 'wave': {
      const k = settle(u, 0.18, 0.18);
      // The upper arm goes up and the hand waves from the elbow.
      if (humanoid) {
        const w = Math.sin(u * TAU * 2.5);
        const arm = armOf(rig, far);
        pose.rot[arm] = lerp(pose.rot[arm] ?? 0, -75 + 5 * w, k);
        pose.bend[arm] = lerp(pose.bend[arm] ?? 0, -65 + 25 * w, k);
      } else pose.rot.body = 8 * Math.sin(u * TAU * 2.5) * k;
      break;
    }
    case 'point': {
      const k = settle(u);
      if (humanoid) {
        // Out from wherever the arm was (a hand on the lap too), the elbow straightening.
        const arm = armOf(rig, far);
        pose.rot[arm] = lerp(pose.rot[arm] ?? 0, -95, k);
        pose.bend[arm] = lerp(pose.bend[arm] ?? 0, POINT_BEND * restBend(rig, arm), k);
        pose.rot.torso = (pose.rot.torso ?? 0) - 3 * k;
      } else {
        // No arm to raise: lean the whole body toward the thing, held for the duration.
        pose.rot.body = -24 * k;
        pose.dx += 18 * k;
      }
      break;
    }
    case 'tremble': {
      // Fast small shiver, fading in and out so it does not pop.
      const env = Math.sin(u * Math.PI);
      const j = Math.sin(u * TAU * 11) * 5 * env;
      if (humanoid) {
        nudge(pose, 'head', j, 0);
        nudge(pose, 'torso', j * 0.6, 0);
      } else pose.dx += j;
      break;
    }
    case 'nod': {
      const n = Math.sin(u * TAU * 2);
      pose.rot.head = (pose.rot.head ?? 0) + 6 * n;
      nudge(pose, 'head', 0, 5 * Math.max(0, n));
      if (!humanoid) nudge(pose, 'body', 0, 6 * Math.max(0, n));
      break;
    }
    case 'shake': {
      const n = Math.sin(u * TAU * 3);
      nudge(pose, 'head', 9 * n, 0);
      if (!humanoid) pose.rot.body = 10 * n;
      break;
    }
    case 'jump': {
      const { crouch, air, arc, squash } = jumpBeats(u);
      if (humanoid) {
        // Knees bend into a crouch, arms swing back, then throw up.
        pose.dy += 26 * crouch;
        pose.rot.torso = (pose.rot.torso ?? 0) + 10 * crouch;
        // The holding arm leads, thrown high and straight; the other follows a beat behind,
        // lower and bent, so the two never move as one.
        const near = holdArmOf(rig);
        const farArm = otherArmOf(rig);
        const late = jumpBeats(Math.max(0, u - JUMP_LAG));
        pose.rot[near] = 40 * crouch - 150 * air;
        pose.bend[near] = -16 * crouch + 0.75 * restBend(rig, near) * (1 - air);
        pose.rot[farArm] = 28 * late.crouch - 105 * late.air;
        pose.bend[farArm] =
          -40 * late.crouch + restBend(rig, farArm) * (1 - late.air) - 34 * late.air;
        // In the air the knees bend and the feet tuck back under the body.
        pose.rot.legL = -24 * air;
        pose.rot.legR = 4 * air;
        pose.bend.legL = 50 * air;
        pose.bend.legR = 36 * air;
        if (!air) plantFeet(rig, pose, ['legL', 'legR']);
      }
      pose.dy -= JUMP.height * arc;
      if (!humanoid) {
        pose.sy *= 1 - 0.12 * crouch;
        pose.sx *= 1 + 0.08 * crouch;
      }
      pose.sy *= 1 - 0.1 * squash;
      pose.sx *= 1 + 0.08 * squash;
      break;
    }
    case 'bounce': {
      const k = Math.abs(Math.sin(u * Math.PI * 2));
      pose.dy += -45 * k;
      const land = 1 - k;
      pose.sy *= 1 - 0.1 * land * land;
      pose.sx *= 1 + 0.08 * land * land;
      break;
    }
    case 'pickup':
    case 'putdown': {
      // A stoop to the floor; off a table or a shelf (`to`), the hand goes out to it and the
      // body leans only as far as it must.
      // Bent from the waist (`stoop`), or sat, the hand goes to the floor in front if nothing
      // says where.
      const k = stoopDepth(u);
      const low = how.stoop === 'waist' || stoopOf(pose) === 'seat';
      if (humanoid && (to || low))
        reachTo(rig, pose, to ?? FLOOR_AT, k, stoopOf(pose, how.stoop), far);
      else if (humanoid) {
        const [hand, other] = far ? ['armL', 'armR'] : ['armR', 'armL'];
        pose.rot[hand] = lerp(pose.rot[hand] ?? 0, -54, k);
        pose.bend[hand] = lerp(pose.bend[hand] ?? 0, -6, k);
        pose.rot[other] = lerp(pose.rot[other] ?? 0, -34, k);
        pose.bend[other] = lerp(pose.bend[other] ?? 0, -30, k);
        lean(rig, pose, k);
      } else {
        pose.rot.body = (pose.rot.body ?? 0) + 22 * k;
        pose.dx += 8 * k;
        pose.sy *= 1 - 0.08 * k;
      }
      break;
    }
    case 'give': {
      // The near hand out to where the hands meet (`to`), timed as a stoop, bending down only
      // if it is lower than the hand hangs (an animal's mouth). No arm: the other comes to it.
      if (humanoid) {
        const at = to ?? GIVE_AT;
        reachTo(rig, pose, at, stoopDepth(u), at[1] > rig.hold.point[1] ? 'knees' : 'none', far);
      }
      break;
    }
    case 'wipe': {
      // The near hand out to what it wipes (`to`; else in front of the chest) and round in
      // small circles on it, two a second or so.
      const k = u < 0.2 ? easeInOut(u / 0.2) : u > 0.82 ? 1 - easeInOut((u - 0.82) / 0.18) : 1;
      const turns = Math.max(2, Math.round(span / 0.5)) * TAU * u;
      if (humanoid) {
        const [x, y] = to ?? WIPE_AT;
        const at: Pt = [x + 7 * Math.cos(turns), y + 5 * Math.sin(turns)];
        // With a tool in the hand (`reach` long), it is the tool's working end that wipes.
        if (to && reach > 0) {
          reachTo(rig, pose, toolHand(rig, pose, at, reach, far), k, stoopOf(pose, how.stoop), far);
          pose.hit = { at, k };
          pose.workFar = far || undefined;
        } else reachTo(rig, pose, at, k, stoopOf(pose, how.stoop), far);
      } else {
        // No arm: the body rubs back and forth against it.
        pose.rot.body = (pose.rot.body ?? 0) + k * (6 + 4 * Math.sin(turns));
        pose.dx += k * (6 + 4 * Math.cos(turns));
      }
      break;
    }
    case 'hold': {
      // The near hand kept on `to` (else in front of the chest), following what it rests on.
      // With a tool (`reach` long) its working end goes there and the tool swings about the grip.
      const ease = Math.min(0.3, 0.35 / Math.max(span, 0.35));
      const k = settle(u, ease, ease);
      if (humanoid && to && reach > 0) {
        reachTo(rig, pose, toolHand(rig, pose, to, reach, far), k, stoopOf(pose, how.stoop), far);
        pose.hit = { at: to, k };
        pose.workFar = far || undefined;
      } else if (humanoid) {
        // On someone's shoulder the holder stands and reaches, leaning a little from the
        // waist at most; only down to someone sitting or lying does it bend lower.
        const at = to ?? WIPE_AT;
        const low = at[1] > rig.parts.legR.pivot[1];
        const stoop = how.shoulder && !low ? 'lean' : how.stoop;
        reachTo(rig, pose, at, k, stoopOf(pose, stoop), far);
      } else pose.dx += 4 * k;
      break;
    }
    case 'bow': {
      // From the waist with the back straight, held, and up again; the arms hang from the
      // shoulders and the eyes go down. Other rigs dip forward.
      const ease = Math.min(0.35, 0.5 / Math.max(span, 0.5));
      const k = smoothHold(u, ease, ease);
      if (humanoid) {
        const deg = BOW_DEEP * amount * k;
        fromWaist(rig, pose, deg, 0.15);
        for (const arm of ['armL', 'armR']) {
          pose.rot[arm] = (pose.rot[arm] ?? 0) * (1 - k) - ARM_HANG * deg;
          pose.bend[arm] = (pose.bend[arm] ?? 0) * (1 - k) - 8 * k;
        }
      } else pose.rot.body = (pose.rot.body ?? 0) + 24 * amount * k;
      break;
    }
    case 'duck': {
      // Down fast, the knees giving, back hunched and the head tucked, the forearms up over
      // it; held, and up again more slowly.
      const down = Math.min(0.4, DUCK.down / span);
      const up = Math.min(0.5, DUCK.up / span);
      const k = u < down ? easeOut(u / down) : u > 1 - up ? 1 - easeInOut((u - (1 - up)) / up) : 1;
      if (humanoid) {
        pose.dy += DUCK.drop * amount * k;
        pose.rot.torso = (pose.rot.torso ?? 0) + 30 * amount * k;
        pose.rot.head = (pose.rot.head ?? 0) + 18 * amount * k;
        pose.rot.armR = lerp(pose.rot.armR ?? 0, -150, k * amount);
        pose.bend.armR = lerp(pose.bend.armR ?? 0, -70, k * amount);
        pose.rot.armL = lerp(pose.rot.armL ?? 0, -140, k * amount);
        pose.bend.armL = lerp(pose.bend.armL ?? 0, -80, k * amount);
        plantFeet(rig, pose, ['legL', 'legR']);
      } else {
        pose.sy *= 1 - 0.3 * amount * k;
        pose.sx *= 1 + 0.1 * amount * k;
      }
      break;
    }
    case 'kneel': {
      // Down onto one knee (the back one, the front foot planted ahead, a hand on that
      // knee) or both, held, and up again.
      const ease = Math.min(0.3, 0.5 / Math.max(span, 0.5));
      const k = smoothHold(u, ease, ease);
      if (humanoid) kneel(rig, pose, k, how.knees ?? 1);
      else {
        pose.sy *= 1 - 0.18 * k;
        pose.sx *= 1 + 0.06 * k;
      }
      break;
    }
    case 'laugh': {
      // The head thrown back and the shoulders shaking with each "ha"; a chuckle (a small
      // amount) barely tips the head. The face laughs too (laughFace).
      const ease = Math.min(0.3, 0.3 / Math.max(span, 0.3));
      const k = smoothHold(u, ease, ease * 1.5);
      const ha = Math.abs(Math.sin(u * span * Math.PI * LAUGH_HZ));
      if (humanoid) {
        pose.rot.head = (pose.rot.head ?? 0) - (LAUGH_HEAD * amount + 4 * amount * ha) * k;
        pose.rot.torso = (pose.rot.torso ?? 0) - 8 * amount * k;
        nudge(pose, 'torso', 0, -4 * amount * ha * k);
        // The arms hang as the body leans back, the hands a little forward.
        for (const arm of ['armL', 'armR']) {
          pose.rot[arm] = (pose.rot[arm] ?? 0) + 8 * amount * k;
          pose.bend[arm] = (pose.bend[arm] ?? 0) - 15 * amount * k;
        }
      } else {
        // On four legs the head bobs; a simple body hops a little.
        const quad = rig.name === 'quadruped';
        const head = quad ? 'head' : 'body';
        pose.rot[head] = (pose.rot[head] ?? 0) - (10 * amount + 4 * ha) * k;
        if (quad) nudge(pose, 'head', 0, -4 * amount * ha * k);
        else pose.dy -= 4 * amount * ha * k;
      }
      break;
    }
    case 'pull': {
      // Both hands on `to` (else in front at the waist), hauling back on each jerk; freed,
      // a stagger back with what came loose in the near hand.
      const { k, haul, stagger } = pullBeats(u, span, how.count, how.free);
      if (humanoid) pullPose(rig, pose, to ?? pullAt(rig), k, haul, stagger, amount);
      else pose.dx -= 8 * amount * (0.6 + 0.4 * haul) * k + 8 * Math.sin(Math.PI * stagger);
      break;
    }
    case 'play': {
      // The instrument up before the chest in the far hand, the near hand on its strings,
      // sweeping across them a stroke at a time, the head bowed to it.
      const ease = Math.min(0.3, 0.6 / Math.max(span, 0.6));
      const k = settle(u, ease, ease);
      if (humanoid) playPose(rig, pose, k, u * span, how.strings ?? [0, -40]);
      else pose.rot.body = (pose.rot.body ?? 0) + 3 * k * Math.sin(u * span * TAU * PLAY.hz);
      break;
    }
    case 'aim':
      // Drawing a bow at `to`, else straight ahead, level.
      aimPose(rig, pose, to ?? [600, 132], u * span, span, loose, handOver);
      break;
    case 'strike': {
      // A blow: the holding arm winds up over the head, the elbow bent, the body leaning back;
      // then chops forward and down, straightening, the body following through. What the
      // hand carries swings with it: back over the shoulder, then forward onto the target.
      const { up, down } = strikeBeats(u);
      const near = armOf(rig, far);
      if (humanoid && far) pose.workFar = true;
      if (humanoid && to) {
        // At something (`to`): wound up as ever, then brought down so the hand stops short of
        // it by the length of what it swings, which turns to land its end there. Low down
        // (cloth on a washing stone) the body bends over to it.
        pose.rot[near] = (pose.rot[near] ?? 0) - 160 * up;
        pose.bend[near] = (pose.bend[near] ?? 0) - 35 * up;
        pose.rot.torso = (pose.rot.torso ?? 0) + 6 * up;
        pose.rot.head = (pose.rot.head ?? 0) + 3 * up - 5 * down;
        reachTo(rig, pose, strikeHand(rig, to, reach, far), down, 'knees', far);
        pose.wield = -55 * up + 105 * down;
        pose.hit = { at: to, k: down };
      } else if (humanoid) {
        pose.rot[near] = (pose.rot[near] ?? 0) - 160 * up - 60 * down;
        pose.bend[near] = (pose.bend[near] ?? 0) - 35 * up - 10 * down;
        pose.rot.torso = (pose.rot.torso ?? 0) + 6 * up - 8 * down;
        pose.rot.head = (pose.rot.head ?? 0) + 3 * up - 5 * down;
        pose.wield = -55 * up + 105 * down;
      } else {
        pose.rot.body = (pose.rot.body ?? 0) + 8 * up - 16 * down;
        pose.dx += 12 * down - 4 * up;
      }
      break;
    }
    case 'dig': {
      // Digging: bent forward, the tool up over the shoulder, down hard into the soil, drawn
      // back toward the feet; the blade's position is solved where the prop is placed.
      const { k, up, bite, pull } = digBeats(u, span);
      if (humanoid) {
        // Bent from the hips, the knees only given a little: more as the blow goes in and
        // the pull comes back, straighter with the tool up.
        const l = k * (0.55 - 0.25 * up + 0.2 * bite + 0.1 * pull);
        pose.rot.torso = (pose.rot.torso ?? 0) + 38 * l;
        pose.dy += 10 * l;
        plantFeet(rig, pose, ['legL', 'legR']);
        pose.rot.armR = (pose.rot.armR ?? 0) + k * (-28 - 132 * up + 18 * pull);
        pose.bend.armR = (pose.bend.armR ?? 0) + k * (-18 - 30 * up - 22 * pull);
        pose.rot.armL = (pose.rot.armL ?? 0) + k * (-34 - 70 * up + 12 * pull);
        pose.bend.armL = (pose.bend.armL ?? 0) + k * (-30 - 30 * up);
        // The head stays up off the chest, looking at the blade, as the back bends.
        pose.rot.head = (pose.rot.head ?? 0) - 14 * l + k * (4 - 4 * up);
        pose.wield = k * (-50 * up + 95 * (1 - up));
        pose.bite = k * bite;
      } else {
        pose.rot.body = (pose.rot.body ?? 0) + k * (6 * up - 12 * bite);
        pose.dx += k * (8 * bite - 3 * up);
      }
      break;
    }
    case 'swim': {
      // Treading water, struggling: the arms beat down in turn from up by the head, the legs
      // kick under, the body upright and still; other rigs rock a little from side to side.
      const { k, phi } = swimBeats(u, span);
      const s = Math.sin(phi);
      const c = Math.sin(phi + Math.PI);
      if (humanoid) {
        pose.rot.armR = lerp(pose.rot.armR ?? 0, -130 + 45 * s, k);
        pose.rot.armL = lerp(pose.rot.armL ?? 0, -130 + 45 * c, k);
        pose.bend.armR = lerp(pose.bend.armR ?? 0, -30 + 20 * s, k);
        pose.bend.armL = lerp(pose.bend.armL ?? 0, -30 + 20 * c, k);
        pose.rot.legR = (pose.rot.legR ?? 0) + k * 18 * s;
        pose.rot.legL = (pose.rot.legL ?? 0) + k * 18 * c;
        pose.rot.head = (pose.rot.head ?? 0) - 8 * k;
      } else pose.rot.body = (pose.rot.body ?? 0) + 6 * k * s;
      break;
    }
    case 'kick': {
      // The near leg draws back with the knee bent, snaps out straight, forward and up, holds
      // a beat and comes home; the arms fling out for balance. On top of a `lie` the same
      // swing lifts the foot up off the bed, the kick of someone lying on their back.
      const { draw, out } = kickBeats(u);
      if (humanoid) {
        pose.rot.legR = (pose.rot.legR ?? 0) + 18 * draw - 70 * out;
        pose.bend.legR = lerp(lerp(pose.bend.legR ?? 0, 70, draw), 0, Math.min(1, out));
        pose.rot.armL = (pose.rot.armL ?? 0) - 25 * out;
        pose.rot.armR = (pose.rot.armR ?? 0) + 20 * out;
      } else {
        pose.rot.body = (pose.rot.body ?? 0) + 6 * draw - 14 * out;
        pose.dx += 10 * out;
      }
      break;
    }
    case 'eat': {
      // The near hand to the mouth while the head bobs chewing (`chewing`), then back down;
      // with `to` (a plate) it takes the food up from there first.
      if (humanoid && to) {
        const { k, m, chew } = eatFromBeats(u, span);
        pose.rot.head = (pose.rot.head ?? 0) + 5 * m * k;
        const [x, y] = toRoot(rig, pose, 'head', EAT_AT);
        const mouth: Pt = [x + pose.dx, y + pose.dy];
        reachTo(rig, pose, [lerp(to[0], mouth[0], m), lerp(to[1], mouth[1], m)], k);
        pose.rot.head += 2.5 * chew;
        nudge(pose, 'head', 0, 1.5 * Math.max(0, chew));
        break;
      }
      const { k, chew } = eatBeats(u, span);
      if (humanoid) {
        pose.rot.head = (pose.rot.head ?? 0) + 5 * k;
        const [x, y] = toRoot(rig, pose, 'head', EAT_AT);
        reachTo(rig, pose, [x + pose.dx, y + pose.dy], k);
        pose.rot.head += 2.5 * chew;
        nudge(pose, 'head', 0, 1.5 * Math.max(0, chew));
      } else {
        // No hands: a few small pecks forward.
        const peck = Math.max(0, Math.sin(u * TAU * 3)) * settle(u, 0.1, 0.1);
        pose.rot.body = (pose.rot.body ?? 0) + 14 * peck;
        pose.dx += 5 * peck;
      }
      break;
    }
    case 'spin':
      // Wind back a little first, then round with a small overshoot.
      pose.spin =
        u < 0.2
          ? -18 * Math.sin((u / 0.2) * Math.PI * 0.5)
          : -18 + 378 * backOut((u - 0.2) / 0.8, 0.8);
      break;
    case 'sit':
      if (humanoid) {
        // The seat of the trousers, just under the hips, lands on the anchor (on the ground,
        // a long kurta's hem does: see seatDepth); the knees bend so the feet reach the floor
        // `seat` below, or the legs stretch out on the ground with the knees up a little.
        const k = easeInOut(u);
        const depth = seatDepth(rig, seat);
        const fall = rig.height - rig.parts.legR.pivot[1] - depth;
        for (const leg of ['legL', 'legR']) {
          // Folded for how high the hips are now: on the way down the feet stay on the floor.
          const [turn, bend] = foldLeg(
            rig,
            leg,
            fall * (1 - k) + depth + seat * k,
            20,
            -90 * (1 - k)
          );
          pose.rot[leg] = turn;
          pose.bend[leg] = bend;
        }
        // Hands come to rest on the thighs.
        pose.rot.armL = -10 * k;
        pose.rot.armR = -10 * k;
        for (const arm of ['armL', 'armR']) pose.bend[arm] = restBend(rig, arm) - 17 * k;
        // Standing, the feet are on the floor `seat` below the anchor; sat, the hips are on it.
        pose.dy += fall * k + seat * (1 - k);
        pose.rot.torso = 0;
        pose.posture = { name: seat > 0 ? 'sit' : 'floor', w: k, depth, seat, drop: fall };
        if (lapShows(rig, seat, depth)) {
          // Into the lap drawn sitting, the arms hang from its shoulders before they rest.
          moveShoulders(rig, pose, postureShown(k));
          restOnLap(rig, pose, k, depth);
        }
      }
      break;
    case 'lie': {
      // From sitting: the torso turns back about the hips onto the floor, head as on a
      // pillow, legs out. `u` is how far back (0 sitting, 1 lying).
      const l = easeInOut(u);
      if (humanoid) {
        // Lying back, the legs come out of the posture they were drawn sitting in.
        if (pose.posture) pose.posture.w *= 1 - l;
        pose.lying = l;
        pose.dy -= (BACK_DEPTH - seatDepth(rig, seat)) * l;
        pose.rot.torso = (pose.rot.torso ?? 0) - 90 * l;
        pose.rot.head = (pose.rot.head ?? 0) + 20 * l;
        pose.rot.armL = lerp(pose.rot.armL ?? 0, 2, l);
        pose.rot.armR = lerp(pose.rot.armR ?? 0, 4, l);
        pose.bend.armL = lerp(pose.bend.armL ?? 0, -6, l);
        pose.bend.armR = lerp(pose.bend.armR ?? 0, -6, l);
        for (const leg of ['legL', 'legR']) {
          const [turn, bend] = foldLeg(rig, leg, BACK_DEPTH, 5, 0);
          pose.rot[leg] = lerp(pose.rot[leg] ?? 0, turn, l);
          pose.bend[leg] = lerp(pose.bend[leg] ?? 0, bend, l);
        }
        // The shadow runs from the head, a whole torso behind the hips, to the feet.
        const hip = rig.parts.legR.pivot[1];
        pose.shadow = {
          dx: ((-hip + 0.85 * (rig.height - hip)) / 2) * l,
          scale: 1 + ((0.9 * rig.height) / rig.shadow - 1) * l,
        };
      } else {
        // Settle down, lower and wider.
        pose.sy *= 1 - 0.2 * l;
        pose.sx *= 1 + 0.12 * l;
      }
      break;
    }
    default:
      break;
  }
}

/**
 * The head's reaction to a change of emotion, as (tilt degrees, rise, stretch): surprise
 * and fear throw the head back and up, joy lifts it, sadness drops it, anger juts it down
 * and forward. Down and forward are positive tilts, as for a look.
 */
const TAKES: Record<Emotion, [number, number, number]> = {
  neutral: [3, 0, 0],
  happy: [-6, 5, 0.03],
  sad: [9, -3, -0.025],
  surprised: [-10, 8, 0.045],
  angry: [6, 2, 0.02],
  scared: [-8, 6, 0.04],
};

/** A take: a quick move into the reaction with a little overshoot, then easing back. */
export function applyTake(rig: Rig, pose: Pose, emotion: Emotion, u: number): void {
  const k = u < 0.25 ? backOut(u / 0.25, 1.6) : 1 - easeInOut((u - 0.25) / 0.75);
  const [tilt, rise, stretch] = TAKES[emotion];
  const head = rig.name === 'simple' ? 'body' : 'head';
  pose.rot[head] = (pose.rot[head] ?? 0) + tilt * k * (head === 'body' ? 0.5 : 1);
  if (head === 'head') nudge(pose, 'head', 0, -rise * k);
  pose.sy *= 1 + stretch * k;
  pose.sx *= 1 - stretch * 0.5 * k;
}

/** How far a blow throws someone, in rig units, and how far it leans them, degrees. */
const KNOCK = { shift: 14, lean: 7 };

/**
 * A blow landing: the whole body thrown `away` (-1 backward, 1 forward, in its own frame)
 * at once, leaning with it about the feet, then easing back to where it stood. The springs
 * see the jolt, so a tail or a dupatta flicks with it.
 */
export function applyKnock(rig: Rig, pose: Pose, away: 1 | -1, u: number): void {
  const k = u < 0.12 ? easeOut(u / 0.12) : 1 - easeInOut((u - 0.12) / 0.88);
  // Leaning back, the top goes the way it is thrown; rotate about the box centre, then put
  // the feet back where they were (as a climb's tilt does).
  const deg = away * KNOCK.lean * k;
  const a = (deg * Math.PI) / 180;
  pose.spin += deg;
  pose.dx += away * KNOCK.shift * k + (rig.height / 2) * Math.sin(a);
  pose.dy += (rig.height / 2) * (1 - Math.cos(a));
}

/** Choose a variant for a multi-variant part, with graceful fallback. */
export function pickVariant(
  variants: Record<string, string>,
  part: string,
  wanted: string[]
): string {
  for (const w of wanted) if (variants[w] !== undefined) return w;
  if (variants.default !== undefined) return 'default';
  // The back is only for when the character is seen from behind, a posture for that
  // posture, a view for that angle.
  const first = Object.keys(variants).find((k) => k !== 'back' && !isPosture(k) && !isView(k));
  return first ?? part;
}

/**
 * Where an emotion will not get the variant it prefers, in words the author can act on:
 * "angry: eyes → open (no 'angry')". Only parts with variants are reported.
 */
export function faceFallbacks(parts: Record<string, string | Record<string, string>>): string[] {
  const out: string[] = [];
  for (const [emotion, prefs] of Object.entries(EMOTION_FACE) as [
    Emotion,
    Record<string, string[]>,
  ][]) {
    for (const [name, wanted] of Object.entries(prefs)) {
      const part = parts[name];
      if (!part || typeof part === 'string') continue;
      const picked = pickVariant(part, name, wanted);
      if (picked !== wanted[0]) out.push(`${emotion}: ${name} → ${picked} (no '${wanted[0]}')`);
    }
  }
  return out;
}

interface FaceContext {
  emotion: Emotion;
  /** Explicit overrides from a `face` action. */
  overrides: Record<string, string>;
  talking: boolean;
  /** A voiced line's mouth, open or shut with its sound; else talking flaps on a rhythm. */
  mouth?: boolean;
  /** Absolute shot time, for blink and mouth-flap timing. */
  t: number;
  phase: number;
  /** Close the eyes now, whatever the blink cycle says (a take). */
  blink?: boolean;
  /** Seen from behind: every part with a `back` variant uses it. */
  back?: boolean;
}

/** Decide the variant of every multi-variant part. */
export function resolveFace(
  parts: Record<string, string | Record<string, string>>,
  ctx: FaceContext
): Record<string, string> {
  const out: Record<string, string> = {};
  const prefs = EMOTION_FACE[ctx.emotion];
  for (const [name, part] of Object.entries(parts)) {
    if (typeof part === 'string') continue;
    let wanted: string[] = [];
    if (ctx.back && part.back !== undefined) {
      out[name] = 'back';
      continue;
    }
    if (ctx.overrides[name]) wanted = [ctx.overrides[name]];
    else if (prefs[name]) wanted = [...prefs[name]];

    if (name === 'mouth' && ctx.talking && !ctx.overrides.mouth) {
      const flap =
        ctx.mouth ?? Math.sin(ctx.t * TAU * 4.1) + 0.6 * Math.sin(ctx.t * TAU * 6.7) > 0.15;
      if (flap) wanted = ['open', ...wanted];
    }
    if (name === 'eyes' && !ctx.overrides.eyes) {
      const cycle = 3.4 + ctx.phase * 1.5;
      const at = ctx.t + ctx.phase * cycle;
      const inCycle = at % cycle;
      // Now and then (a fixed choice per cycle, so frames agree) a second quick blink.
      const twice = hash01(`${ctx.phase}:${Math.floor(at / cycle)}`) < 0.3;
      if (ctx.blink || inCycle < 0.13 || (twice && inCycle > 0.3 && inCycle < 0.41))
        wanted = ['closed', ...wanted];
    }
    out[name] = pickVariant(part, name, wanted);
  }
  return out;
}
