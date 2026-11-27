import { rotate, type Pt } from './chain.js';
import { bodyWidth, foreshorten, partOffset, swingOf } from './gait.js';
import type { Pose } from './motion.js';
import { rigPart, type Rig } from './rigs.js';
import { mapPoints, pointsOf, smooth, spineTurn } from './skin.js';

/**
 * A skirt or sari drawn once (the humanoid's `skirt` part) and bent by both legs, the way
 * 2D rigs skin a mesh to bones, rather than cut into stiff pieces that each swing with one
 * leg. Every point of the drawing moves by a blend of where the torso and each leg would
 * carry it: above the hips it goes with the body; below, its front edge follows whichever
 * leg is ahead and its back edge the one behind, so a stride pulls the cloth taut between
 * the knees and the hem stays one line. The bend at a knee is shared out over a stretch of
 * the cloth round it, so the fabric curves there instead of folding along a cut.
 */

/** Over how far round the knee (units above and below) the cloth takes up its bend. */
const KNEE_SPREAD = 28;
/** Below the hips, over how far the cloth goes from the body's motion to the legs'. */
const HIP_BAND: [number, number] = [-6, 40];
/** How much of the raised thighs' lift a lap's cloth is spared: the rest keeps it on them. */
const LAP_HANG = 0.6;
/** How much sooner (units) a lap's cloth is handed from the body to the raised thighs. */
const LAP_BAND = 30;
/** Across the cloth, where the back leg's hold gives way to the front leg's (0 back, 1 front). */
const ACROSS: [number, number] = [0.1, 0.9];
/** How far ahead (units) one leg's carry must be of the other's to count as in front. */
const AHEAD = 6;
/**
 * The share of its swing (`Pose.rot.skirt`, from the cloth springs) a skirt leans by at its
 * hem, at the edge it swings toward and at the other (trailing a walk: the back, the front).
 * The front stays over the leading thigh: leaned back as far as the back, it slid off the
 * thigh and the leg showed past it.
 */
const TRAIL: [number, number] = [0.7, 0.2];
/**
 * How far a skirt with an inside drawn (the humanoid's `skirtBack`) takes its back edge back
 * with the leg behind: the thigh comes out from inside the cloth, the skirt's back showing
 * round it. With nothing behind the legs it must go all the way, or the thigh shows against
 * the ground, and the hem stretched far wider than cloth would go. A fifth: the calf comes
 * out from under the hem, as in a gown's walk drawn by hand; a third flared it past the heel.
 */
const LINED: Record<SkirtLayer, [number, number]> = {
  sheet: [1, 1],
  outside: [0.2, 0.7],
  inside: [0.3, 0.7],
};

/**
 * Which of a skirt's layers is draped: `sheet`, one drawing over both legs; `outside`, its
 * front with an inside drawn behind the legs; `inside`, that inside.
 */
export type SkirtLayer = 'sheet' | 'outside' | 'inside';

