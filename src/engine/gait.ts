import { curlPoint, linkAngles, rotate, type Pt } from './chain.js';
import { clamp01, TAU } from './easing.js';
import type { Pose } from './motion.js';
import { rigPart, RIGS, type Rig } from './rigs.js';

/** How far a move has got, in canonical units of the actor's own rig (see timeline). */
export interface Travel {
  dist: number;
  total: number;
  /** Seconds. */
  time: number;
  /** The share of its usual step it takes (a walk bowed forward, `Action.lean`): 1 when absent. */
  step?: number;
}

/**
 * A leg cycle. Each foot spends `duty` of the cycle on the ground and the rest swinging
 * forward; while it is down, the leg's angle is chosen so the foot stays where it landed
 * as the body travels over it. Cycle length comes from the distance covered, not from the
 * clock, so the feet hold still at any speed and slow down with the body.
 */
interface Gait {
  /** Fraction of the cycle each foot is on the ground; under 0.5 leaves a flight phase. */
  duty: number;
  /** When each leg lands, as a fraction of the cycle. */
  legs: Record<string, number>;
  /** Cycles per second the gait prefers, and the leg swing (degrees) it may use. */
  cadence: number;
  minSwing: number;
  maxSwing: number;
  /** Share of the rigid-leg rise and fall the body shows; the legs give the rest. */
  bob: number;
  /** Canonical units: swing foot lift, hop height in a flight phase, give after contact. */
  lift: number;
  hop: number;
  dip: number;
  /** Body pitch (degrees) over the cycle, and its lag. */
  rock?: [number, number];
  /**
   * Whether a planted leg gives at the knee. A person's does; on four short legs a give
   * of a few units turns into a deep bend, so they stay straight and slide instead.
   */
  give: boolean;
  /**
   * A runner's swing (degrees): how far the knee folds to kick the heel up behind, how much
   * further forward than the foot lands the thigh drives the knee, and how much longer the
   * thigh stays back off the ground. With it the body springs as a runner's does: lowest at
   * mid-stance, highest in the flight.
   */
  kick?: [number, number, number];
}

const GAITS: Partial<Record<Rig['name'], Partial<Record<'walk' | 'run', Gait>>>> = {
  humanoid: {
    walk: {
      duty: 0.5,
      legs: { legL: 0, legR: 0.5 },
      cadence: 1.6,
      minSwing: 8,
      maxSwing: 30,
      bob: 0.6,
      lift: 12,
      hop: 0,
      dip: 4,
      give: true,
    },
    run: {
      duty: 0.36,
      legs: { legL: 0, legR: 0.5 },
      cadence: 2.2,
      minSwing: 12,
      maxSwing: 40,
      // A third of the drop a straight leg reaching the ground asks, the leg stretching the
      // rest: with all of it the planted knee folded past 60° at mid-stance, a crouching run,
      // where Gemini's runner lands on a straight leg and keeps it nearly so.
      bob: 0.35,
      lift: 30,
      // The flight's rise follows from the dip (see `springY`).
      hop: 0,
      dip: 4,
      give: true,
      kick: [95, 30, 12],
    },
  },
  // Walk in diagonal pairs (near front with far hind); gallop with the hind pair landing
  // just apart, then the front pair half a cycle later, with a flight after each.
  quadruped: {
    walk: {
      duty: 0.5,
      legs: { legFR: 0, legBL: 0, legFL: 0.5, legBR: 0.5 },
      cadence: 1.5,
      minSwing: 8,
      maxSwing: 28,
      bob: 0.7,
      lift: 6,
      hop: 0,
      dip: 2,
      give: false,
    },
    run: {
      duty: 0.32,
      legs: { legBL: 0, legBR: 0.08, legFL: 0.5, legFR: 0.58 },
      cadence: 2.2,
      minSwing: 14,
      maxSwing: 38,
      bob: 0.8,
      lift: 10,
      hop: 12,
      dip: 3,
      rock: [4, 0.8],
      give: false,
    },
  },
};

