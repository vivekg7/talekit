import { linkAngles, linkFor, rotate, type Link } from './chain.js';
import { clamp01, easeInOut, easeOut, hash01, lerp } from './easing.js';
import { bendCloth } from './cloth.js';
import {
  bodyWidth,
  clothAnchor,
  footPoint,
  partOffset,
  plantFeet,
  swingOf,
  toRoot,
  type Pt,
} from './gait.js';
import {
  AMOUNT,
  applyKnock,
  applyTake,
  applyVerb,
  basePose,
  chewing,
  climbTilt,
  drawsViews,
  emptyPose,
  faceView,
  otherArmOf,
  inView,
  isPosture,
  laughFace,
  leanForward,
  holdArmOf,
  moveShoulders,
  NOCKED_DOWN,
  pickVariant,
  postureShown,
  propUp,
  quadrupedTurn,
  resolveFace,
  restBend,
  sitAstride,
  SOIL_TIME,
  wrap180,
  type Pose,
  type Posture,
} from './motion.js';
import { drawingOf, otherHandBehind, rigPart, rigOf, type Rig } from './rigs.js';
import { DEFAULT_LINE_COLOR, limbWidth, OUTLINE_PX, outlineFor } from './outline.js';
import { DAYLIGHT, shadePart, silhouette, type Light } from './shade.js';
import { endBody, endOf, endPhase, endSquash } from './ends.js';
import { applyColors, n, spanAt, splitFingers, topLevelPieces, verticalExtent } from './svg.js';
import { drapeSkirt } from './skirt.js';
import { bendArm, bendTorso } from './skin.js';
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
  if (actor.astride && actor.sit > 0) sitAstride(rig, pose, actor.sit, actor.astride.lean);
  else if (sat || climbs) applyVerb(rig, pose, 'sit', actor.sit, seat);
  if (sat && actor.perched) pose.dy -= seat * (1 - easeInOut(actor.sit));
  if (actor.lie > 0) applyVerb(rig, pose, 'lie', actor.lie, seat);
  if (actor.lie > 0 && actor.propped) propUp(rig, pose, actor.propped, actor.lie);
  // The body brought to the height a drawn posture puts it at before any verb reaches from
  // it: after, a hand sent to a spot is off by however far the drawing moved the shoulder.
  // A kneel (a verb) and a drawing lying are placed last instead, where the body has got to.
  if (seenFromBehind(rig, actor)) pose.back = true;
  const holds =
    actor.holding && rig.name === 'humanoid'
      ? actor.hands
        ? [
            ...(actor.hands.near ? [holdArmOf(rig)] : []),
            ...(actor.hands.far ? [otherArmOf(rig)] : []),
          ]
        : [holdArmOf(rig)]
      : [];
  // An arm drawn sitting is shown as drawn, which can't hold anything or go anywhere: while
  // its hand is busy the rig's arm is posed instead.
  const busy = handsBusy(rig, actor, loco, holds);
  sitPosture(actor.character, rig, pose, actor.face, busy);
  // Carrying: the arm that holds hangs a little forward and swings less, under the weight;
  // sat, it rests where the sit put it, what it holds in the lap. Climbing, both hands are
  // on the rungs and what the near one holds goes up with it.
  if (loco !== 'climb') {
    const sat = actor.sit > 0 ? easeInOut(actor.sit) : 0;
    for (const arm of holds) {
      pose.rot[arm] = lerp(0.35 * (pose.rot[arm] ?? 0) - 12, pose.rot[arm] ?? 0, sat);
      pose.bend[arm] = lerp(restBend(rig, arm) - 12, pose.bend[arm] ?? 0, sat);
    }
  }
  // Bowed forward after the carrying arm is settled, so it hangs from the leaned shoulder
  // as the free one does rather than being swung forward with the back.
  if (actor.lean && (loco === 'walk' || loco === 'run')) leanForward(rig, pose, actor.lean);
  const head = rig.name === 'simple' ? 'body' : 'head';
  if (actor.look) pose.rot[head] = (pose.rot[head] ?? 0) + actor.look;
  if (actor.take) applyTake(rig, pose, actor.take.emotion, actor.take.u);
  if (actor.knock) applyKnock(rig, pose, actor.knock.away, actor.knock.u);
  if (actor.tug) tugged(rig, pose, actor, actor.tug);
  for (const v of actor.verbs)
    applyVerb(rig, pose, v.verb, v.u, 0, v.to, v.span, v.loose, v.handOver, v.reach, v);
  // Hopping up onto a mount or springing off it: the legs straddle it as far as it is sat.
  if (actor.astride && actor.sit > 0 && actor.verbs.some((v) => v.verb === 'jump'))
    sitAstride(rig, pose, actor.sit, 0, true);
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
  if (rig.turn && actor.view < 0 && !pose.back) pose.yaw += (2 - pose.yaw) * 2 * -actor.view;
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
  if (!actor.caught?.some((c) => c.part === 'tail')) keepOffFloor(rig, pose, 'tail');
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
  if (!pose.back) {
    pose.view = faceView(actor.character.parts, pose.yaw);
    if (pose.view) inView(actor.character.parts, pose.face, pose.view);
  }
  // An arm drawn in a pose of its own is held as drawn, unless a verb takes its hand.
  holdDrawnArms(actor.character, pose, handsBusy(rig, actor, loco));
  beatWings(
    actor.character,
    pose,
    loco === 'fly',
    (actor.locoT * WINGBEAT.hz + actor.phase) % 1,
    actor.face
  );
  if (!pose.posed) takePosture(actor.character, rig, pose, actor.face, busy);
  // Last, once the body is where it will be drawn: what was let go of swinging back, and
  // the parts caught at a point bent to keep their tips there.
  for (const f of actor.freed ?? []) swingBack(rig, pose, f);
  for (const c of actor.caught ?? []) {
    const tip = partTip(actor.character, c.part);
    if (tip) catchPart(rig, pose, c.part, tip, sceneToBox(actor, pose, c), c.w);
  }
  return pose;
}

/** How far a tug leans a person toward who pulls (degrees) and moves anything (box units), at its hardest. */
const TUG = { lean: 10, shift: 8 };

/**
 * Pulled on by someone (`ActorState.tug`): a person leans toward the puller, the feet kept
 * where they stand (sat, from the hips only); anything else gives a little toward them.
 */