/** Where a leg carries a point of the cloth, `p` already narrowed with the body's turn. */
function byLeg(rig: Rig, pose: Pose, leg: string, p: Pt): Pt {
  const [ox, oy] = partOffset(rig, pose, leg);
  const off = pose.off[leg] ?? [0, 0];
  // The hip steps in with the turn as the cloth narrows; the point is already narrowed, so
  // it turns about the hip where it now is.
  const step: Pt = [ox - off[0], oy - off[1]];
  const q: Pt = [p[0] - step[0], p[1] - step[1]];
  const pivot = rigPart(rig, leg).pivot;
  const [rot, len] = swingOf(rig, pose, leg);
  const carry = (r: Pt): Pt => {
    const s: Pt = len !== 1 ? [r[0], pivot[1] + (r[1] - pivot[1]) * len] : r;
    const t = rotate(s, rot, pivot);
    return [t[0] + ox, t[1] + oy];
  };
  const knee = rig.bends[leg];
  if (!knee) return carry(q);
  // Below the knee the cloth hangs from it rather than wrapping the shin: it turns only
  // part of the way with the thigh and the bend together, so a stride swings the hem
  // forward without tipping it. A shin kicked up behind (a run) lifts it, though: the cloth
  // turns most of the way with it; hung as from a walking knee, the shin came out through it.
  const bend = pose.bend[leg] ?? 0;
  const below = smooth(-KNEE_SPREAD, KNEE_SPREAD, q[1] - knee[1]);
  const onShin = carry(foreshorten(rig, pose, leg, rotate(q, bend * below, knee), q, below));
  const k2 = carry(foreshorten(rig, pose, leg, knee, knee, 0));
  // Over the shin it bunches as it rises, its fall from the knee drawn in: laid out its whole
  // length, it reached past the foot, where in a run the calf and foot show below it.
  const kick = kickOf(rig, pose, leg);
  const hang = HANG + (KICK_HANG - HANG) * kick;
  const hung = rotate(
    [k2[0] + q[0] - knee[0], k2[1] + (q[1] - knee[1]) * len * (1 - KICK_GATHER * kick)],
    hang * (rot + bend),
    k2
  );
  return below ? lerp(onShin, hung, below) : onShin;
}

/** How much of the leg's whole turn (thigh and knee) the cloth below the knee takes. */
const HANG = 0.35;
/** As much, under a shin kicked up behind: the cloth rides on it, short of lying flat along it. */
const KICK_HANG = 0.85;
/** How much shorter its fall below the knee is, bunched over that shin. */
const KICK_GATHER = 0.35;
/**
 * Over what slant of the shin (degrees from straight down, back) it goes from leaving the cloth
 * hanging to lifting it. A walk's back shin comes to about 30°; a run's kick to level and past.
 */
const KICK: [number, number] = [45, 85];

/** 0..1: how far a leg's shin, kicked up behind, lifts the cloth hung over it. */
function kickOf(rig: Rig, pose: Pose, leg: string): number {
  if (!rig.bends[leg]) return 0;
  return smooth(KICK[0], KICK[1], swingOf(rig, pose, leg)[0] + (pose.bend[leg] ?? 0));
}

/**
 * Where a leg pushes a point of the cloth: by as far as the leg's middle line moves at the
 * point's height, not turned about the hip with it. Turned, a point ahead of the hip rose
 * as the leg swung forward and one behind it as the leg swung back, by its distance from
 * the hip, so a hem drawn level tipped steeply in a stride (most where the hips are drawn
 * apart, a three-quarter body's), and a border along it tore at the corner that rose.
 * Cloth hangs: the leg carries it along and lifts it only as far as the leg itself rises.
 */
function sweptBy(rig: Rig, pose: Pose, leg: string, p: Pt, wrap: number): Pt {
  const [ox, oy] = partOffset(rig, pose, leg);
  const off = pose.off[leg] ?? [0, 0];
  const pivot = rigPart(rig, leg).pivot;
  const knee = rig.bends[leg];
  // The leg's middle line as drawn: hip to knee, then knee to the foot under the hip.
  let x = pivot[0];
  if (knee && p[1] > pivot[1]) {
    const [a, b] = p[1] <= knee[1] ? [pivot, knee] : [knee, [pivot[0], rig.height] as Pt];
    x = a[0] + ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1] || 1);
  }
  const mid: Pt = [x + ox - off[0], p[1] + oy - off[1]];
  const to = byLeg(rig, pose, leg, mid);
  // Both thighs raised (a sit), the cloth goes forward with them but hangs from them rather
  // than rising with them: lifted too, every row from hip to knee rose to the hip and the
  // skirt flattened into a plank over a bare lap; turned with them, its border stood on end.
  return [p[0] + to[0] - mid[0], p[1] + (to[1] - mid[1]) * (1 - LAP_HANG * wrap)];
}

/**
 * Over which turn (degrees) the thighs share, both raised the same way, the cloth goes from
 * lifted with them to hanging from them. A stride swings them opposite ways and shares
 * none, so a walking hem stays level; a sit raises both.
 */
const WRAP: [number, number] = [8, 50];