/**
 * A sprawling reptile's walk (`Rig.sprawl`): the upper leg swings from the hip while the
 * lower one keeps its slant and the foot stays flat, so steps are short and quick.
 */
const SPRAWL_WALK: Gait = {
  duty: 0.6,
  legs: { legFR: 0, legBL: 0, legFL: 0.5, legBR: 0.5 },
  cadence: 1.8,
  minSwing: 8,
  maxSwing: 26,
  bob: 0.5,
  lift: 4,
  hop: 0,
  dip: 1,
  give: false,
};

/** The gait a rig walks or runs in, if it has one. */
function gaitOf(rig: Rig, loco: 'walk' | 'run'): Gait | undefined {
  if (rig.sprawl && loco === 'walk') return SPRAWL_WALK;
  return GAITS[rig.name]?.[loco];
}

/** Hip to floor, or hip to knee for a sprawling leg, which swings only that far. */
function legLength(rig: Rig, leg: string): number {
  const pivot = rigPart(rig, leg).pivot;
  const knee = rig.bends[leg];
  if (rig.sprawl && knee) return Math.hypot(knee[0] - pivot[0], knee[1] - pivot[1]);
  return rig.height - pivot[1];
}

/** A limb's rest angle from straight down, hip to knee, positive turned back (as `rot`). */
function restAngle(rig: Rig, leg: string): number {
  const pivot = rigPart(rig, leg).pivot;
  const knee = rig.bends[leg];
  return knee ? Math.atan2(-(knee[0] - pivot[0]), knee[1] - pivot[1]) : 0;
}

/**
 * The kick's fold through the swing, 0..1: quick off the ground, most a third of the way
 * through, and opening out smoothly into the landing. By a sixth of the way, the thigh still
 * well back, it is at 0.6, the shin about level behind: Gemini's runner as the other foot lands.
 */
const kickFold = (q: number): number => (q ** 1.3 * (1 - q) ** 2.2) / (0.37 ** 1.3 * 0.63 ** 2.2);
/**
 * The knee's drive forward through the swing, 0..1: late, most at 0.7, so the thigh is still
 * back while the heel kicks up and comes ahead of the landing only once the shin has folded.
 */
const kneeDrive = (q: number): number => (q ** 2.8 * (1 - q) ** 1.2) / (0.7 ** 2.8 * 0.3 ** 1.2);

/** Over what share of a run's swing, at either end, a leg lets go of its stretch. */
const REACH = 0.15;

const RAD = Math.PI / 180;
const frac = (v: number): number => v - Math.floor(v);

export type { Pt };

/**
 * How narrow the body is drawn at this turn (`Rig.turn`): 1 front-on, `bodyNarrow` at
 * three-quarters and narrower toward side-on. Seen from behind it is three-quarters again.
 */
export function bodyWidth(rig: Rig, pose: Pose, most = 2): number {
  if (!rig.turn) return 1;
  const yaw = pose.back ? 1 : Math.min(most, pose.yaw);
  return 1 - (1 - rig.turn.bodyNarrow) * yaw;
}

/**
 * The x a cloth part (`hangs` with `cloth`) narrows about as the body turns, in its own
 * frame: the body's centre line for cloth hung on the torso, the knot for cloth hung on such
 * cloth (whose own narrowing it inherits). None for cloth on what never narrows (the head).
 */
export function clothAnchor(rig: Rig, part: string): number | undefined {
  const p = rig.parts[part];
  if (!p?.cloth || !p.parent || !rig.turn) return undefined;
  if (rig.turn.body.includes(p.parent)) return rig.turn.centre;
  return clothAnchor(rig, p.parent) === undefined ? undefined : rigPart(rig, p.parent).pivot[0];
}