function tugged(rig: Rig, pose: Pose, actor: ActorState, tug: { k: number; x: number; y: number }) {
  const ox = tug.x * sideOf(actor);
  if (rig.name === 'humanoid') {
    pose.rot.torso = (pose.rot.torso ?? 0) + ox * TUG.lean * tug.k;
    if (actor.sit > 0) return;
    pose.dx += ox * TUG.shift * tug.k;
    plantFeet(rig, pose, ['legL', 'legR']);
    return;
  }
  pose.dx += ox * TUG.shift * tug.k;
  pose.dy += tug.y * TUG.shift * tug.k;
  if (rig.name === 'quadruped') plantFeet(rig, pose, rig.feet);
}

/** The far end of a part, in its own coordinates: its last link's, or the furthest point drawn from its pivot. */
const TIPS = new WeakMap<Character, Map<string, Pt | undefined>>();
export function partTip(character: Character, part: string): Pt | undefined {
  const rig = rigOf(character);
  const link = rig.links?.[part];
  if (link) return link.tip;
  let known = TIPS.get(character);
  if (!known) TIPS.set(character, (known = new Map()));
  if (!known.has(part)) {
    const drawn = character.parts[part];
    const svg = typeof drawn === 'string' ? drawn : drawn ? (Object.values(drawn)[0] ?? '') : '';
    known.set(part, svg ? linkFor(svg, rigPart(rig, part).pivot, 2)?.tip : undefined);
  }
  return known.get(part);
}

/** Where a part's tip (`partTip`) is in the scene, as posed. */
export function tipPoint(
  actor: ActorState,
  pose: Pose,
  part: string
): { x: number; y: number } | undefined {
  const tip = partTip(actor.character, part);
  return tip && boxToScene(actor, pose, toRoot(rigOf(actor.character), pose, part, tip));
}

const RAD = Math.PI / 180;

/** How far a caught part's whole swing and its curl may go, and each link past them, degrees. */
const CATCH_LIMIT = { swing: 170, curl: 150, link: 80 };
/** Steps of each solve, and how near its tip counts as there (box units). */
const CATCH_STEPS = 24;
const CATCH_NEAR = 0.5;

/**
 * Bend a part so that its tip (`tip`, in its own coordinates) is at `to` (in the frame
 * toRoot gives, before the body offset), `w` of the way. First as a tail moves: a swing
 * shared out along the links as a spring's is (`Link.shares`) and a curl that grows from
 * none at the root to the most at the tip, solved together (damped least squares), so the
 * shape stays a smooth curve and the root, stiffest, bends least. Whatever is still missing
 * (the drawing's own curl in the way, or out of reach) is taken up link by link from the tip
 * back (cyclic coordinate descent), each kept near the curve; out of reach, the part ends up
 * pointing straight at `to`. A part with no links turns whole. What the pose had turned it
 * by (a wag, keeping it off the floor) gives way to the catch. Returns the turn this adds to
 * each link, root first, from how the pose had it.
 */
export function catchPart(rig: Rig, pose: Pose, part: string, tip: Pt, to: Pt, w = 1): number[] {
  const link = rig.links?.[part];
  const joints: Pt[] = [rigPart(rig, part).pivot, ...(link?.joints ?? [])];
  const end = link?.tip ?? tip;
  const n = joints.length;
  // Solved as each link's whole turn (`add`), from straight as drawn.
  const was = link ? linkAngles(link, pose, part) : [pose.rot[part] ?? 0];
  let add: number[] = new Array(n).fill(0);
  const put = (k = 1) => {
    const turns = add.map((d, i) => was[i] + (d - was[i]) * k);
    if (link) {
      pose.rot[part] = 0;
      (pose.curl ??= {})[part] = turns;
    } else pose.rot[part] = turns[0];
  };
  const gap = (): Pt => {
    const [ex, ey] = toRoot(rig, pose, part, end);
    return [ex - to[0], ey - to[1]];
  };
  const miss = () => Math.hypot(...gap());
  // The curve: add[i] = share[i]·swing + (i / (n-1))·curl.
  const shares = link?.shares ?? [1];
  const curve = ([swing, curl]: number[]) =>
    shares.map((sh, i) => sh * swing + (n > 1 ? (curl * i) / (n - 1) : 0));
  const at = (x: number[]): Pt => {
    add = curve(x);
    put();
    return gap();
  };
  let x = [0, 0];
  const unknowns = n > 1 ? 2 : 1;
  const clampX = ([swing, curl]: number[]) => [
    Math.max(-CATCH_LIMIT.swing, Math.min(CATCH_LIMIT.swing, swing)),
    Math.max(-CATCH_LIMIT.curl, Math.min(CATCH_LIMIT.curl, curl)),
  ];
  let f = at(x);
  let damp = 1e-3;
  for (let step = 0; step < CATCH_STEPS && Math.hypot(...f) > CATCH_NEAR; step++) {
    // The tip's motion per degree of each, and a damped Gauss-Newton step, taken only if
    // it brings the tip nearer (else damped harder and tried again).
    const J = [0, 1].slice(0, unknowns).map((j) => {
      const y = [...x];
      y[j] += 0.5;
      const g = at(y);
      return [(g[0] - f[0]) / 0.5, (g[1] - f[1]) / 0.5];
    });
    const [a, b] = J[0];
    const [c, d] = J[1] ?? [0, 0];
    const g1 = a * f[0] + b * f[1];
    const g2 = c * f[0] + d * f[1];
    const scale = a * a + b * b + c * c + d * d + 1e-9;
    let moved = false;
    for (let tries = 0; tries < 6 && !moved; tries++, damp *= 10) {
      const lambda = damp * scale;
      const h11 = a * a + b * b + lambda;
      const h12 = a * c + b * d;
      const h22 = c * c + d * d + lambda;
      const det = h11 * h22 - h12 * h12;
      const dx = unknowns === 1 ? -g1 / h11 : -(h22 * g1 - h12 * g2) / det;
      const dy = unknowns === 1 ? 0 : -(h11 * g2 - h12 * g1) / det;
      const len = Math.hypot(dx, dy);
      const k = len > 30 ? 30 / len : 1;
      const y = clampX([x[0] + dx * k, x[1] + dy * k]);
      const g = at(y);
      if (Math.hypot(...g) < Math.hypot(...f)) {
        [x, f, moved] = [y, g, true];
        damp = Math.max(1e-6, damp / 100);
      }
    }
    if (!moved) break;
  }
  at(x);
  const smooth = [...add];
  for (let step = 0; step < CATCH_STEPS && miss() > CATCH_NEAR; step++)
    for (let i = n - 1; i >= 0; i--) {
      const [jx, jy] = toRoot(rig, pose, part, joints[i]);
      const [ex, ey] = toRoot(rig, pose, part, end);
      const turn = wrap180(
        (Math.atan2(to[1] - jy, to[0] - jx) - Math.atan2(ey - jy, ex - jx)) / RAD
      );
      const lim = i === 0 ? CATCH_LIMIT.swing : CATCH_LIMIT.link;
      add[i] = Math.max(smooth[i] - lim, Math.min(smooth[i] + lim, add[i] + turn * 0.5));
      put();
    }
  const k = Math.min(1, w);
  if (k < 1) put(k);
  return add.map((d, i) => (d - was[i]) * k);
}

