import { rotate, type Pt } from './chain.js';
import { bodyWidth } from './gait.js';
import type { Pose } from './motion.js';
import { rigPart, type Rig } from './rigs.js';
import { n, spanAt } from './svg.js';

/**
 * Drawings bent point by point, the way 2D rigs skin a mesh to bones, rather than cut at a
 * joint and turned in two stiff halves: an arm at the elbow, a body along its spine, a skirt
 * between the legs (skirt.ts). Each point of the drawing turns by its own share of the
 * joint's turn, nothing below the joint's band and all of it past it, so the outline curves
 * round the joint instead of folding along a cut with a disc over it.
 */

export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The longest stretch of a drawing left straight when it is bent (box units). */
const STEP = 4;

/**
 * Over how far either side of the elbow an arm takes up its bend, as a share of its width
 * there, and the least and most of it (box units). Much wider, the arm bends like rubber.
 */
const ELBOW_SPREAD = 0.9;
const ELBOW_LEAST = 5;
const ELBOW_MOST = 20;
/**
 * The inside of the elbow folds over itself once the band turns faster than about a radian
 * per half-width of arm, so a deep bend (a hand to the mouth) spreads its band wider: this
 * much of the arm's width per radian of the bend.
 */
const ELBOW_FOLD = 0.45;

/**
 * An arm bent at the elbow (`Pose.bend`), in its own frame: the forearm turns about the
 * elbow, the upper arm stays, and the stretch round the elbow shares the turn out along it.
 */
export function bendArm(svg: string, rig: Rig, pose: Pose, name: string): string {
  const elbow = rig.bends[name];
  const bend = pose.bend[name] ?? 0;
  if (!elbow || !bend || !svg) return svg;
  const [px, py] = rigPart(rig, name).pivot;
  const len = Math.hypot(elbow[0] - px, elbow[1] - py) || 1;
  const along: Pt = [(elbow[0] - px) / len, (elbow[1] - py) / len];
  const span = spanAt(svg, elbow[1], elbow[0]);
  const width = span ? span[1] - span[0] : 12;
  const share = Math.max(ELBOW_SPREAD, (ELBOW_FOLD * Math.abs(bend) * Math.PI) / 180);
  const spread = Math.min(ELBOW_MOST, Math.max(ELBOW_LEAST, share * width));
  return mapPoints(
    svg,
    (p) => {
      const past = (p[0] - elbow[0]) * along[0] + (p[1] - elbow[1]) * along[1];
      const w = smooth(-spread, spread, past);
      return w ? rotate(p, bend * w, elbow) : p;
    },
    STEP
  );
}

/** The share of a bend from the hips the pelvis takes; the spine curves through the rest. */
const PELVIS = 0.55;
/** How far up from the hips toward the shoulders the spine curves; the chest above is stiff. */
const SPINE = 0.75;
/** Below the hips, over how far (box units) what hangs there (a kurta) comes to hang. */
const HANG_BAND = 14;

/**
 * How far a point of the torso at height `y` turns about the hips (the torso's pivot), in
 * degrees: the chest by the torso's whole turn (`Pose.rot.torso`), so the head and arms stay
 * on it; the hips by the pelvis's share; the back between them curving. Below the hips,
 * what hangs there comes round to hang (`Pose.bend.torso`), or goes with the pelvis.
 */
export function spineTurn(rig: Rig, pose: Pose, y: number): number {
  const rot = pose.rot.torso ?? 0;
  const bend = pose.bend.torso ?? 0;
  if (!rot && !bend) return 0;
  const hip = rigPart(rig, 'torso').pivot[1];
  const arms = ['armL', 'armR'].filter((a) => rig.parts[a]).map((a) => rig.parts[a].pivot[1]);
  const shoulders = arms.length ? arms.reduce((s, v) => s + v, 0) / arms.length : hip - 100;
  const pelvis = rot * PELVIS;
  if (y <= hip) return pelvis + (rot - pelvis) * smooth(hip, hip - SPINE * (hip - shoulders), y);
  return pelvis + ((bend ? rot + bend : pelvis) - pelvis) * smooth(hip, hip + HANG_BAND, y);
}

/**
 * The torso bent along its spine, in its own frame: drawn through its usual transform (the
 * body narrowed with its turn, then turned whole about the hips), each point lands where
 * `spineTurn` would carry it instead of where the whole turn would.
 */