/**
 * How far the body's turn (`Rig.turn`) steps a limb's shoulder or hip in toward the middle.
 * Only as far as three-quarters: past that (a walker turning further toward the way they
 * go) a hip moving under a planted foot would drag the foot along.
 */
function limbStep(rig: Rig, pose: Pose, part: string): number {
  // Cloth on the body narrows with it, all the way round as the torso does.
  const anchor = clothAnchor(rig, part);
  if (anchor !== undefined)
    return (rigPart(rig, part).pivot[0] - anchor) * (bodyWidth(rig, pose) - 1);
  if (!rig.turn?.limbs.includes(part)) return 0;
  return (rigPart(rig, part).pivot[0] - rig.turn.centre) * (bodyWidth(rig, pose, 1) - 1);
}

/**
 * A part's turn about its pivot and its length along itself, as drawn. A limb swinging into
 * or out of the screen (`Pose.depth`) is foreshortened: it points where its end would be
 * with the sideways swing squeezed, and is shortened to reach just there, keeping its width.
 */
export function swingOf(rig: Rig, pose: Pose, part: string): [number, number] {
  // A chain part's own turn is its first link's; the rest bend further along it.
  const link = rig.links?.[part];
  const rot = link ? linkAngles(link, pose, part)[0] : (pose.rot[part] ?? 0);
  if (!pose.depth || !rig.turn?.limbs.includes(part) || pose.flat?.includes(part)) return [rot, 1];
  const x = (1 - pose.depth) * Math.sin(rot * RAD);
  const y = Math.cos(rot * RAD);
  return [Math.atan2(x, y) / RAD, Math.hypot(x, y)];
}

/**
 * A point drawn in a leg, foreshortened (`Pose.fore`) in the leg's own frame, after its
 * knee has bent: above the knee it closes toward the hip, below it toward the knee (`along`,
 * the point before the bend) and then follows the knee up. `below` (0..1) blends the two
 * for what straddles the knee, a skirt.
 */
export function foreshorten(
  rig: Rig,
  pose: Pose,
  leg: string,
  p: Pt,
  along: Pt,
  below?: number
): Pt {
  const fore = pose.fore?.[leg];
  const knee = rig.bends[leg];
  if (!fore || !knee) return p;
  below ??= along[1] > knee[1] ? 1 : 0;
  const [thigh, shin] = fore;
  const py = rigPart(rig, leg).pivot[1];
  const upper = py + (p[1] - py) * thigh;
  // The shin shortens along itself, toward the knee, as it lies after the bend.
  const bend = (pose.bend[leg] ?? 0) * RAD;
  const out = along[1] - knee[1];
  const lower: Pt = [
    p[0] + out * (1 - shin) * Math.sin(bend),
    p[1] - out * (1 - shin) * Math.cos(bend) - (knee[1] - py) * (1 - thigh),
  ];
  return [p[0] + (lower[0] - p[0]) * below, upper + (lower[1] - upper) * below];
}

/** A part's offset: the pose's, plus a limb's step in with the body's turn. */
export function partOffset(rig: Rig, pose: Pose, part: string): Pt {
  const [x, y] = pose.off[part] ?? [0, 0];
  return [x + limbStep(rig, pose, part), y];
}

/** A point drawn in `part`'s coordinates, carried through the pose to the root (before dx, dy). */
export function toRoot(rig: Rig, pose: Pose, part: string, point: Pt): Pt {
  let p = point;
  const knee = rig.bends[part];
  if (knee && pose.bend[part] && point[1] > knee[1]) p = rotate(p, pose.bend[part], knee);
  p = foreshorten(rig, pose, part, p, point);
  const seen = new Set<string>();
  for (let cur: string | undefined = part; cur && !seen.has(cur); cur = rigPart(rig, cur).parent) {
    seen.add(cur);
    // Along a chain: the joints the point lies past, all of them for what hangs from it.
    const link = rig.links?.[cur];
    if (link) p = curlPoint(link, linkAngles(link, pose, cur), p, cur !== part);
    const pivot = rigPart(rig, cur).pivot;
    const [rot, len] = swingOf(rig, pose, cur);
    if (len !== 1) p = [p[0], pivot[1] + (p[1] - pivot[1]) * len];
    p = rotate(p, rot, pivot);
    const [ox, oy] = partOffset(rig, pose, cur);
    p = [p[0] + ox, p[1] + oy];
  }
  return p;
}