/** The turn per link (`catchPart`) the catch on `part` gives `actor` at t, with nothing else caught bent. */
export function catchTurns(actor: ActorState, t: number, part: string): number[] | undefined {
  const c = actor.caught?.find((x) => x.part === part);
  const tip = partTip(actor.character, part);
  if (!c || !tip) return undefined;
  const pose = poseFor({ ...actor, caught: actor.caught!.filter((x) => x !== c) }, t);
  return catchPart(rigOf(actor.character), pose, part, tip, sceneToBox(actor, pose, c), c.w);
}

/**
 * How far the point a part is caught at (`catch`) lies from the part's root, as a share of
 * the part's length along its links: well under 1, the part has to fold up on itself to
 * reach it.
 */
export function catchSpan(actor: ActorState, pose: Pose, part: string): number | undefined {
  const c = actor.caught?.find((x) => x.part === part);
  const rig = rigOf(actor.character);
  const link = rig.links?.[part];
  if (!c || !link) return undefined;
  const pts = [rigPart(rig, part).pivot, ...link.joints, link.tip];
  let length = 0;
  for (let i = 1; i < pts.length; i++)
    length += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const [rx, ry] = toRoot(rig, pose, part, pts[0]);
  const [tx, ty] = sceneToBox(actor, pose, c);
  return length > 0 ? Math.hypot(tx - rx, ty - ry) / length : undefined;
}

/** A let-go part's swing, as a spring's (springs.ts): how often, and how soon it dies away. */
const SWING = { hz: 2.2, damping: 0.24 };
/** Seconds after being let go that a part has swung back to rest. */
export const SWING_TIME = 1.6;

/** The bend a catch gave a part, swinging out about its rest after it is let go. */
function swingBack(rig: Rig, pose: Pose, f: { part: string; age: number; turns: number[] }) {
  const w = 2 * Math.PI * SWING.hz;
  const k =
    Math.exp(-SWING.damping * w * f.age) * Math.cos(w * Math.sqrt(1 - SWING.damping ** 2) * f.age);
  if (rig.links?.[f.part]) {
    const curl = (pose.curl ??= {})[f.part] ?? [];
    pose.curl[f.part] = f.turns.map((d, i) => (curl[i] ?? 0) + d * k);
  } else pose.rot[f.part] = (pose.rot[f.part] ?? 0) + (f.turns[0] ?? 0) * k;
}

/**
 * Parts with a variant for the posture the body is settling into (`Pose.posture`) take over
 * from the bent limbs as it gets there: drawn as they are, unturned and unbent, the body
 * brought to the height they imply. Sat on the ground, their lowest point is on the floor.
 * On a seat the hips stay on it, so `sit` shows only on a seat about as high as it is drawn
 * on (a little higher, the feet dangle); on a lower one (a ledge, a step) the person sits
 * cross-legged on it in `floor`, its lowest point on the seat. Not from behind, and not
 * where a `face` action names the part.
 */
export function takePosture(
  character: Character,
  rig: Rig,
  pose: Pose,
  overrides: Record<string, string> = {},
  busy: ReadonlySet<string> = new Set()
): void {
  if (!lieDown(character, rig, pose, overrides)) sitPosture(character, rig, pose, overrides, busy);
}

/**
 * The parts swapped for their drawing in a posture: every part drawn in it, but those a
 * `face` action names and the `busy` arms (posed by the rig, since a verb takes the hand).
 */
export function postureParts(
  character: Character,
  variant: Posture,
  overrides: Record<string, string> = {},
  busy: ReadonlySet<string> = new Set()
): string[] {
  return Object.entries(character.parts)
    .filter(
      ([name, part]) =>
        typeof part !== 'string' &&
        part[variant] !== undefined &&
        !overrides[name] &&
        !busy.has(name)
    )
    .map(([name]) => name);
}

/**
 * `takePosture` for sitting: the parts drawn sat take over, the body at their height, all
 * but the `busy` ones (an arm whose hand holds something or is taken somewhere).
 */
function sitPosture(
  character: Character,
  rig: Rig,
  pose: Pose,
  overrides: Record<string, string>,
  busy: ReadonlySet<string> = new Set()
): void {
  const p = pose.posture;
  // Seen from behind, or with no drawing taking over, the arms hang from the rig's shoulders.
  moveShoulders(rig, pose, 0);
  if (!p || pose.back || !rig.parts.legR) return;
  const drawn = (variant: Posture) => {
    const names = postureParts(character, variant, overrides, busy);
    let bottom = -Infinity;
    for (const name of names) {
      const part = character.parts[name] as Record<string, string>;
      for (const piece of topLevelPieces(part[variant])) {
        const e = verticalExtent(piece);
        if (e) bottom = Math.max(bottom, e[1]);
      }
    }
    return names.length && Number.isFinite(bottom) ? { names, bottom } : undefined;
  };
  let variant: Posture = p.name;
  let got = drawn(variant);
  if (p.name === 'sit') {
    // The seat height the drawing sits on, or with none the knee's height off the floor.
    const fits = got ? got.bottom - rig.parts.legR.pivot[1] - p.depth : undefined;
    const knee = rig.bends.legR?.[1] ?? rig.height;
    const low = fits ?? rig.height - knee;
    // Drawn facing out, the knees come toward the viewer and the feet stand in front of the
    // seat, lower in the picture by up to a thigh. With no `floor`, `sit` takes a seat that
    // much lower: bent under the cloth instead, the lap goes side-on below a body that isn't.
    const near = fits !== undefined && p.seat >= fits - (knee - rig.parts.legR.pivot[1]);
    if (p.seat < 0.9 * low) {
      const floor = drawn('floor');
      if (floor || !near) [variant, got] = ['floor', floor];
    } else if (fits === undefined || p.seat > 1.5 * fits) return;
  }
  if (!got) return;
  const f = postureShown(p.w);
  if (!f) return;
  if (variant === 'floor') pose.dy += (rig.height - got.bottom - p.drop) * f;
  if (variant === 'sit') moveShoulders(rig, pose, f, got.names);
  pose.posed = { parts: got.names, variant, f };
}

