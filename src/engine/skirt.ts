import { rotate, type Pt } from './chain.js';
import { bodyWidth, partOffset, swingOf } from './gait.js';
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
/** Across the cloth, where the back leg's hold gives way to the front leg's (0 back, 1 front). */
const ACROSS: [number, number] = [0.1, 0.9];
/** How far ahead (units) one leg's carry must be of the other's to count as in front. */
const AHEAD = 6;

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
  // forward without tipping it, and a run's kick never folds the cloth over itself.
  const bend = pose.bend[leg] ?? 0;
  const below = smooth(-KNEE_SPREAD, KNEE_SPREAD, q[1] - knee[1]);
  const onShin = carry(rotate(q, bend * below, knee));
  const k2 = carry(knee);
  const hung = rotate(
    [k2[0] + q[0] - knee[0], k2[1] + (q[1] - knee[1]) * len],
    HANG * (rot + bend),
    k2
  );
  return below ? lerp(onShin, hung, below) : onShin;
}

/** How much of the leg's whole turn (thigh and knee) the cloth below the knee takes. */
const HANG = 0.35;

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

/** The cloth's width row by row, from the points it is drawn through: [y0, step, spans]. */
type Rows = { y0: number; step: number; lo: number[]; hi: number[] };
const ROWS = new Map<string, Rows>();
const ROW_STEP = 4;

function rowsOf(svg: string, pts: Pt[]): Rows {
  const known = ROWS.get(svg);
  if (known) return known;
  const ys = pts.map((p) => p[1]);
  const y0 = Math.min(...ys);
  const count = Math.floor((Math.max(...ys) - y0) / ROW_STEP) + 1;
  const lo = new Array<number>(count).fill(Infinity);
  const hi = new Array<number>(count).fill(-Infinity);
  for (const [x, y] of pts) {
    const i = Math.floor((y - y0) / ROW_STEP);
    lo[i] = Math.min(lo[i], x);
    hi[i] = Math.max(hi[i], x);
  }
  // A row no point falls in takes its neighbour's span.
  for (let i = 1; i < count; i++)
    if (!Number.isFinite(lo[i])) [lo[i], hi[i]] = [lo[i - 1], hi[i - 1]];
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

/** How far across the cloth a point is at its height: 0 at the back edge, 1 at the front. */
function across(rows: Rows, [x, y]: Pt): number {
  const i = Math.min(rows.lo.length - 1, Math.max(0, Math.floor((y - rows.y0) / rows.step)));
  const w = rows.hi[i] - rows.lo[i];
  return w > 1 ? (x - rows.lo[i]) / w : 0.5;
}

/**
 * The skirt as the pose bends it, in the body's frame (as a part is drawn before its own
 * transform): narrowed with the body's turn as the torso is, then carried by the torso and
 * the two legs.
 */
export function drapeSkirt(svg: string, rig: Rig, pose: Pose): string {
  const legs = ['legL', 'legR'].filter((l) => rig.parts[l]);
  if (legs.length < 2 || !svg) return svg;
  const rows = rowsOf(svg, pointsOf(svg));
  const hip = (rigPart(rig, legs[0]).pivot[1] + rigPart(rig, legs[1]).pivot[1]) / 2;
  const k = bodyWidth(rig, pose);
  const centre = rig.turn?.centre ?? rig.width / 2;
  return mapPoints(svg, (p) => {
    const q: Pt = [centre + (p[0] - centre) * k, p[1]];
    const a = byLeg(rig, pose, legs[0], q);
    const b = byLeg(rig, pose, legs[1], q);
    // The front edge goes with the leg ahead, the back edge with the one behind.
    const ahead = smooth(-AHEAD, AHEAD, b[0] - a[0]);
    const g = smooth(ACROSS[0], ACROSS[1], across(rows, p));
    const wb = ahead * g + (1 - ahead) * (1 - g);
    const leg: Pt = [a[0] + (b[0] - a[0]) * wb, a[1] + (b[1] - a[1]) * wb];
    const body = byBody(rig, pose, q);
    const wl = smooth(hip + HIP_BAND[0], hip + HIP_BAND[1], p[1]);
    return [body[0] + (leg[0] - body[0]) * wl, body[1] + (leg[1] - body[1]) * wl];
  });
}
