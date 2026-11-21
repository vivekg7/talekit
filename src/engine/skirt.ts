import { rotate, type Pt } from './chain.js';
import { bodyWidth, partOffset, swingOf } from './gait.js';
import type { Pose } from './motion.js';
import { rigPart, type Rig } from './rigs.js';
import { n } from './svg.js';

/**
 * A skirt or sari drawn once (the humanoid's `skirt` part) and bent by both legs, the way
 * 2D rigs skin a mesh to bones, rather than cut into stiff pieces that each swing with one
 * leg. Every point of the drawing moves by a blend of where the torso and each leg would
 * carry it: above the hips it goes with the body; below, its front edge follows whichever
 * leg is ahead and its back edge the one behind, so a stride pulls the cloth taut between
 * the knees and the hem stays one line. The bend at a knee is shared out over a stretch of
 * the cloth round it, so the fabric curves there instead of folding along a cut.
 */

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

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

/** Where the torso carries a point (the skirt hangs from its hips; the torso has no parent). */
function byBody(rig: Rig, pose: Pose, p: Pt): Pt {
  const { pivot } = rigPart(rig, 'torso');
  const q = rotate(p, pose.rot.torso ?? 0, pivot);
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

/** The numbers of an absolute path's points, with which of them are x and which y. */
const PATH_ARGS: Record<string, number> = { M: 2, L: 2, T: 2, C: 6, S: 4, Q: 4, A: 7, H: 1, V: 1 };

/**
 * Every point an SVG fragment is drawn through, moved by `f`: each point of an absolute
 * path, the ends of lines, polygon points, and the centre of any other shape (moved whole).
 * A path written with relative commands is moved by its first point.
 */
function mapPoints(svg: string, f: (p: Pt) => Pt): string {
  return svg.replace(
    /<(\w+)([^>]*?)(\/?)>/g,
    (whole, tag: string, attrs: string, close: string) => {
      if (tag === 'path') {
        return `<path${attrs.replace(/\bd='([^']*)'/, (_, d: string) => `d='${mapPath(d, f)}'`)}${close}>`;
      }
      if (tag === 'polygon' || tag === 'polyline') {
        return `<${tag}${attrs.replace(/\bpoints='([^']*)'/, (_, ps: string) => {
          const v = ps
            .trim()
            .split(/[\s,]+/)
            .map(Number);
          const out: string[] = [];
          for (let i = 0; i + 1 < v.length; i += 2)
            out.push(
              f([v[i], v[i + 1]])
                .map(n)
                .join(',')
            );
          return `points='${out.join(' ')}'`;
        })}${close}>`;
      }
      const num = (k: string) =>
        parseFloat(attrs.match(new RegExp(`\\b${k}='([^']*)'`))?.[1] ?? '');
      let c: Pt | undefined;
      if (tag === 'circle' || tag === 'ellipse') c = [num('cx'), num('cy')];
      else if (tag === 'rect') c = [num('x') + num('width') / 2, num('y') + num('height') / 2];
      else if (tag === 'line') c = [(num('x1') + num('x2')) / 2, (num('y1') + num('y2')) / 2];
      if (!close || !c || !c.every(Number.isFinite)) return whole;
      const [x, y] = f(c);
      return `<g transform='translate(${n(x - c[0])} ${n(y - c[1])})'>${whole}</g>`;
    }
  );
}

function mapPath(d: string, f: (p: Pt) => Pt): string {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d*\.\d+|\d+\.?)(?:e-?\d+)?/g) ?? [];
  if (tokens.some((t) => /[a-y]/.test(t) && t.length === 1 && t !== 'e')) {
    // Relative: move it whole by its first point.
    const x = parseFloat(tokens[1]);
    const y = parseFloat(tokens[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return d;
    const [mx, my] = f([x, y]);
    return d.replace(
      /^\s*[Mm]\s*-?[\d.]+(?:e-?\d+)?[\s,]*-?[\d.]+(?:e-?\d+)?/,
      `M ${n(mx)} ${n(my)}`
    );
  }
  const out: string[] = [];
  let cmd = '';
  let cur: Pt = [0, 0];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[A-Za-z]$/.test(t)) {
      cmd = t;
      i++;
      if (cmd === 'Z' || cmd === 'z') out.push('Z');
      continue;
    }
    const k = PATH_ARGS[cmd];
    if (!k) {
      i++;
      continue;
    }
    const a = tokens.slice(i, i + k).map(Number);
    i += k;
    if (cmd === 'H' || cmd === 'V') {
      cur = cmd === 'H' ? [a[0], cur[1]] : [cur[0], a[0]];
      out.push('L', ...f(cur).map(n));
      continue;
    }
    if (cmd === 'A') {
      cur = [a[5], a[6]];
      out.push('A', ...a.slice(0, 5).map(n), ...f(cur).map(n));
      continue;
    }
    out.push(cmd);
    for (let j = 0; j < k; j += 2) out.push(...f([a[j], a[j + 1]]).map(n));
    cur = [a[k - 2], a[k - 1]];
    // A moveto's extra pairs are linetos.
    if (cmd === 'M') cmd = 'L';
  }
  return out.join(' ');
}

/** All the points `mapPoints` would move, in the drawing's coordinates. */
function pointsOf(svg: string): Pt[] {
  const pts: Pt[] = [];
  mapPoints(svg, (p) => {
    pts.push(p);
    return p;
  });
  return pts;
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