/**
 * Lying back (`Pose.lying`), a person whose torso is drawn in `lie` becomes that drawing as
 * they get down: the whole person, every other part fading out. It is drawn with its hips
 * over the box's middle, so it is moved (`posed.at`) to lie where the body turned onto its
 * back has its hips, its lowest point on the floor (or the bed); the body itself stays put,
 * so a hand held to a shoulder or a bubble finds it there. `lie.closed`, if drawn, once a
 * `face` shuts the eyes; `lie.propped` (and `lie.propped.closed`), if drawn, from halfway up
 * as the head and shoulders are raised (`Pose.propped`). False when there is no such drawing or it has not started to show.
 */
function lieDown(
  character: Character,
  rig: Rig,
  pose: Pose,
  overrides: Record<string, string>
): boolean {
  const torso = character.parts.torso;
  if (!pose.lying || pose.back || typeof torso !== 'object' || torso.lie === undefined)
    return false;
  const f = postureShown(pose.lying);
  if (!f) return false;
  const up = (pose.propped ?? 0) >= 0.5 && torso['lie.propped'] !== undefined;
  const open: Posture = up ? 'lie.propped' : 'lie';
  const shut: Posture = up ? 'lie.propped.closed' : 'lie.closed';
  const variant = overrides.eyes === 'closed' && torso[shut] !== undefined ? shut : open;
  let bottom = -Infinity;
  for (const piece of topLevelPieces(torso[variant])) {
    const e = verticalExtent(piece);
    if (e) bottom = Math.max(bottom, e[1]);
  }
  if (!Number.isFinite(bottom) || !rig.parts.legR) return false;
  const [hx] = toRoot(rig, pose, 'torso', rig.parts.legR.pivot);
  const at: [number, number] = [hx - rig.width / 2, rig.height - bottom - pose.dy];
  pose.posed = { parts: ['torso'], variant, f, whole: true, at };
  return true;
}

/**
 * The arms whose hands are taken: by a verb (`HAND_VERBS` the near one, or the far one it
 * names; `TWO_HANDS` both), by climbing, and `holds` (the arms that carry something).
 */