export function bendTorso(svg: string, rig: Rig, pose: Pose): string {
  const rot = pose.rot.torso ?? 0;
  if ((!rot && !pose.bend.torso) || !svg) return svg;
  const pivot = rigPart(rig, 'torso').pivot;
  const k = bodyWidth(rig, pose);
  const c = rig.turn?.centre ?? rig.width / 2;
  return mapPoints(
    svg,
    (p) => {
      const d = spineTurn(rig, pose, p[1]) - rot;
      if (Math.abs(d) < 0.01) return p;
      const q = rotate([c + (p[0] - c) * k, p[1]], d, pivot);
      return [c + (q[0] - c) / k, q[1]];
    },
    STEP
  );
}

/** The numbers of an absolute path's points, with which of them are x and which y. */
const PATH_ARGS: Record<string, number> = { M: 2, L: 2, T: 2, C: 6, S: 4, Q: 4, A: 7, H: 1, V: 1 };

/**
 * Every point an SVG fragment is drawn through, moved by `f`: each point of an absolute
 * path, the ends of lines, polygon points, and the centre of any other shape (moved whole).
 * A path written with relative commands is moved by its first point. With `step`, a rect, a
 * line and every stretch of a path longer than that are first cut into pieces that long, so
 * a bend curves along them instead of only moving their ends.
 */