const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/**
 * Where the torso carries a point (the skirt hangs from its hips; the torso has no parent):
 * as it bends along the spine (skin.ts), so the waist stays on the torso's hem.
 */
function byBody(rig: Rig, pose: Pose, p: Pt): Pt {
  const { pivot } = rigPart(rig, 'torso');
  const q = rotate(p, spineTurn(rig, pose, p[1]), pivot);
  const [ox, oy] = partOffset(rig, pose, 'torso');
  return [q[0] + ox, q[1] + oy];
}

/** The cloth's width at each row line, from the points it is drawn through: [y0, step, spans]. */
type Rows = { y0: number; step: number; lo: number[]; hi: number[] };
const ROWS = new Map<string, Rows>();
const ROW_STEP = 4;

function rowsOf(svg: string, pts: Pt[]): Rows {
  const known = ROWS.get(svg);
  if (known) return known;
  const ys = pts.map((p) => p[1]);
  const y0 = Math.min(...ys);
  const count = Math.floor((Math.max(...ys) - y0) / ROW_STEP) + 1;
  // The span at each row line is the outline's (its convex hull's), not that of whichever
  // points fall near the row: a border's many small cells made rows of different widths,
  // so `across` jumped from row to row and tore each cell of the border in a stride.
  const hull = hullOf(pts);
  const lo = new Array<number>(count);
  const hi = new Array<number>(count);
  for (let i = 0; i < count; i++) [lo[i], hi[i]] = spanAt(hull, y0 + i * ROW_STEP);
  // Below its widest row the cloth keeps that width. A hem curves, so its last rows hold only
  // the lowest pleat: measured across itself, that pleat's back corner went with the leg
  // behind and its front with the leg ahead, and a stride tore it into a long dark wedge
  // trailing under the hem.
  const widest = hi.reduce((best, h, i) => (h - lo[i] > hi[best] - lo[best] ? i : best), 0);
  for (let i = widest + 1; i < count; i++) {
    lo[i] = Math.min(lo[i], lo[i - 1]);
    hi[i] = Math.max(hi[i], hi[i - 1]);
  }
  const rows = { y0, step: ROW_STEP, lo, hi };
  if (ROWS.size > 64) ROWS.clear();
  ROWS.set(svg, rows);
  return rows;
}

/** The convex hull of the points, counter-clockwise (Andrew's monotone chain). */
function hullOf(pts: Pt[]): Pt[] {
  const s = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Pt, a: Pt, b: Pt) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: Pt[]): Pt[] => {
    const h: Pt[] = [];
    for (const p of list) {
      while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
      h.push(p);
    }
    h.pop();
    return h;
  };
  return [...half(s), ...half([...s].reverse())];
}

/** Where a polygon crosses the line at height y: its leftmost and rightmost x. */
function spanAt(poly: Pt[], y: number): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    if (Math.min(a[1], b[1]) > y || Math.max(a[1], b[1]) < y) return;
    const xs = a[1] === b[1] ? [a[0], b[0]] : [a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1])];
    for (const x of xs) [lo, hi] = [Math.min(lo, x), Math.max(hi, x)];
  });
  return Number.isFinite(lo) ? [lo, hi] : [poly[0]?.[0] ?? 0, poly[0]?.[0] ?? 0];
}

/**
 * How far across the cloth a point is at its height: 0 at the back edge, 1 at the front;
 * the span between row lines is interpolated, so it changes smoothly down the cloth.
 */
function across(rows: Rows, [x, y]: Pt): number {
  const last = rows.lo.length - 1;
  const f = Math.min(last, Math.max(0, (y - rows.y0) / rows.step));
  const i = Math.min(last, Math.floor(f));
  const j = Math.min(last, i + 1);
  const u = f - i;
  const lo = rows.lo[i] + (rows.lo[j] - rows.lo[i]) * u;
  const w = rows.hi[i] + (rows.hi[j] - rows.hi[i]) * u - lo;
  return w > 1 ? (x - lo) / w : 0.5;
}