/** The bottom of a leg, a straight line down from its pivot to the base line, in the frame. */
export function footPoint(rig: Rig, pose: Pose, leg: string): Pt {
  const [x, y] = toRoot(rig, pose, leg, [rigPart(rig, leg).pivot[0], rig.height]);
  return [x + pose.dx, y + pose.dy];
}

/** Summed rotation of everything a part hangs from. */
export function parentTurn(rig: Rig, pose: Pose, part: string): number {
  let r = 0;
  for (let cur = rigPart(rig, part).parent; cur; cur = rigPart(rig, cur).parent)
    r += pose.rot[cur] ?? 0;
  return r;
}

interface Plan {
  gait: Gait;
  /** Cycle length (canonical units of travel) and the leg swing that fits it. */
  cycle: number;
  sinA: number;
  /** Cycle phase now, and the 0..1 envelope that settles the feet at either end of a move. */
  phase: number;
  env: number;
}

/**
 * Cycles a second a walker of this leg length prefers. A gait's cadence is set for its rig's
 * own legs; a character drawn with longer legs (realistic proportions, about half its
 * height to the hip, where the library's are a third) steps as much slower as its legs are
 * longer, so it swings them as far at the same speed in heights a second. At one cadence
 * for every leg length, long legs took short, quick, shuffling steps (a person with a
 * human's legs walked at over three steps a second where people take about two). A
 * sprawler's gait is set for its own short legs already.
 */
function cadenceOf(rig: Rig, gait: Gait, leg: string): number {
  const base = RIGS[rig.name];
  if (rig.sprawl || !base?.parts[leg]) return gait.cadence;
  const own = legLength(rig, leg) / rig.height;
  const drawn = legLength(base, leg) / base.height;
  return gait.cadence * (drawn / own);
}

/**
 * Fit the gait to the move: the swing the speed asks for (within the gait's range), then
 * a whole number of half cycles over the distance so the move starts and ends with the
 * legs together, which is where idle has them.
 */
function plan(rig: Rig, gait: Gait, t: number, travel?: Travel): Plan {
  const leg = Object.keys(gait.legs)[0];
  const L = legLength(rig, leg);
  const cadence = cadenceOf(rig, gait, leg);
  const step = travel?.step ?? 1;
  const sinMin = Math.sin(gait.minSwing * RAD) * step;
  const sinMax = Math.sin(gait.maxSwing * RAD) * step;
  const start = gait.duty / 2;
  if (!travel) {
    // A sheet or a test: a steady cycle at the gait's own cadence.
    const sinA = Math.sin(0.8 * gait.maxSwing * RAD);
    const cycle = (2 * L * sinA) / gait.duty;
    return { gait, cycle, sinA, phase: start + t * cadence, env: 1 };
  }
  const speed = travel.total / Math.max(1e-6, travel.time);
  const want = Math.min(sinMax, Math.max(sinMin, (step * speed * gait.duty) / (2 * L * cadence)));
  const halves = Math.max(1, Math.ceil((2 * travel.total * gait.duty) / (2 * L * want)));
  const cycle = (2 * travel.total) / halves;
  const sinA = Math.min(sinMax, (cycle * gait.duty) / (2 * L));
  const edge = Math.min(travel.dist, travel.total - travel.dist) / (0.25 * cycle);
  return { gait, cycle, sinA, phase: start + travel.dist / cycle, env: clamp01(edge) };
}