export function mapPoints(svg: string, f: (p: Pt) => Pt, step?: number): string {
  const src = step ? refined(svg, step) : svg;
  return src.replace(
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
export function pointsOf(svg: string): Pt[] {
  const pts: Pt[] = [];
  mapPoints(svg, (p) => {
    pts.push(p);
    return p;
  });
  return pts;
}

const REFINED = new Map<string, string>();

/** The fragment with rects and lines as paths and every long stretch cut (`mapPoints`). */
function refined(svg: string, step: number): string {
  const key = `${step}|${svg}`;
  const known = REFINED.get(key);
  if (known !== undefined) return known;
  const out = svg.replace(
    /<(rect|line|path)\b([^>]*?)(\/?)>/g,
    (whole, tag: string, attrs: string, close: string) => {
      const a: Record<string, number> = {};
      for (const [, k, v] of attrs.matchAll(/\b([\w-]+)='([^']*)'/g)) a[k] = parseFloat(v);
      const without = (names: string[]) =>
        // Not \b: `width` would match inside `stroke-width`.
        attrs.replace(new RegExp(`\\s*(?<![\\w-])(?:${names.join('|')})='[^']*'`, 'g'), '');
      if (tag === 'path') {
        return `<path${attrs.replace(/\bd='([^']*)'/, (_, d: string) => `d='${cutPath(d, step)}'`)}${close}>`;
      }
      if (!close) return whole;
      if (tag === 'line') {
        if (![a.x1, a.y1, a.x2, a.y2].every(Number.isFinite)) return whole;
        const d = cutPath(`M ${a.x1} ${a.y1} L ${a.x2} ${a.y2}`, step);
        // A line has no fill; a path does unless told.
        const fill = /\bfill=/.test(attrs) ? '' : ` fill='none'`;
        return `<path${without(['x1', 'y1', 'x2', 'y2'])}${fill} d='${d}'/>`;
      }
      const [x, y, w, h] = [a.x || 0, a.y || 0, a.width, a.height];
      if (!(w > 0 && h > 0) || / transform=/.test(attrs)) return whole;
      const rx = Math.min(w / 2, a.rx ?? a.ry ?? 0);
      const ry = Math.min(h / 2, a.ry ?? a.rx ?? 0);
      const arc = (ex: number, ey: number) => (rx && ry ? `A ${rx} ${ry} 0 0 1 ${ex} ${ey} ` : '');
      const d =
        `M ${x + rx} ${y} L ${x + w - rx} ${y} ${arc(x + w, y + ry)}L ${x + w} ${y + h - ry} ` +
        `${arc(x + w - rx, y + h)}L ${x + rx} ${y + h} ${arc(x, y + h - ry)}L ${x} ${y + ry} ` +
        `${arc(x + rx, y)}Z`;
      return `<path${without(['x', 'y', 'width', 'height', 'rx', 'ry'])} d='${cutPath(d, step)}'/>`;
    }
  );
  if (REFINED.size > 256) REFINED.clear();
  REFINED.set(key, out);
  return out;
}

/** Split the cubic p0..p3 at t: its two halves. */
function split(p: Pt[], t: number): [Pt[], Pt[]] {
  const l = (a: Pt, b: Pt): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const [a, b, c] = [l(p[0], p[1]), l(p[1], p[2]), l(p[2], p[3])];
  const [d, e] = [l(a, b), l(b, c)];
  const m = l(d, e);
  return [
    [p[0], a, d, m],
    [m, e, c, p[3]],
  ];
}

/**
 * An absolute path as M, L, C, A and Z only, every line and curve cut into pieces at most
 * `step` long (a quadratic raised to a cubic, a smooth curve's mirrored control written
 * out). A relative path is left as it is: it only moves whole.
 */
function cutPath(d: string, step: number): string {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d*\.\d+|\d+\.?)(?:e-?\d+)?/g) ?? [];
  if (tokens.some((t) => /[a-y]/.test(t) && t.length === 1 && t !== 'e')) return d;
  const out: string[] = [];
  const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  let cmd = '';
  let cur: Pt = [0, 0];
  let start: Pt = [0, 0];
  // The last control point, for a smooth curve's mirror: a cubic's second, a quadratic's.
  let lastC: Pt | undefined;
  let lastQ: Pt | undefined;
  const line = (to: Pt) => {
    const pieces = Math.min(64, Math.ceil(dist(cur, to) / step));
    for (let s = 1; s <= pieces; s++) {
      const u = s / pieces;
      out.push(`L ${n(cur[0] + (to[0] - cur[0]) * u)} ${n(cur[1] + (to[1] - cur[1]) * u)}`);
    }
    cur = to;
  };
  const cubic = (c1: Pt, c2: Pt, to: Pt) => {
    const pieces = Math.min(32, Math.ceil((dist(cur, c1) + dist(c1, c2) + dist(c2, to)) / step));
    let rest: Pt[] = [cur, c1, c2, to];
    for (let s = pieces; s >= 1; s--) {
      const [head, tail] = s > 1 ? split(rest, 1 / s) : [rest, rest];
      out.push(
        `C ${head
          .slice(1)
          .map((p) => `${n(p[0])} ${n(p[1])}`)
          .join(' ')}`
      );
      rest = tail;
    }
    cur = to;
  };
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[A-Za-z]$/.test(t)) {
      cmd = t;
      i++;
      if (cmd === 'Z' || cmd === 'z') {
        if (dist(cur, start) > step) line(start);
        out.push('Z');
        cur = start;
        lastC = lastQ = undefined;
      }
      continue;
    }
    const k = PATH_ARGS[cmd];
    if (!k) {
      i++;
      continue;
    }
    const a = tokens.slice(i, i + k).map(Number);
    i += k;
    const pt = (j: number): Pt => [a[j], a[j + 1]];
    let c: Pt | undefined;
    let q: Pt | undefined;
    if (cmd === 'M') {
      cur = start = pt(0);
      out.push(`M ${n(cur[0])} ${n(cur[1])}`);
      cmd = 'L';
    } else if (cmd === 'L' || cmd === 'H' || cmd === 'V') {
      line(cmd === 'H' ? [a[0], cur[1]] : cmd === 'V' ? [cur[0], a[0]] : pt(0));
    } else if (cmd === 'C' || cmd === 'S') {
      const c1: Pt =
        cmd === 'C' ? pt(0) : lastC ? [2 * cur[0] - lastC[0], 2 * cur[1] - lastC[1]] : cur;
      c = cmd === 'C' ? pt(2) : pt(0);
      cubic(c1, c, cmd === 'C' ? pt(4) : pt(2));
    } else if (cmd === 'Q' || cmd === 'T') {
      q = cmd === 'Q' ? pt(0) : lastQ ? [2 * cur[0] - lastQ[0], 2 * cur[1] - lastQ[1]] : cur;
      const to = cmd === 'Q' ? pt(2) : pt(0);
      const third = (from: Pt): Pt => [
        from[0] + ((q![0] - from[0]) * 2) / 3,
        from[1] + ((q![1] - from[1]) * 2) / 3,
      ];
      cubic(third(cur), third(to), to);
    } else if (cmd === 'A') {
      cur = pt(5);
      out.push(`A ${a.map(n).join(' ')}`);
    }
    lastC = c;
    lastQ = q;
  }
  return out.join(' ');
}