/**
 * The skirt as the pose bends it, in the body's frame (as a part is drawn before its own
 * transform): narrowed with the body's turn as the torso is, then carried by the torso and
 * the two legs.
 */
export function drapeSkirt(svg: string, rig: Rig, pose: Pose, layer: SkirtLayer = 'sheet'): string {
  const legs = ['legL', 'legR'].filter((l) => rig.parts[l]);
  if (legs.length < 2 || !svg) return svg;
  const rows = rowsOf(svg, pointsOf(svg));
  const hip = (rigPart(rig, legs[0]).pivot[1] + rigPart(rig, legs[1]).pivot[1]) / 2;
  const k = bodyWidth(rig, pose);
  const centre = rig.turn?.centre ?? rig.width / 2;
  const [ra, rb] = legs.map((l) => swingOf(rig, pose, l)[0]);
  const [ka, kb] = legs.map((l) => kickOf(rig, pose, l));
  const shared = ra * rb > 0 ? Math.min(Math.abs(ra), Math.abs(rb)) : 0;
  const wrap = smooth(WRAP[0], WRAP[1], shared);
  const draped = (p: Pt): Pt => {
    const q: Pt = [centre + (p[0] - centre) * k, p[1]];
    const a = sweptBy(rig, pose, legs[0], q, wrap);
    const b = sweptBy(rig, pose, legs[1], q, wrap);
    // The front edge goes with the leg ahead, the back edge with the one behind.
    const ahead = smooth(-AHEAD, AHEAD, b[0] - a[0]);
    const g = smooth(ACROSS[0], ACROSS[1], across(rows, p));
    const wb = ahead * g + (1 - ahead) * (1 - g);
    const leg: Pt = [a[0] + (b[0] - a[0]) * wb, a[1] + (b[1] - a[1]) * wb];
    const body = byBody(rig, pose, q);
    // A lap goes with the thighs from just under the hips: handed over as slowly as a standing
    // skirt is, the thighs rose out past the cloth at its front and back corners.
    const wl = smooth(hip + HIP_BAND[0], hip + HIP_BAND[1] - LAP_BAND * wrap, p[1]);
    // A lined skirt gives the legs of a stride only part of the way: they come out from inside
    // it. Both raised to sit, it goes all the way with them over the lap, or the knees poke out.
    // A shin kicked up behind takes the back all the way with it: it is lifting the cloth.
    const kicked = ahead * ka + (1 - ahead) * kb;
    const back = LINED[layer][0] + (1 - LINED[layer][0]) * kicked;
    const front = LINED[layer][1];
    const give = leg[0] < body[0] ? 1 - (1 - back) * (1 - g) : 1 - (1 - front) * g * (1 - wrap);
    return [body[0] + (leg[0] - body[0]) * wl * give, body[1] + (leg[1] - body[1]) * wl];
  };
  // Trailing a walk, the cloth leans back from the waist, more the further down it is and
  // more at the back: the back of the hem lifts and flares, its front drops a little.
  const trail = pose.rot.skirt ?? 0;
  const top = rows.y0;
  const hem = rows.y0 + (rows.lo.length - 1) * rows.step;
  const waist = byBody(rig, pose, [centre, top]);
  // Swung forward (a walk stopping) the shares swap: the front flares and the back stays on the
  // thighs. With the back leaning most either way, it swept forward off the thigh behind.
  const leanAt = (p: Pt) => {
    const g = across(rows, p);
    return trail * (TRAIL[0] + (TRAIL[1] - TRAIL[0]) * (trail > 0 ? g : 1 - g));
  };
  // Each column swings from the waist above it, not all from the waist's middle: turned about
  // one point, the back corner rose by its distance behind it, the hem tipped and the thigh
  // behind showed under a cloth that read as a sheet hung in front (worst as a walk stops).
  return mapPoints(svg, (p) => {
    const d = draped(p);
    return trail ? rotate(d, leanAt(p) * smooth(top, hem, p[1]), [d[0], waist[1]]) : d;
  });
}