function handsBusy(rig: Rig, actor: ActorState, loco: string, holds: string[] = []): Set<string> {
  // An arm drawn sitting that says where its hand is (`Character.hands`) holds as drawn.
  const drawnHand = (arm: string) =>
    Object.keys(actor.character.hands?.[arm] ?? {}).some(isPosture);
  const busy = new Set<string>(
    loco === 'climb' ? ['armL', 'armR'] : holds.filter((arm) => !drawnHand(arm))
  );
  for (const v of actor.verbs)
    if (TWO_HANDS.has(v.verb)) ['armL', 'armR'].forEach((arm) => busy.add(arm));
    else if (HAND_VERBS.has(v.verb)) busy.add(v.far ? otherArmOf(rig) : holdArmOf(rig));
  return busy;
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
const TWO_HANDS: ReadonlySet<Verb> = new Set<Verb>(['aim', 'swim', 'dig', 'pull', 'play']);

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
function turnPart(rig: Rig, pose: Pose, name: string, drawn: boolean): string {
  const turn = rig.turn;
  if (!turn) return '';
  const narrow = (k: number, dx = 0) =>
    k === 1 && !dx ? '' : `translate(${n(turn.centre * (1 - k) + dx)} 0) scale(${n(k)} 1)`;
  if (turn.body.includes(name)) return narrow(bodyWidth(rig, pose));
  // Cloth on the body narrows with it about its knot, which its offset steps in to where
  // the narrowed torso has it (gait.ts `clothAnchor`).
  if (clothAnchor(rig, name) !== undefined) {
    const k = bodyWidth(rig, pose);
    return k === 1
      ? ''
      : `translate(${n(rigPart(rig, name).pivot[0] * (1 - k))} 0) scale(${n(k)} 1)`;
  }
  // A face drawn at each angle is already where that drawing has it.
  if (!turn.parts.includes(name) || drawn) return '';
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

/** Most degrees a bent limb turns between the copies drawn round the outside of its joint. */
const JOINT_STEP = 10;
/** Units each copy reaches back over the one before, so no hairline shows between them. */
const JOINT_LAP = 0.8;
/** How far the lower half's disc round the joint reaches, of the way to the limb's edge. */
const JOINT_CORE = 0.75;

/**
 * A limb bent at the knee or elbow: cut across the joint, the lower half turned by `bend`.
 * On the inside of the bend the halves overlap; on the outside they open a wedge, which is
 * filled by copies of the limb turned part way, each clipped to its slice of the wedge: the
 * limb's own edges meet slice to slice, so whatever line the art draws along them goes
 * round the joint unbroken. Both outlines go down before either fill, so no line crosses
 * where the halves overlap. A `round` joint (the waist) is instead two halves, each with a
 * disc round the joint as wide as the part is drawn there: a body is wide, and swept round
 * its slanting sides and the detail across them show as teeth and fans.
 */
function bentLimb(
  id: string,
  joint: [number, number],
  bend: number,
  svg: string,
  under: string,
  line: number,
  shade: (frag: string, extra?: number) => string,
  draw: 'all' | 'lines' | 'fills' = 'all',
  round = false,
  fore?: { share: [number, number]; hip: number }
): string {
  const [kx, ky] = joint;
  // Foreshortened (`Pose.fore`): the upper half closes toward the hip, the lower toward the
  // knee, and then goes up with the knee.
  const [upper, lower] = fore?.share ?? [1, 1];
  const rise = fore ? (ky - fore.hip) * (1 - upper) : 0;
  const thigh =
    upper === 1 ? '' : `translate(0 ${n(fore!.hip * (1 - upper))}) scale(1 ${n(upper)})`;
  const shin = lower === 1 ? '' : `translate(0 ${n(ky * (1 - lower))}) scale(1 ${n(lower)})`;
  const wrap = (tf: string, inner: string) => (tf ? `<g transform='${tf}'>${inner}</g>` : inner);
  const steps = round ? 1 : Math.max(1, Math.ceil(Math.abs(bend) / JOINT_STEP));
  const step = bend / steps;
  // Which way the wedge opens from the joint, in degrees as `rotate` turns.
  const out = bend > 0 ? 0 : 180;
  // How far a drawing reaches from the joint along the cut, inside and outside the bend.
  const reach = (frag: string): [number, number] => {
    const span = spanAt(frag, ky, kx);
    if (!span) return [0, 0];
    return bend > 0 ? [kx - span[0], span[1] - kx] : [span[1] - kx, kx - span[0]];
  };
  const at = (deg: number, r: number, [dx, dy] = [0, 0]) =>
    `${n(kx + dx + r * Math.cos(deg * RAD))} ${n(ky + dy + r * Math.sin(deg * RAD))}`;
  // The sweep round the joint from one ray to another, as one path: shapes in a clip that
  // only meet along an edge leave a seam there. With `lap` it reaches back over the copy
  // before, out to the drawing's edge: past it, the lap would stick out of the corner there.
  const fan = (from: number, to: number, lap = 0) => {
    const back = (from - Math.sign(step) * 90) * RAD;
    const d: [number, number] = [JOINT_LAP * Math.cos(back), JOINT_LAP * Math.sin(back)];
    let path = `M${kx} ${ky}`;
    if (lap > 0) path += ` L${at(0, 0, d)} L${at(from, lap, d)} L${at(from, lap)}`;
    const m = Math.ceil(Math.abs(to - from) / 60);
    for (let i = 0; i <= m; i++) path += ` L${at(from + ((to - from) * i) / m, 3000)}`;
    return `<path d='${path} Z'/>`;
  };
  const [inside, outside] = reach(svg);
  // Detail drawn across the joint (a crease) would show cut in two, half of it turned: the
  // lower half, drawn last, lays its own over it in a disc kept inside the limb.
  const core = JOINT_CORE * Math.min(inside, outside);
  // Copy k is turned k steps; its slice, in its own frame, is the half step either side of
  // the cut. The upper half also keeps all above the cut, round to the inside of the bend,
  // and the lower all below it.
  const s = Math.sign(step);
  const disc = (r: number) => `<circle cx='${kx}' cy='${ky}' r='${n(r)}'/>`;
  const clip = (name: string, k: number, lap: number, pad: number) =>
    `<clipPath id='${id}-${name}'>` +
    (round
      ? (k === 0
          ? `<rect x='-1000' y='-1000' width='3000' height='${ky + 1000}'/>`
          : `<rect x='-1000' y='${ky}' width='3000' height='2000'/>`) +
        disc(jointRadius(svg, joint) + pad)
      : k === 0
        ? fan(out + 180 * s, out + 360 * s + step / 2)
        : fan(out - step / 2, k === steps ? out + 180 * s : out + step / 2, lap) +
          (k === steps && core > 0 ? disc(core) : '')) +
    `</clipPath>`;
  // A shape wholly below the joint (a paw, a shoe) stays out of the upper half, and one
  // wholly above it out of the lower: a slice of the wedge would otherwise catch its edge
  // and draw that sliver turned too little, a spike beside the knee. The copies between
  // keep only what crosses the cut, less line work across it (a crease): each would draw
  // its own stretch of the line, a fan of short strokes.
  const lineWork = (p: string) =>
    /\bfill='none'/.test(p) &&
    Number(p.match(/\bstroke-width='([\d.]+)'/)?.[1] ?? 1) < (inside + outside) / 2;
  const side = (frag: string, upper: boolean, lower: boolean) =>
    topLevelPieces(frag)
      .filter((p) => {
        const e = verticalExtent(p);
        return !e || ((!upper || e[0] < ky) && (!lower || e[1] > ky));
      })
      .join('');
  const piece = (k: number, frag: string) =>
    k === 0
      ? side(frag, true, false)
      : k === steps
        ? side(frag, false, true)
        : topLevelPieces(side(frag, true, true))
            .filter((p) => !lineWork(p))
            .join('');
  const copies = (key: string, frag: string, shaded: boolean, pad = 0) => {
    const lap = reach(frag)[1];
    let defs = '';
    let body = '';
    for (let k = 0; k <= steps; k++) {
      const inner = piece(k, frag);
      if (!inner) continue;
      const name = k === 0 ? `u${key}` : k === steps ? `l${key}` : `${k}${key}`;
      defs += clip(name, k, lap, pad);
      // Each copy is shaded as it lies, turned with it.
      // A shin shortens inside its slice, which keeps to the joint's wedge.
      const drawn = `${inner}${shaded ? shade(inner, k * step) : ''}`;
      const g = `<g clip-path='url(#${id}-${name})'>${k ? wrap(shin, drawn) : drawn}</g>`;
      const up = rise ? `translate(0 ${n(-rise)}) ` : '';
      body += k
        ? `<g transform='${up}rotate(${n(k * step)} ${kx} ${ky})'>${g}</g>`
        : wrap(thigh, g);
    }
    return `<defs>${defs}</defs>${body}`;
  };
  const lines = under ? copies('l', under, false, line) : '';
  if (draw === 'lines') return lines;
  const fills = copies('f', svg, true);
  if (draw === 'fills') return fills;
  return lines + fills;
}

/** Whether a part is bent point by point (skin.ts): a person's torso and arms. */
export function skins(rig: Rig, name: string): boolean {
  if (rig.name !== 'humanoid') return false;
  return name === 'torso' || ((name === 'armL' || name === 'armR') && name in rig.bends);
}

/**
 * The shading of an arm bent point by point: each side of the line that halves the elbow's
 * angle shaded as the bone there lies, the upper arm as the arm turns, the forearm turned
 * by the bend as well, as a limb cut at the joint is (`bentLimb`).
 */
function skinShade(
  id: string,
  rig: Rig,
  name: string,
  [kx, ky]: [number, number],
  bend: number,
  frag: string,
  shade: (frag: string, extra?: number) => string
): string {
  const [px, py] = rigPart(rig, name).pivot;
  const len = Math.hypot(px - kx, py - ky) || 1;
  const up: Pt = [(px - kx) / len, (py - ky) / len];
  const r = (bend * Math.PI) / 180;
  const fore: Pt = [
    -up[0] * Math.cos(r) + up[1] * Math.sin(r),
    -up[0] * Math.sin(r) - up[1] * Math.cos(r),
  ];
  const deg = (Math.atan2(up[1] - fore[1], up[0] - fore[0]) * 180) / Math.PI;
  const far = 4000;
  const half = (key: string, x: number) =>
    `<clipPath id='${id}-${key}'><rect x='${x}' y='${-far}' width='${far}' height='${2 * far}' ` +
    `transform='translate(${kx} ${ky}) rotate(${n(deg)})'/></clipPath>`;
  const turn = (b: number, inner: string) =>
    `<g transform='rotate(${n(b)} ${kx} ${ky})'>${inner}</g>`;
  const upper = shade(frag);
  const lower = shade(turn(-bend, frag), bend);
  if (!upper && !lower) return '';
  return (
    `<defs>${half('u', 0)}${half('l', -far)}</defs>` +
    `<g clip-path='url(#${id}-u)'>${upper}</g>` +
    `<g clip-path='url(#${id}-l)'>${turn(bend, lower)}</g>`
  );
}

/**
 * A part that bends along its length (`Rig.links`): drawn once per link, cut square at its
 * joints and turned by the links up to its own, with a disc round each joint; outlines go
 * down before fills, as for `bentLimb`.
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
  // A looping part: each link clipped to the stretch of the box nearest it, and round its
  // joints (chain.ts `Link.loop`), not by the cuts square to it.
  const region = (key: string, k: number, pad: number) => {
    const disc = (i: number) => {
      const [jx, jy] = link.joints[i];
      return `<circle cx='${n(jx)}' cy='${n(jy)}' r='${n(link.radii[i] + 1.5 + pad)}'/>`;
    };
    return (
      `<clipPath id='${id}-${key}'><path d='${link.loop!.regions[k]}'/>` +
      `${k > 0 ? disc(k - 1) : ''}${k < links - 1 ? disc(k) : ''}</clipPath>`
    );
  };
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
      if (link.loop) {
        defs += region(`${kind}${k}r`, k, pad);
        g = `<g clip-path='url(#${id}-${kind}${k}r)'>${g}</g>`;
      } else if (k < links - 1) {
        defs += clip(`${kind}${k}b`, k, false, pad);
        g = `<g clip-path='url(#${id}-${kind}${k}b)'>${g}</g>`;
      }
      if (k > 0 && !link.loop) {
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

/** Turned more than half way into the screen: drawn from behind (`Pose.back`). */
const seenFromBehind = (rig: Rig, actor: ActorState) => !!rig.turn && actor.view <= -0.5;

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
function zOf(rig: Rig, pose: Pose, name: string, nearArm = 'armR', depth = 0): number {
  if (pose.toward && hungBehind(rig, name)) return rig.parts.torso.z - 0.05;
  // Hung behind another part than its parent: behind that one wherever it is drawn now.
  const under = rig.parts[name]?.under;
  if (under && rig.parts[under] && depth < 8)
    return zOf(rig, pose, under, nearArm, depth + 1) - 0.05;
  // A body drawn three-quarters (`Character.nearArm`) has its near shoulder on the left:
  // the arms trade places in depth, until it is seen from behind.
  const z =
    nearArm === 'armL' && !pose.back && (name === 'armL' || name === 'armR')
      ? rigPart(rig, name === 'armL' ? 'armR' : 'armL').z
      : rigPart(rig, name).z;
  // Sat in a drawn lap or knelt in a drawn kneel, the far hand rests on the lap, the knee or
  // the thigh: over the drawing, still behind the torso.
  const { torso } = rig.parts;
  if (
    ['sit', 'kneel', 'knees'].includes(pose.posed?.variant ?? '') &&
    pose.posed &&
    pose.posed.f >= 0.5 &&
    name.startsWith('arm') &&
    torso &&
    z < torso.z
  )
    return torso.z - 0.25;
  return z;
}

/** The parts of `character` drawn over `part` in this pose (characterBody's order). */
export function drawnOver(
  character: Character,
  pose: Pose,
  part: string
): (name: string) => boolean {
  const rig = rigOf(character);
  const z = zOf(rig, pose, part, character.nearArm);
  return (name) => name !== part && zOf(rig, pose, name, character.nearArm) > z;
}

/**
 * Which of a part to draw: all of it, none, or one side of a hand cut round what it holds
 * (`splitFingers`): the palm under the prop or the fingers over it.
 */
export type PartPick = boolean | 'palm' | 'fingers';

/**
 * Draw the character's parts in canonical coordinates with the given pose, shaded by
 * `light` (none for `null`) as seen from `side` (1 facing right, -1 mirrored to the left);
 * with `only`, just the parts it picks (an archer drawn in two passes, round the string),
 * or the side of a hand it picks.
 */
export function characterBody(
  character: Character,
  pose: Pose,
  light: Light | null = DAYLIGHT,
  side = 1,
  only?: (part: string) => PartPick
): string {
  const rig = rigOf(character);
  const drawnViews = drawsViews(character.parts);
  // What each part is fused into, this pose: a loose part (`Pose.loose`) is drawn whole.
  const fuse = (name: string) => (pose.loose?.includes(name) ? undefined : rig.fuse[name]);
  // Part way round to the viewer, a plait is drawn behind the body and, fading, where it was.
  const fading = (name: string) => pose.toward! < 1 && hungBehind(rig, name);
  // A part going into a posture it is drawn in (`Pose.posed`) is swapped for its drawing
  // halfway through the change. Cross-faded, both showed at once for a few frames: the bent
  // legs through the drawn ones, a second pair of feet beside the first.
  const posed = pose.posed;
  const swapped = !!posed && posed.f >= 0.5;
  // A skirt's inside goes with the skirt: drawn sitting, the skirt's drawing is all of it.
  const settled = (name: string) =>
    swapped &&
    (posed!.whole ||
      posed!.parts.includes(name) ||
      (name === 'skirtBack' && posed!.parts.includes('skirt')));
  const names: { name: string; z: number; fade: number; posed?: boolean }[] = [
    ...Object.keys(character.parts)
      .filter((name) => !settled(name))
      .map((name) => ({ name, z: zOf(rig, pose, name, character.nearArm), fade: 0 })),
    ...(swapped
      ? posed!.parts.map((name) => ({
          name,
          z: zOf(rig, pose, name, character.nearArm) + 0.01,
          fade: 0,
          posed: true,
        }))
      : []),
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
    /** How far it is bent at its knee or elbow: none, drawn in a posture. */
    bend?: number;
    /** A leg's halves foreshortened (`Pose.fore`): none, drawn in a posture. */
    fore?: [number, number];
  }[] = [];
  // A part drawn in its posture is drawn as it stands, unturned and unbent, and so is what
  // hangs from it: a head on a drawn torso goes where the drawing puts the neck, not where the
  // turned rig would (kneeling to reach down to someone left the head floating beside it).
  const held = swapped ? posed!.parts : [];
  const upright = held.length
    ? {
        ...pose,
        rot: { ...pose.rot, ...Object.fromEntries(held.map((p) => [p, 0])) },
        bend: { ...pose.bend, ...Object.fromEntries(held.map((p) => [p, 0])) },
      }
    : pose;
  for (const { name, fade, posed: inPosture } of names) {
    const pick = only ? only(name) : true;
    if (!pick) continue;
    const part = character.parts[name];
    const variant = inPosture ? posed!.variant : (pose.face[name] ?? Object.keys(part)[0]);
    const whole = typeof part === 'string' ? part : part[variant];
    const cut = pick === true || !whole ? undefined : splitFingers(whole);
    const svg = cut ? cut[pick as 'palm' | 'fingers'] : whole;
    if (!svg) continue;
    // A skirt is bent by the legs point by point, so it has no transform of its own.
    const draped = (name === 'skirt' || name === 'skirtBack') && rig.parts[name] && !inPosture;
    // A person's arms bend at the elbow and the torso along the spine point by point too
    // (skin.ts), not cut and turned in stiff pieces.
    const skinned = !inPosture && skins(rig, name);
    const cloth = rig.parts[name]?.cloth && rig.links?.[name];
    const coloured = draped
      ? drapeSkirt(
          applyColors(svg, character.colors),
          rig,
          upright,
          name === 'skirtBack' ? 'inside' : character.parts.skirtBack ? 'outside' : 'sheet'
        )
      : cloth && !inPosture
        ? bendCloth(
            applyColors(svg, character.colors),
            cloth,
            linkAngles(cloth, upright, name),
            rigPart(rig, name).pivot
          )
        : skinned
          ? name === 'torso'
            ? bendTorso(applyColors(svg, character.colors), rig, upright)
            : bendArm(applyColors(svg, character.colors), rig, upright, name)
          : applyColors(svg, character.colors);
    // The face is detail on top of the head: a lighter line, or it looks stamped on.
    const under = character.outline
      ? outlineFor(coloured, line, FACE_PARTS.has(name) ? width / 2 : width)
      : '';
    // Seen from behind there is no face.
    if (pose.back && rig.turn?.parts.includes(name)) continue;
    const as = upright;
    // A whole lying drawing goes where the body lies (`posed.at`).
    const at = inPosture ? posed!.at : undefined;
    const tf = draped
      ? ''
      : [
          at && `translate(${n(at[0])} ${n(at[1])})`,
          transformChain(rig, as, name),
          turnPart(rig, as, name, drawnViews),
        ]
          .filter(Boolean)
          .join(' ');
    // A part fused into its parent (a quadruped's head into its body) shades with it.
    const into = fuse(name);
    const parent = into && character.parts[into];
    const joined =
      typeof parent === 'string' && rigPart(rig, name).parent === into
        ? `<g transform='${unLink(rig, pose, name)}'>${silhouette(applyColors(parent, character.colors), line)}</g>`
        : '';
    const rot = turnOf(rig, as, name);
    const shadeAs = (frag: string, extra = 0) =>
      light && character.shade && !FACE_PARTS.has(name)
        ? shadePart(frag, rot + extra, side, light, rig, line, joined, name in rig.bends)
        : '';
    const elbow = skinned && as.bend[name] ? rig.bends[name] : undefined;
    const shade = elbow
      ? (frag: string) =>
          skinShade(
            `tk-skin-${character.id}-${name}`,
            rig,
            name,
            elbow,
            as.bend[name],
            frag,
            shadeAs
          )
      : shadeAs;
    drawn.push({
      name,
      tf,
      svg: coloured,
      under,
      shade,
      fade,
      bend: skinned ? 0 : as.bend[name],
      fore: inPosture ? undefined : pose.fore?.[name],
    });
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
      // Cloth is already bent, point by point (`bendCloth`).
      if (link && !rig.parts[f.name]?.cloth) {
        const angles = linkAngles(link, pose, f.name);
        if (!angles.slice(1).some(Boolean)) return '';
        const id = `tk-chain-${character.id}-${f.name}`;
        return chainedPart(id, link, angles, f.svg, f.under, width, f.shade, draw);
      }
      const joint = rig.bends[f.name] ?? (f.name === 'torso' ? rig.waist : undefined);
      // A foreshortened leg is cut at the knee even held straight: a hair of a bend.
      const bend = f.bend || (f.fore ? 1e-3 : 0);
      if (!joint || !bend) return '';
      const id = `tk-bend-${character.id}-${f.name}`;
      const fore = f.fore && { share: f.fore, hip: rigPart(rig, f.name).pivot[1] };
      return bentLimb(
        id,
        joint,
        bend,
        f.svg,
        f.under,
        width,
        f.shade,
        draw,
        !rig.bends[f.name],
        fore
      );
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
  only?: (part: string) => PartPick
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
  only?: (part: string) => PartPick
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
  // A rider astride is over its mount's shadow, not on a floor of its own.
  if (actor.heldBy || actor.astride || actor.locomotion === 'fly' || actor.locomotion === 'climb')
    return '';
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

const SADDLES = new WeakMap<Character, [number, number]>();

/**
 * Where a rider sits astride this character, on its main part (sceneToPart's coordinates):
 * its `saddle`, else the top of its back drawn over the middle of the box (a quadruped's
 * behind the shoulders), a few units in so the seat sits on it rather than on the line. A
 * back is wide where it is crossed: a neck, a crest or a raised head above it is passed over.
 */
export function saddleOf(character: Character): [number, number] {
  if (character.saddle) return character.saddle;
  let got = SADDLES.get(character);
  if (!got) {
    const rig = rigOf(character);
    const x = rig.name === 'quadruped' ? 128 : rig.width / 2;
    const drawn = character.parts[rig.required];
    const svg = typeof drawn === 'string' ? drawn : drawn ? (Object.values(drawn)[0] ?? '') : '';
    // Each line's run across the middle; the back is the first nearly as wide as the widest.
    const runs: { at: number; w: number }[] = [];
    for (let at = 0; at < rig.height; at += 2) {
      const span = spanAt(svg, at, x);
      if (span && span[0] <= x && x <= span[1]) runs.push({ at, w: span[1] - span[0] });
    }
    const widest = Math.max(0, ...runs.map((r) => r.w));
    const back = runs.find((r) => r.w >= (2 / 3) * widest);
    const y = back ? back.at + 4 : rig.height * 0.45;
    SADDLES.set(character, (got = [x, y]));
  }
  return got;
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

/** Where the arm that holds (with `far`, the far one) joins the body, in the scene. */
export function shoulderPoint(
  actor: ActorState,
  pose: Pose,
  far = false
): { x: number; y: number } {
  const rig = rigOf(actor.character);
  const { part } = (far && rig.farHold) || rig.hold;
  return boxToScene(actor, pose, toRoot(rig, pose, part, rigPart(rig, part).pivot));
}

/** How far down from the shoulders toward the hips a load on the back hangs from. */
const BACK_DOWN = 0.18;
/** How far in from the back's edge, as a share of the torso's width there. */
const BACK_IN = 0.2;

const BACKS = new WeakMap<Character, [number, number]>();

/** Where on its torso a person carries on the back (`backPoint`), in the torso's own box. */
export function backOf(character: Character, rig: Rig = rigOf(character)): [number, number] {
  let got = BACKS.get(character);
  if (got) return got;
  const pivot = (name: string) => rigPart(rig, name).pivot;
  const shoulders = (pivot('armL')[1] + pivot('armR')[1]) / 2;
  const hips = (pivot('legL')[1] + pivot('legR')[1]) / 2;
  const y = shoulders + BACK_DOWN * (hips - shoulders);
  // The back is the edge away from the way a person is drawn facing (right): the left one.
  const span = spanAt(drawingOf(character, 'torso') ?? '', y, rig.width / 2);
  const [l, r] = span ?? [rig.width / 2 - 30, rig.width / 2 + 30];
  got = [l + BACK_IN * (r - l), y];
  BACKS.set(character, got);
  return got;
}

/**
 * Where a person carries something on the back (`Action.hand` 'back'), in the scene: high on
 * the back, a little in from its edge, carried through the torso's lean, the body's bob and
 * its narrowing with the turn (`Rig.turn`); and `deg`, how far the torso is turned, clockwise
 * in the own frame, which the load turns by too.
 */
export function backPoint(actor: ActorState, pose: Pose): { x: number; y: number; deg: number } {
  const rig = rigOf(actor.character);
  let [x, y] = backOf(actor.character, rig);
  if (rig.turn?.body.includes('torso')) {
    const k = bodyWidth(rig, pose);
    x = rig.turn.centre + (x - rig.turn.centre) * k;
  }
  let p = toRoot(rig, pose, 'torso', [x, y]);
  if (pose.spin) p = rotate(p, pose.spin, [rig.width / 2, rig.height / 2]);
  return { ...boxToScene(actor, pose, p), deg: turnOf(rig, pose, 'torso') };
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
export function onNearArm(rig: Rig, name: string, arm = rig.hold.part): boolean {
  return chainOf(rig, name).includes(arm);
}

/**
 * The arm whose fingers close round a prop held in that hand (the far one with `far`), as
 * it is drawn now: undefined unless its drawing has fingers drawn apart (`splitFingers`).
 */
export function grippingArm(character: Character, pose: Pose, far = false): string | undefined {
  const rig = rigOf(character);
  const arm = (far ? rig.farHold : rig.hold)?.part;
  const part = arm ? character.parts[arm] : undefined;
  if (!part) return undefined;
  const svg = typeof part === 'string' ? part : part[pose.face[arm!] ?? Object.keys(part)[0]];
  return svg && splitFingers(svg) ? arm : undefined;
}

/**
 * Where among its holder's parts a prop in a hand (the rig's other one with `far`) is drawn,
 * when not just in front of the holder or just behind (`otherHandBehind`): between
 * the palm and the fingers of a hand drawn with them apart (`fingers`), else over the whole
 * hand of an arm drawn in front of the body (`front`) and under one drawn behind it; what
 * is drawn over that arm (the torso, the head, the near arm) covers it either way: a body
 * drawn three-quarters (`Character.nearArm`) holds in the arm drawn behind its chest unless
 * told. Undefined when the plain order does that already.
 */
export function heldAmong(
  character: Character,
  pose: Pose,
  far = false
): { arm: string; fingers: boolean; front: boolean } | undefined {
  const rig = rigOf(character);
  const arm = (far ? rig.farHold : rig.hold)?.part;
  if (!arm || !rig.farHold || !character.parts[arm]) return undefined;
  const over = drawnOver(character, pose, arm);
  const front = !over('torso');
  if (grippingArm(character, pose, far)) return { arm, fingers: true, front };
  const others = Object.keys(character.parts).filter((name) => name !== arm);
  const plain =
    far && otherHandBehind(rig) ? !front && others.every(over) : front && !others.some(over);
  return plain ? undefined : { arm, fingers: false, front };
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
    if (actor.lie > 0 && actor.propped) propUp(rig, held, actor.propped, actor.lie);
    [sx, sy] = toRoot(rig, held, 'head', rig.speaker);
  }
  const side = sideOf(actor);
  return {
    x: actor.x + (pose.dx + (sx - rig.width / 2)) * s * side,
    y: actor.y - rig.height * s + (pose.dy + sy) * s,
  };
}