/** Whole leg cycles since the move began (a foot lands at each `footfalls`); none if the rig bobs. */
export function gaitPhase(rig: Rig, loco: 'walk' | 'run', travel: Travel): number | undefined {
  const gait = gaitOf(rig, loco);
  return gait && plan(rig, gait, 0, travel).phase;
}

/**
 * Seconds into a steady cycle at the gait's own cadence (a sheet's) when `leg` lands: the
 * moment a run is drawn at, the other heel kicked up behind. None for a rig with no such gait.
 */
export function landingTime(rig: Rig, loco: 'walk' | 'run', leg: string): number | undefined {
  const gait = gaitOf(rig, loco);
  if (gait?.legs[leg] === undefined) return undefined;
  const { phase } = plan(rig, gait, 0);
  return frac(gait.legs[leg] - phase) / cadenceOf(rig, gait, Object.keys(gait.legs)[0]);
}

/** The points in a cycle where feet land, a pair landing together counted once. */
export function footfalls(rig: Rig, loco: 'walk' | 'run'): number[] {
  const gait = gaitOf(rig, loco);
  return gait ? [...new Set(Object.values(gait.legs))].sort((a, b) => a - b) : [];
}

/** When each leg lands in a cycle (nothing for a rig with no such gait). */
export function legFalls(rig: Rig, loco: 'walk' | 'run'): Record<string, number> {
  return { ...gaitOf(rig, loco)?.legs };
}

interface Legs {
  rot: Record<string, number>;
  /** A sprawling leg's knee, keeping the lower leg at its slant. */
  bend: Record<string, number>;
  body: number;
  /** Per leg: on the ground, and how high a swinging foot should clear the line. */
  stance: Record<string, boolean>;
  clear: Record<string, number>;
  /**
   * Per swinging leg, 0..1: how far it still stretches down to the line (a run's, just off
   * the ground or about to land), so the foot leaves and meets it as the leg it was planted on.
   */
  reach: Record<string, number>;
  /** 0..1 through the current stance, for the give after contact. */
  contact: number;
  /**
   * Per leg, where a plain swing would have it, as a share of the stride: -1 forward as its
   * foot lands, 1 back as it leaves the ground. What the arms answer.
   */
  swing: Record<string, number>;
}

/** Leg angles at a phase, each leg's absolute angle turned back into its parent's frame. */
function legsAt(rig: Rig, pl: Plan, phase: number): Legs {
  const { gait } = pl;
  const A = Math.asin(pl.sinA) / RAD;
  const body = gait.rock ? gait.rock[0] * Math.sin(TAU * phase + gait.rock[1]) : 0;
  const out: Legs = {
    rot: {},
    bend: {},
    body,
    stance: {},
    clear: {},
    reach: {},
    contact: 1,
    swing: {},
  };
  for (const [leg, landing] of Object.entries(gait.legs)) {
    const lp = frac(phase - landing);
    let abs: number;
    if (lp < gait.duty) {
      // Down: sin(angle) falls linearly with travel, so the foot keeps still.
      const s = lp / gait.duty;
      abs = Math.asin(pl.sinA * (2 * s - 1)) / RAD;
      out.swing[leg] = 2 * s - 1;
      out.stance[leg] = true;
      out.contact = Math.min(out.contact, s);
    } else {
      const q = (lp - gait.duty) / (1 - gait.duty);
      abs = A * Math.cos(Math.PI * q);
      out.stance[leg] = false;
      out.clear[leg] = gait.lift * Math.sin(Math.PI * q) * pl.env;
      out.swing[leg] = Math.cos(Math.PI * q);
      if (gait.kick) {
        // Off the ground the heel flicks up behind, the shin folding to near level while the
        // thigh is still back; then the knee drives up in front, past where the foot will land,
        // the shin hanging folded under it, and last the shin swings out to reach the ground.
        // Lifting the foot straight up instead, as a walk does, left the heel under the hips.
        const [fold, knee, hold] = gait.kick;
        abs += (hold * kickFold(q) - knee * kneeDrive(q)) * pl.env;
        out.bend[leg] = fold * pl.env * kickFold(q);
        // A planted leg stretches to the ground where the body sits higher than a straight
        // leg reaches. Let go of all at once, its foot sprang up by that stretch at take-off
        // and snapped down by it at landing; it lets go steadily from the moment the foot is
        // off, then gently, so the foot is clear of the ground as soon as it leaves it.
        out.reach[leg] = (1 - clamp01(Math.min(q, 1 - q) / REACH)) ** 2;
      }
    }
    let turn = abs;
    if (rig.sprawl && rig.bends[leg]) {
      // The knee travels as a straight leg's foot would; the lower leg keeps its slant and
      // carries the foot along with it, flat.
      const rest = restAngle(rig, leg);
      const s = Math.max(-1, Math.min(1, Math.sin(rest) + Math.sin(abs * RAD)));
      turn = (Math.asin(s) - rest) / RAD;
      out.bend[leg] = -turn;
    }
    out.rot[leg] = turn - (rigPart(rig, leg).parent ? body : 0);
  }
  return out;
}

/** Feet height on a pose holding these legs, with no body offset yet. */
function feetY(rig: Rig, legs: Legs): Record<string, number> {
  const p: Pose = {
    rot: { ...legs.rot, body: legs.body },
    bend: { ...legs.bend },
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
  const out: Record<string, number> = {};
  for (const leg of Object.keys(legs.rot)) out[leg] = footPoint(rig, p, leg)[1];
  return out;
}

/** How far down the body must sit for the highest planted foot to reach the line. */
function stanceDrop(rig: Rig, pl: Plan, phase: number): number {
  const legs = legsAt(rig, pl, phase);
  const ys = feetY(rig, legs);
  const down = Object.keys(ys).filter((l) => legs.stance[l]);
  return down.length ? rig.height - Math.min(...down.map((l) => ys[l])) : 0;
}

/**
 * A runner's height (`Gait.kick`): one bounce a step, sinking on the planted leg to its lowest
 * at mid-stance and rising through the flight, at the same speed either side of take-off and
 * landing. With a walk's vault over a straight leg the body rose at mid-stance and sank at both
 * ends, then shot up into the flight by the gait's hop within a frame or two.
 */
function springY(rig: Rig, pl: Plan): number {
  const { gait } = pl;
  const lands = Object.values(gait.legs);
  const since = Math.min(...lands.map((o) => frac(pl.phase - o)));
  // Landing: as low as the straight leg reaching for the ground needs, as far as the body shows.
  const contact = gait.bob * stanceDrop(rig, pl, pl.phase - since + 1e-6);
  const flight = 0.5 - gait.duty;
  const sink =
    since < gait.duty
      ? gait.dip * Math.sin((Math.PI * since) / gait.duty)
      : -gait.dip * (flight / gait.duty) * Math.sin((Math.PI * (since - gait.duty)) / flight);
  // Feet together at either end of the move, where the body stands as tall as at rest.
  return (contact + sink) * pl.env;
}

/**
 * Pose the legs and body for a walk or run: planted feet stay put on the base line, the
 * body rises, falls (and flies in a flight phase), and the knees or a slide into the body
 * (`give`) make up the difference. Returns the phase in radians for secondary motion, and
 * how far into full stride the move is (0 with the legs together), so it settles with them,
 * and each leg's plain swing (without a run's kick) as a share of the stride.
 */
export function stride(
  rig: Rig,
  pose: Pose,
  loco: 'walk' | 'run',
  t: number,
  travel?: Travel
): { phi: number; env: number; swing: Record<string, number> } {
  const gait = gaitOf(rig, loco)!;
  const pl = plan(rig, gait, t, travel);
  const legs = legsAt(rig, pl, pl.phase);
  const ys = feetY(rig, legs);
  const H = rig.height;
  const down = Object.keys(ys).filter((l) => legs.stance[l]);

  let dy: number;
  if (gait.kick) dy = springY(rig, pl);
  else if (down.length) {
    const give = gait.dip * Math.sin(Math.PI * Math.min(1, legs.contact / 0.4)) * pl.env;
    dy = gait.bob * (H - Math.min(...down.map((l) => ys[l]))) + give;
  } else {
    // In the air: from the last take-off to the next landing on a hop.
    const lands = Object.values(gait.legs);
    const since = Math.min(...lands.map((o) => frac(pl.phase - o) - gait.duty));
    const until = Math.min(...lands.map((o) => 1 - frac(pl.phase - o)));
    const g = since / (since + until);
    const a = gait.bob * stanceDrop(rig, pl, pl.phase - since - 1e-6);
    const b = gait.bob * stanceDrop(rig, pl, pl.phase + until + 1e-6);
    dy = a + (b - a) * g - gait.hop * 4 * g * (1 - g) * pl.env;
  }

  if (legs.body) pose.rot.body = (pose.rot.body ?? 0) + legs.body;
  pose.dy += dy;
  for (const [leg, rot] of Object.entries(legs.rot)) {
    pose.rot[leg] = rot;
    if (leg in legs.bend) pose.bend[leg] = legs.bend[leg];
    const y = ys[leg] + dy;
    const lift = Math.min(0, H - legs.clear[leg] - y);
    const reach = Math.max(0, H - y) * (legs.reach[leg] ?? 0);
    const shift = legs.stance[leg] ? H - y : lift < 0 ? lift : reach;
    // A planted leg also cancels the sideways drift of its hip or shoulder when the body
    // rocks, so the foot stays exactly where it landed.
    const pivot = rigPart(rig, leg).pivot;
    const home = pivot[0] + limbStep(rig, pose, leg);
    const drift = legs.stance[leg] ? home - toRoot(rig, pose, leg, pivot)[0] : 0;
    // A swinging leg with a knee bends to lift its foot, and so does a planted one where
    // the gait gives; otherwise the leg slides up into the body.
    // A sprawling one lifts flat, sliding up: its knee is already keeping the foot level.
    const bends = shift < 0 && !!rig.bends[leg] && !rig.sprawl && (gait.give || !legs.stance[leg]);
    const slide = bends ? 0 : shift;
    // A shift on screen, written in the frame of whatever the leg hangs from.
    const r = parentTurn(rig, pose, leg) * RAD;
    pose.off[leg] = [
      drift * Math.cos(r) + slide * Math.sin(r),
      -drift * Math.sin(r) + slide * Math.cos(r),
    ];
    if (bends) raiseFoot(rig, pose, leg, -shift);
  }
  return { phi: TAU * pl.phase, env: pl.env, swing: legs.swing };
}

/**
 * Raise a leg's foot straight up by `by` by bending the knee: the thigh comes forward and
 * the shin folds back, the way a leg gives under weight or lifts to clear the ground (on
 * a hock, `Rig.hocks`, the other way round). The foot ends exactly where sliding the leg
 * up would have put it.
 */
export function raiseFoot(rig: Rig, pose: Pose, leg: string, by: number): void {
  const [fx, fy] = toRoot(rig, pose, leg, [rigPart(rig, leg).pivot[0], rig.height]);
  footTo(rig, pose, leg, [fx, fy - by]);
}

/**
 * Put a leg's foot at `to` (in the frame, before the body offset) by turning the thigh and
 * bending the knee, the knee forward of the line to the foot (a hock behind it); out of
 * reach, the leg points there as far as it goes.
 */
export function footTo(rig: Rig, pose: Pose, leg: string, to: Pt): void {
  const knee = rig.bends[leg];
  const pivot = rigPart(rig, leg).pivot;
  // As drawn, hip to knee and knee to foot, either of which may slant (a reptile's knee
  // out in front of its hip): their rest angles come off the turns worked out below.
  // Foreshortened (`Pose.fore`), each half as long down the leg as it shows.
  const [upper, lower] = pose.fore?.[leg] ?? [1, 1];
  const [ux, uy] = [knee[0] - pivot[0], (knee[1] - pivot[1]) * upper];
  const [lx, ly] = [pivot[0] - knee[0], (rig.height - knee[1]) * lower];
  const thigh = Math.hypot(ux, uy);
  const shin = Math.hypot(lx, ly);
  const restUp = Math.atan2(-ux, uy);
  const restDown = Math.atan2(-lx, ly);
  const hip = toRoot(rig, pose, leg, pivot);
  const vx = to[0] - hip[0];
  const vy = to[1] - hip[1];
  const d = Math.min(
    thigh + shin - 1e-6,
    Math.max(Math.abs(thigh - shin) + 1e-6, Math.hypot(vx, vy))
  );
  // Angles from straight down, positive turning the foot back, as for `rot`.
  const toFoot = Math.atan2(-vx, vy);
  const open = Math.acos((thigh * thigh + d * d - shin * shin) / (2 * thigh * d));
  // A knee comes forward of the line to the foot; a hock goes behind it.
  const up = rig.hocks?.includes(leg) ? toFoot + open : toFoot - open;
  const kx = hip[0] - thigh * Math.sin(up);
  const ky = hip[1] + thigh * Math.cos(up);
  const down = Math.atan2(-(hip[0] + vx - kx), hip[1] + vy - ky);
  pose.rot[leg] = (up - restUp) / RAD - parentTurn(rig, pose, leg);
  pose.bend[leg] = (down - restDown - (up - restUp)) / RAD;
}

/**
 * Put these feet back on the base line after a verb moved the body (a crouch, a landing):
 * a leg the body came down onto bends at the knee (or slides up), a lifted one slides down.
 */
export function plantFeet(rig: Rig, pose: Pose, legs: string[]): void {
  for (const leg of legs) {
    if (!rig.parts[leg]) continue;
    if (rig.sprawl && rig.bends[leg] && spreadKnee(rig, pose, leg)) continue;
    const shift = rig.height - footPoint(rig, pose, leg)[1];
    if (shift < 0 && rig.bends[leg]) {
      raiseFoot(rig, pose, leg, -shift);
      continue;
    }
    const r = parentTurn(rig, pose, leg) * RAD;
    const [ox, oy] = pose.off[leg] ?? [0, 0];
    pose.off[leg] = [ox + shift * Math.sin(r), oy + shift * Math.cos(r)];
  }
}

/**
 * A sprawling leg (`Rig.sprawl`) put on the floor under a body that has come down or gone
 * up: the upper leg turns out toward level, the knee forward or the elbow back as drawn,
 * until the lower leg, keeping its slant, stands its flat foot on the line. False when the
 * hip is too high for that (the foot then slides down to the line instead).
 */
function spreadKnee(rig: Rig, pose: Pose, leg: string): boolean {
  const knee = rig.bends[leg];
  const pivot = rigPart(rig, leg).pivot;
  const thigh = Math.hypot(knee[0] - pivot[0], knee[1] - pivot[1]);
  const rest = restAngle(rig, leg);
  const hip = toRoot(rig, pose, leg, pivot);
  const parent = parentTurn(rig, pose, leg);
  // The knee goes where the lower leg, at its slant, reaches the floor from.
  const down = rig.height - pose.dy - (rig.height - knee[1]) - hip[1];
  if (down > thigh) return false;
  const turn = (rest < 0 ? -1 : 1) * Math.acos(Math.max(0, down / thigh)) - rest;
  pose.rot[leg] = turn / RAD - parent;
  pose.bend[leg] = -turn / RAD;
  return true;
}
