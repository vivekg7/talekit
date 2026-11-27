import { clamp01, easeInOut, easeOut, hash01, TAU, wrap } from './easing.js';
import { uiScale } from './format.js';
import { DEFAULT_LINE_COLOR as LINE } from './outline.js';
import { n } from './svg.js';
import type { Effect } from './types.js';
import { mix } from './weather.js';

/**
 * Moving things placed in a scene (fire, smoke, mist, a waterfall, the sea, a river, the sun), drawn by
 * the engine as functions of shot time in the coordinates of the plane they belong to.
 * Like the weather, every value comes from time and `hash01`, so any frame stands alone.
 */

/**
 * The planes an effect is drawn on. `over` is not one a scene names: it is where a mist
 * left to its default goes, on the stage over the cast and under the `foreground`, so a
 * breath shows over the sleeper it falls on and a mist rising to the roof passes behind
 * beams painted there.
 */
export type EffectLayer = 'far' | 'stage' | 'over' | 'front' | 'near';

export const effectLayer = (e: Effect): EffectLayer =>
  e.layer ?? (e.kind === 'sun' ? 'far' : e.kind === 'mist' ? 'over' : 'stage');

/** How an effect is being looked at: the plane's zoom now, and whether lines show finished. */
export interface EffectView {
  /** The camera's zoom on this plane, for lines that keep their width on screen. */
  zoom?: number;
  /** Draw every `draw` line whole, wherever its pen is (the scene sheet). */
  finished?: boolean;
  /**
   * Leave out of the stage plane what stands among the actors (`standing`), all but the
   * glow it lays on the floor: the frame draws it in depth order with them.
   */
  among?: boolean;
}

/**
 * An effect that stands on the ground at its x, y among the actors, drawn in depth order
 * with them: a fire on the stage, so whoever sits behind it is behind its flames and whoever
 * is in front of it in front. Smoke rises from a chimney or a flame's tip, a waterfall pours
 * off a lip, the sea and a river lie flat: all stay behind everyone.
 */
export const standsAmong = (e: Effect): boolean => e.kind === 'fire' && effectLayer(e) === 'stage';

/** Each effect standing among the actors (`standsAmong`) now, with the floor y it stands on. */
export function standingEffects(
  effects: Effect[],
  t: number,
  wind: number,
  W: number,
  H: number
): { y: number; svg: string }[] {
  const k = uiScale({ width: W, height: H });
  return effects
    .map((e, i) =>
      standsAmong(e)
        ? { y: e.y ?? 0, svg: fire(e, `tk-fx-stage-${i}`, t, wind, k, 'standing') }
        : undefined
    )
    .filter((x) => x !== undefined)
    .sort((a, b) => a.y - b.y);
}

/**
 * Every effect of the scene on one plane at time t. `wind` (-1..1) leans flames and carries
 * smoke and sparks; `W` is the frame width, for waves that span it.
 */
export function effectsSvg(
  effects: Effect[],
  layer: EffectLayer,
  t: number,
  wind: number,
  W: number,
  H: number,
  view: EffectView = {}
): string {
  const k = uiScale({ width: W, height: H });
  return effects
    .map((e, i) => {
      if (effectLayer(e) !== layer) return '';
      const id = `tk-fx-${layer}-${i}`;
      switch (e.kind) {
        case 'fire':
          return fire(e, id, t, wind, k, view.among && standsAmong(e) ? 'ground' : 'all');
        case 'smoke':
          return smoke(e, id, t, wind, k);
        case 'mist':
          return mist(e, id, view.finished ? e.start + 0.85 * e.duration : t, k);
        case 'waterfall':
          return waterfall(e, id, t, k);
        case 'waves':
          return waves(e, id, t, W, k);
        case 'river':
          return river(e, id, t, k);
        case 'sun':
          return sun(e, id, t, k);
        case 'draw':
          return drawLine(e, id, view.finished ? Infinity : t, k, view.zoom ?? 1);
      }
    })
    .join('');
}

/** Light a fire throws: where from, how far it reaches, and how bright it is now (0..1). */
export interface FireLight {
  x: number;
  y: number;
  radius: number;
  strength: number;
}

/**
 * The fires on the stage (behind or in front of the actors) as lights, flickering with the
 * same wobble that drives their flames, so the light pulses when the fire does.
 */
export function fireLights(effects: Effect[], t: number, W: number, H: number): FireLight[] {
  const k = uiScale({ width: W, height: H });
  const out: FireLight[] = [];
  effects.forEach((e, i) => {
    const layer = effectLayer(e);
    if (e.kind !== 'fire' || (layer !== 'stage' && layer !== 'front')) return;
    const s = e.size * k;
    out.push({
      x: e.x ?? 0,
      y: (e.y ?? 0) - 50 * s,
      radius: 340 * s,
      strength: 0.85 + 0.15 * wobble(t, `tk-fx-${layer}-${i}:f`),
    });
  });
  return out;
}

/** Sum of sines at unrelated rates: a wobble that never visibly repeats. */
const wobble = (t: number, seed: string) =>
  0.5 * Math.sin(TAU * (1.3 + 0.4 * hash01(seed + 'a')) * t + TAU * hash01(seed + 'p')) +
  0.3 * Math.sin(TAU * (2.9 + 0.6 * hash01(seed + 'b')) * t + TAU * hash01(seed + 'q')) +
  0.2 * Math.sin(TAU * (5.3 + 0.9 * hash01(seed + 'c')) * t + TAU * hash01(seed + 'r'));

/** A flame tongue standing on (x, y), `w` wide and `h` tall, its tip pushed sideways by `lean`. */
function tongue(x: number, y: number, w: number, h: number, lean: number): string {
  const tx = x + lean;
  const ty = y - h;
  return (
    `M${n(x - w / 2)} ${n(y)}` +
    ` C${n(x - w / 2)} ${n(y - h * 0.45)} ${n(tx - w * 0.38 + lean * 0.2)} ${n(y - h * 0.62)} ${n(tx)} ${n(ty)}` +
    ` C${n(tx + w * 0.38 + lean * 0.2)} ${n(y - h * 0.62)} ${n(x + w / 2)} ${n(y - h * 0.45)} ${n(x + w / 2)} ${n(y)}` +
    ` Q${n(x)} ${n(y + w * 0.22)} ${n(x - w / 2)} ${n(y)} Z`
  );
}

/**
 * A campfire: crossed logs, a glow on the ground, three nested flames (red, orange,
 * yellow) and a couple of side tongues, each flickering on its own, and sparks rising.
 */
function fire(
  e: Effect,
  id: string,
  t: number,
  wind: number,
  k: number,
  part: 'all' | 'ground' | 'standing' = 'all'
): string {
  const s = e.size * k;
  const x = e.x ?? 0;
  const y = e.y ?? 0;
  const seed = `${id}:`;
  const flick = wobble(t, seed + 'f');
  const lean = (wind * 26 + 9 * wobble(t, seed + 'l')) * s;
  // The glow on the ground lies on the floor, under everyone; the rest stands up off it.
  const glow =
    `<defs><radialGradient id='${id}-glow'><stop offset='0' stop-color='#ffb347' stop-opacity='0.55'/>` +
    `<stop offset='1' stop-color='#ffb347' stop-opacity='0'/></radialGradient></defs>` +
    `<ellipse cx='${n(x)}' cy='${n(y - 4 * s)}' rx='${n((120 + 8 * flick) * s)}' ry='${n((42 + 3 * flick) * s)}' fill='url(#${id}-glow)'/>`;
  if (part === 'ground') return `<g class='fire-glow'>${glow}</g>`;
  let out = part === 'all' ? glow : '';
  const log = (angle: number, color: string) =>
    `<g transform='translate(${n(x)} ${n(y - 9 * s)}) rotate(${angle})'>` +
    `<rect x='${n(-50 * s)}' y='${n(-8 * s)}' width='${n(100 * s)}' height='${n(16 * s)}' rx='${n(8 * s)}' fill='${color}' stroke='${LINE}' stroke-width='${n(3 * k)}'/>` +
    `<ellipse cx='${n(44 * s)}' cy='0' rx='${n(5 * s)}' ry='${n(7 * s)}' fill='#c99a6b' stroke='${LINE}' stroke-width='${n(2 * k)}'/></g>`;
  if (e.logs) out += log(-14, '#6e4327');
  // Side tongues first, then the main flame outside in.
  const side = (dx: number, h: number, tag: string) => {
    const w = wobble(t, seed + tag);
    return `<path d='${tongue(x + dx * s, y - 10 * s, 26 * s, (h + 14 * w) * s, lean * 0.7 + 5 * w * s)}' fill='#e4572e'/>`;
  };
  out += side(-26, 60, 's1') + side(24, 52, 's2');
  const layers: [number, number, string, string][] = [
    [64, 112, '#e4572e', 'o'],
    [46, 82, '#f7931e', 'm'],
    [26, 52, '#ffd23f', 'i'],
  ];
  for (const [w, h, color, tag] of layers) {
    const f = wobble(t, seed + tag);
    out += `<path d='${tongue(x, y - 8 * s, (w + 4 * f) * s, (h + 12 * f) * s, lean * (h / 112))}' fill='${color}'/>`;
  }
  if (e.logs) out += log(16, '#7a4a2a');
  // Sparks: each rises, wobbling, carried by the wind, and fades.
  for (let i = 0; i < 7; i++) {
    const h = (key: string) => hash01(`${seed}spark:${i}:${key}`);
    const period = 1.1 + 0.8 * h('T');
    const u = (t / period + h('p')) % 1;
    const sx =
      x + (h('x') - 0.5) * 40 * s + (wind * 90 + 14 * Math.sin(TAU * (u * 2 + h('w')))) * u * s;
    const sy = y - (40 + 150 * u) * s;
    out += `<circle cx='${n(sx)}' cy='${n(sy)}' r='${n(2.4 * s * (1 - 0.5 * u))}' fill='#ffd23f' fill-opacity='${n(1 - u)}'/>`;
  }
  return `<g class='fire'>${out}</g>`;
}

/** Puffs that rise from (x, y), swelling, drifting with the wind and fading. */
function smoke(e: Effect, id: string, t: number, wind: number, k: number): string {
  const s = e.size * k;
  const x = e.x ?? 0;
  const color = e.color ?? '#a3a8b0';
  const count = 7;
  const period = 4.2;
  let out = '';
  // Oldest first, so a newer puff is drawn over the one above it.
  const puffs = Array.from({ length: count }, (_, i) => ({ i, u: (t / period + i / count) % 1 }));
  for (const { i, u } of puffs.sort((a, b) => b.u - a.u)) {
    const h = (key: string) => hash01(`${id}:puff:${i}:${key}`);
    // Each puff wanders off the column a little and swells as it thins out.
    const px =
      x +
      (wind * 200 * u * u + (h('x') - 0.5) * 30 * u + 16 * Math.sin(TAU * (u * 1.2 + h('w')))) * s;
    const py = (e.y ?? 0) - 230 * u * s;
    const r = (8 + 46 * u) * s * (0.8 + 0.4 * h('r'));
    const o = 0.42 * clamp01(u * 5) * Math.pow(1 - u, 1.3);
    out += `<circle cx='${n(px)}' cy='${n(py)}' r='${n(r)}' fill-opacity='${n(o)}'/>`;
  }
  return `<g class='smoke' fill='${color}'>${out}</g>`;
}

/** How long a mist takes to thin away once it has reached its end, as a share of `duration`. */
const MIST_LINGER = 0.6;
/** When its tail lets go of the start (the breath ends, the spirit leaves the floor), the same way. */
const MIST_LETGO = 0.55;
const MIST_STRANDS = 9;
const MIST_STEPS = 44;

/** A smooth curve sampled densely, with the distance along it to each sample. */
interface Track {
  pts: [number, number][];
  at: number[];
  length: number;
}

const TRACKS = new WeakMap<object, Track>();

/** The Catmull-Rom curve through `points`, which passes through every one of them. */
function track(points: [number, number][]): Track {
  const known = TRACKS.get(points);
  if (known) return known;
  const P = (i: number) => points[Math.max(0, Math.min(points.length - 1, i))];
  const pts: [number, number][] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, d] = [P(i - 1), P(i), P(i + 1), P(i + 2)];
    for (let s = 0; s < 12; s++) {
      const u = s / 12;
      const f = (j: 0 | 1) =>
        0.5 *
        (2 * b[j] +
          (c[j] - a[j]) * u +
          (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * u * u +
          (3 * b[j] - a[j] - 3 * c[j] + d[j]) * u * u * u);
      pts.push([f(0), f(1)]);
    }
  }
  pts.push(points[points.length - 1]);
  const at = [0];
  for (let i = 1; i < pts.length; i++)
    at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const tr = { pts, at, length: Math.max(1e-6, at[at.length - 1]) };
  TRACKS.set(points, tr);
  return tr;
}

/** The point `u` (0..1) of the way along a track by length, and the unit normal there. */
function along(tr: Track, u: number): { x: number; y: number; nx: number; ny: number } {
  const d = clamp01(u) * tr.length;
  let lo = 0;
  let hi = tr.at.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (tr.at[mid] <= d) lo = mid;
    else hi = mid;
  }
  const [a, b] = [tr.pts[lo], tr.pts[hi]];
  const seg = tr.at[hi] - tr.at[lo];
  const f = seg > 0 ? (d - tr.at[lo]) / seg : 0;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  return { x: a[0] + dx * f, y: a[1] + dy * f, nx: -dy / len, ny: dx / len };
}

const smooth = (u: number) => u * u * (3 - 2 * u);

/**
 * Mist flowing along `points`: its head sets off from the first at `start` and reaches the
 * last after `duration`, slowing as it comes; past the middle its tail lets go of the start
 * and follows, and the whole thins away over a little more than half `duration` again. At
 * the end of the path it fades, so a mist sent through a smoke-hole leaves by it.
 *
 * Two parts, both blurred so no edge shows: a veil, a broad haze of overlapping discs, and
 * over it a few strands, thin ribbons that weave across each other in slow waves travelling
 * up the column, each pinched where it turns edge-on, so together they read as a twisting,
 * curling plume rather than as puffs. The strands glow with a wide blur of themselves.
 * Every shape carries its own fill-opacity: no group opacity, which resvg must give a canvas.
 */
function mist(e: Effect, id: string, t: number, k: number): string {
  const pts = e.points ?? [];
  if (pts.length < 2) return '';
  const p = (t - e.start) / e.duration;
  if (p <= 0 || p >= 1 + MIST_LINGER) return '';
  const tr = track(pts);
  const W = (e.width ?? 60) * k;
  const age = t - e.start;
  const head = easeOut(clamp01(p));
  const tail = 0.92 * easeInOut(clamp01((p - MIST_LETGO) / (1 + MIST_LINGER - MIST_LETGO)));
  const life = e.opacity * smooth(clamp01(p / 0.15)) * (1 - smooth(clamp01((p - 1) / MIST_LINGER)));
  if (life < 0.005 || head - tail < 1e-3) return '';
  // How much of it there is u of the way along: soft at its head and tail, gone at the end.
  const body = (u: number, h: number) =>
    smooth(clamp01((h - u) / 0.22)) *
    smooth(clamp01((u - tail) / 0.08)) *
    (1 - smooth(clamp01((u - 0.78) / 0.22)));
  // Broadest a little way out, then narrowing to the end.
  const breadth = (u: number) => W * (0.45 + 0.55 * smooth(clamp01(u / 0.25))) * (1 - 0.6 * u);
  // The column sways slowly about its path, held at both ends so it leaves where it should.
  // No wind: the path is the author's, and a mist is mostly indoors, where the wind is not.
  const sway = TAU * hash01(`${id}:sway`);
  const centre = (u: number) => {
    const c = along(tr, u);
    const off = W * 1.2 * u * (1 - u) * Math.sin(TAU * (0.06 * age + 0.9 * u) + sway);
    return { ...c, x: c.x + c.nx * off, y: c.y + c.ny * off };
  };
  const base = e.color ?? '#e4ecf7';

  let veil = '';
  const discs = Math.min(60, Math.max(6, Math.ceil(((head - tail) * tr.length) / (W * 0.35))));
  for (let i = 0; i <= discs; i++) {
    const u = tail + ((head - tail) * i) / discs;
    const o = life * 0.13 * body(u, head);
    if (o < 0.003) continue;
    const c = centre(u);
    veil += `<circle cx='${n(c.x)}' cy='${n(c.y)}' r='${n(breadth(u) * 0.55)}' fill-opacity='${n(o)}'/>`;
  }

  let strands = '';
  for (let j = 0; j < MIST_STRANDS; j++) {
    const g = (key: string) => hash01(`${id}:strand:${j}:${key}`);
    const tip = head - 0.1 * g('h');
    if (tip <= tail) continue;
    const lane = ((j + 0.5) / MIST_STRANDS - 0.5) * 0.6;
    const amp = 0.18 + 0.22 * g('a');
    const wave = W * (2.2 + 1.6 * g('l'));
    const hz = 0.07 + 0.08 * g('f');
    const thick = 0.035 + 0.05 * g('t');
    const ph = g('p');
    const left: string[] = [];
    const right: string[] = [];
    for (let s = 0; s <= MIST_STEPS; s++) {
      const u = tail + ((tip - tail) * s) / MIST_STEPS;
      const phase = TAU * ((u * tr.length) / wave - hz * age + ph);
      const b = breadth(u);
      const c = centre(u);
      const side = b * (lane + amp * (0.6 + 0.8 * u) * Math.sin(phase));
      const half = b * thick * (0.35 + 0.65 * (0.5 + 0.5 * Math.cos(phase))) * body(u, tip);
      left.push(`${n(c.x + c.nx * (side + half))} ${n(c.y + c.ny * (side + half))}`);
      right.push(`${n(c.x + c.nx * (side - half))} ${n(c.y + c.ny * (side - half))}`);
    }
    const o = life * (0.3 + 0.25 * g('o'));
    strands += `<path d='M${left.join(' L')} L${right.reverse().join(' L')} Z' fill-opacity='${n(o)}'/>`;
  }
  if (!veil && !strands) return '';

  // The filters' regions cover the whole path and the blur round it: one cut short shows an edge.
  const glow = W * 0.22;
  const margin = W * 1.2 + 3 * glow + 60 * k;
  const xs = tr.pts.map((q) => q[0]);
  const ys = tr.pts.map((q) => q[1]);
  const region = (fid: string) =>
    `<filter id='${fid}' filterUnits='userSpaceOnUse' x='${n(Math.min(...xs) - margin)}' y='${n(Math.min(...ys) - margin)}'` +
    ` width='${n(Math.max(...xs) - Math.min(...xs) + 2 * margin)}' height='${n(Math.max(...ys) - Math.min(...ys) + 2 * margin)}' color-interpolation-filters='sRGB'>`;
  return (
    `<g class='mist'><defs>` +
    region(`${id}-veil`) +
    `<feGaussianBlur stdDeviation='${n(W * 0.28)}'/></filter>` +
    region(`${id}-glow`) +
    `<feGaussianBlur in='SourceGraphic' stdDeviation='${n(Math.max(1.2 * k, W * 0.04))}' result='soft'/>` +
    `<feGaussianBlur in='SourceGraphic' stdDeviation='${n(glow)}' result='halo'/>` +
    `<feMerge><feMergeNode in='halo'/><feMergeNode in='halo'/><feMergeNode in='soft'/></feMerge></filter></defs>` +
    (veil ? `<g filter='url(#${id}-veil)' fill='${base}'>${veil}</g>` : '') +
    (strands
      ? `<g filter='url(#${id}-glow)' fill='${mix(base, '#ffffff', 0.6)}'>${strands}</g>`
      : '') +
    `</g>`
  );
}

/**
 * A waterfall from the lip at (x, y) down `height`: a sheet of water widening a little as it
 * falls, with streaks pouring down it (dashes scrolling along lines), a bright lip, and at
 * the foot churning foam, ripples and mist rising.
 */
function waterfall(e: Effect, id: string, t: number, k: number): string {
  const x = e.x ?? 0;
  const y = e.y ?? 0;
  const w = (e.width ?? 120) * k;
  const h = (e.height ?? 300) * k;
  const color = e.color ?? '#7cc6ec';
  const spread = 0.06 * h;
  const foot = y + h;
  let out =
    `<defs><linearGradient id='${id}-sheet' x1='0' y1='0' x2='0' y2='1'>` +
    `<stop offset='0' stop-color='${mix(color, '#ffffff', 0.35)}'/><stop offset='1' stop-color='${color}'/></linearGradient></defs>` +
    `<path d='M${n(x - w / 2)} ${n(y)} L${n(x + w / 2)} ${n(y)} L${n(x + w / 2 + spread)} ${n(foot)} L${n(x - w / 2 - spread)} ${n(foot)} Z' fill='url(#${id}-sheet)'/>`;
  // Streaks: each line pours its dashes down at its own speed.
  const lines = Math.max(3, Math.round(w / (13 * k)));
  let streaks = '';
  for (let i = 0; i < lines; i++) {
    const g = (key: string) => hash01(`${id}:line:${i}:${key}`);
    const u = (i + 0.2 + 0.6 * g('x')) / lines - 0.5;
    const dash = (34 + 50 * g('d')) * k;
    const gap = (22 + 46 * g('g')) * k;
    const speed = (300 + 140 * g('s')) * k;
    streaks +=
      `<line x1='${n(x + u * w)}' y1='${n(y)}' x2='${n(x + u * (w + 2 * spread))}' y2='${n(foot)}'` +
      ` stroke-dasharray='${n(dash)} ${n(gap)}' stroke-dashoffset='${n(-(speed * t + g('o') * (dash + gap)))}' stroke-opacity='${n(0.4 + 0.3 * g('a'))}'/>`;
  }
  out += `<g stroke='#ffffff' stroke-width='${n(3 * k)}' stroke-linecap='round'>${streaks}</g>`;
  out += `<ellipse cx='${n(x)}' cy='${n(y)}' rx='${n(w / 2 + 4 * k)}' ry='${n(7 * k)}' fill='${mix(color, '#ffffff', 0.6)}'/>`;
  // Ripples spreading on the pool.
  for (let i = 0; i < 3; i++) {
    const u = (t / 1.6 + i / 3) % 1;
    const rx = (w / 2 + spread) * (1 + 0.9 * u);
    out += `<ellipse cx='${n(x)}' cy='${n(foot + 6 * k)}' rx='${n(rx)}' ry='${n(rx * 0.16)}' fill='none' stroke='#ffffff' stroke-width='${n(2.5 * k)}' stroke-opacity='${n(0.7 * (1 - u))}'/>`;
  }
  // Mist rising and spreading from the foot.
  for (let i = 0; i < 6; i++) {
    const g = (key: string) => hash01(`${id}:mist:${i}:${key}`);
    const u = (t / 2.4 + i / 6) % 1;
    const mx = x + (g('x') - 0.5) * (w + 2 * spread) * (1 + u);
    const r = (16 + 26 * u) * k;
    out += `<circle cx='${n(mx)}' cy='${n(foot - 50 * u * k)}' r='${n(r)}' fill='#ffffff' fill-opacity='${n(0.4 * (1 - u))}'/>`;
  }
  // Foam churning across the foot.
  const foam = Math.max(5, Math.round((w + 2 * spread) / (15 * k)));
  let puffs = '';
  for (let i = 0; i < foam; i++) {
    const g = (key: string) => hash01(`${id}:foam:${i}:${key}`);
    const fx = x - w / 2 - spread + ((i + 0.2 + 0.6 * g('x')) / foam) * (w + 2 * spread);
    // Churning: each puff swells and bobs on its own beat, some higher in the spray.
    const beat = Math.sin(TAU * (1.6 + 0.8 * g('f')) * t + TAU * g('p'));
    const r = (9 + 11 * g('r')) * k * (1 + 0.25 * beat);
    const fy = foot - (2 + 14 * g('y') + 5 * beat) * k;
    puffs += `<circle cx='${n(fx)}' cy='${n(fy)}' r='${n(r)}'/>`;
  }
  out += `<g fill='#f4fbff'>${puffs}</g>`;
  return `<g class='waterfall'>${out}</g>`;
}

/**
 * The sea between y (the far edge of the band) and y + height (the shore line): rows of
 * small crests that bob and drift, larger and slower toward the shore; every few seconds
 * a long swell rolls in and breaks, and its foam washes up past the shore line and slides
 * back, leaving the sand wet behind it.
 */
function waves(e: Effect, id: string, t: number, W: number, k: number): string {
  const x0 = e.x ?? -40;
  const x1 = e.width !== undefined ? x0 + e.width * k : W + 40;
  const top = e.y ?? 0;
  const depth = (e.height ?? 120) * k;
  const shore = top + depth;
  const color = e.color ?? '#ffffff';
  let out = '';
  const rows = 5;
  for (let r = 0; r < rows; r++) {
    const d = (r + 0.5) / rows; // 0 far, 1 near
    const ry = top + depth * Math.pow(d, 1.3) * 0.85;
    const len = (18 + 40 * d) * k;
    const amp = (2 + 6 * d) * k;
    const gap = (70 + 130 * d) * k;
    const drift = (r % 2 ? -1 : 1) * (6 + 10 * d) * k * t;
    const span = x1 - x0 + gap;
    const marks = Math.ceil(span / gap);
    let row = '';
    for (let i = 0; i < marks; i++) {
      const g = (key: string) => hash01(`${id}:crest:${r}:${i}:${key}`);
      const cx = x0 + wrap(i * gap + g('x') * gap * 0.5 + drift, span);
      // Each crest rises and sinks back in its own time.
      const life = Math.sin(TAU * (0.25 + 0.2 * g('f')) * t + TAU * g('p'));
      if (life <= 0) continue;
      const a = amp * life;
      row += `<path d='M${n(cx - len / 2)} ${n(ry)} Q${n(cx)} ${n(ry - a * 2)} ${n(cx + len / 2)} ${n(ry)}' stroke-opacity='${n(0.35 + 0.5 * life)}'/>`;
    }
    out += `<g stroke-width='${n((1.6 + 1.6 * d) * k)}'>${row}</g>`;
  }
  // The swell: a crest line rolling toward the shore, growing, then breaking into the wash.
  const period = 4.5;
  const u = (t / period) % 1;
  const roll = clamp01(u / 0.7);
  if (u < 0.7) {
    const sy = top + depth * (0.15 + 0.8 * roll);
    const amp = (3 + 9 * roll) * k;
    const wl = (90 + 60 * roll) * k;
    let d = '';
    for (let x = x0; x <= x1 + wl; x += wl / 6) {
      const yy = sy - amp * Math.max(0, Math.sin(TAU * (x / wl) + t));
      d += `${d ? ' L' : 'M'}${n(x)} ${n(yy)}`;
    }
    out += `<path d='${d}' stroke-width='${n((2 + 2.5 * roll) * k)}' stroke-opacity='${n(0.75 * Math.sin(Math.PI * roll))}'/>`;
  }
  // The wash: foam runs up past the shore line after the swell breaks, then slides back.
  const wash = u < 0.7 ? 0 : Math.sin((Math.PI * (u - 0.7)) / 0.3);
  const reach = 18 * k * Math.max(0.15, wash);
  const scallop = 26 * k;
  let edge = `M${n(x0)} ${n(shore)}`;
  for (let x = x0; x <= x1; x += scallop) {
    const bump = reach * (0.75 + 0.25 * Math.sin(x * 0.07 + 2 * t));
    edge += ` Q${n(x + scallop / 2)} ${n(shore + bump * 1.35)} ${n(x + scallop)} ${n(shore + bump * 0.8)}`;
  }
  out +=
    `<path d='M${n(x0)} ${n(shore)} L${n(x1)} ${n(shore)} L${n(x1)} ${n(shore + 22 * k)} L${n(x0)} ${n(shore + 22 * k)} Z' fill='#000000' fill-opacity='0.07' stroke='none'/>` +
    `<path d='${edge} L${n(x1 + scallop)} ${n(shore - 3 * k)} L${n(x0)} ${n(shore - 3 * k)} Z' fill='${color}' fill-opacity='${n(0.55 + 0.3 * wash)}' stroke='none'/>`;
  return `<g class='waves' fill='none' stroke='${color}' stroke-linecap='round'>${out}</g>`;
}

/**
 * Water inside the outline `points` (a river, a pond): ripples, shallow arcs that drift with
 * the current and swell and fade each in its own time, and glints of light twinkling among
 * them. Each is placed by hash01 in the outline's box and carried by `flow` (px/s at the
 * bottom, slower toward the top, where the water is farther off and everything smaller),
 * wrapping round the box; the outline clips them, so none laps over a bank.
 */
function river(e: Effect, id: string, t: number, k: number): string {
  const pts = e.points ?? [];
  if (pts.length < 3) return '';
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const m = 70 * k; // margin outside the box, so a ripple drifts in from beyond the edge
  const x0 = Math.min(...xs) - m;
  const y0 = Math.min(...ys) - m;
  const bw = Math.max(...xs) + m - x0;
  const bh = Math.max(...ys) + m - y0;
  const top = Math.min(...ys);
  const depth = Math.max(1, Math.max(...ys) - top);
  const [fx, fy] = e.flow ?? [18, 0];
  const color = e.color ?? '#f4f7e4';
  // Where a mark is at t, and how near (0 far, 1 at the bottom) that is.
  const place = (key: string, slow: number) => {
    const u = hash01(`${key}:u`) * bw;
    const v = hash01(`${key}:v`) * bh;
    const near = clamp01((y0 + v - top) / depth);
    const speed = (0.35 + 0.65 * near) * slow;
    const x = x0 + wrap(u + fx * speed * t, bw);
    const y = y0 + wrap(v + fy * speed * t, bh);
    return { x, y, near: clamp01((y - top) / depth) };
  };
  const count = (spacing: number) =>
    Math.min(400, Math.round((bw * bh) / (spacing * spacing * k * k)));

  let ripples = '';
  for (let i = 0, many = count(46); i < many; i++) {
    const key = `${id}:ripple:${i}`;
    const g = (s: string) => hash01(`${key}:${s}`);
    const { x, y, near } = place(key, 1);
    const life = Math.sin(TAU * (0.16 + 0.14 * g('f')) * t + TAU * g('p'));
    if (life <= 0.05) continue;
    const scale = 0.45 + 0.8 * near;
    const len = (16 + 34 * g('l')) * k * scale;
    const rise = (1.5 + 2.5 * life) * k * scale;
    ripples +=
      `<path d='M${n(x - len / 2)} ${n(y)} q${n(len / 2)} ${n(-rise)} ${n(len)} 0'` +
      ` stroke-width='${n((1.3 + 1.3 * near) * k)}' stroke-opacity='${n(0.6 * life)}'/>`;
  }
  let glints = '';
  for (let i = 0, many = count(120); i < many; i++) {
    const key = `${id}:glint:${i}`;
    const g = (s: string) => hash01(`${key}:${s}`);
    const { x, y, near } = place(key, 1);
    const life = Math.sin(TAU * (0.5 + 0.5 * g('f')) * t + TAU * g('p'));
    if (life <= 0.2) continue;
    const len = (5 + 10 * g('l')) * k * (0.5 + 0.7 * near);
    glints +=
      `<path d='M${n(x - len / 2)} ${n(y)} h${n(len)}' stroke-width='${n(2.2 * k)}'` +
      ` stroke-opacity='${n(0.85 * life)}'/>`;
  }
  const outline = `M${pts.map(([px, py]) => `${n(px)} ${n(py)}`).join(' L')} Z`;
  return (
    `<g class='river'><defs><clipPath id='${id}-clip'><path d='${outline}'/></clipPath></defs>` +
    `<g clip-path='url(#${id}-clip)' fill='none' stroke-linecap='round'>` +
    `<g stroke='${color}'>${ripples}</g><g stroke='#fff6c8'>${glints}</g></g></g>`
  );
}

/** A sun: a soft halo that breathes, rays turning slowly and pulsing, and the disc. */
function sun(e: Effect, id: string, t: number, k: number): string {
  const x = e.x ?? 0;
  const y = e.y ?? 0;
  const r = 55 * e.size * k;
  const disc = e.color ?? '#ffd23f';
  const pulse = Math.sin(TAU * 0.4 * t);
  let rays = '';
  const count = 12;
  for (let i = 0; i < count; i++) {
    const long = i % 2 === 0;
    const len = r * (long ? 0.55 : 0.35) * (1 + 0.12 * Math.sin(TAU * 0.5 * t + i));
    const inner = r * 1.2;
    const half = (TAU / count) * 0.16;
    const a = (TAU * i) / count;
    const p = (ang: number, rad: number) =>
      `${n(x + Math.cos(ang) * rad)} ${n(y + Math.sin(ang) * rad)}`;
    rays += `<path d='M${p(a - half, inner)} L${p(a, inner + len)} L${p(a + half, inner)} Z'/>`;
  }
  return (
    `<g class='sun'>` +
    `<defs><radialGradient id='${id}-halo'><stop offset='0.35' stop-color='#fff3b0' stop-opacity='0.7'/>` +
    `<stop offset='1' stop-color='#fff3b0' stop-opacity='0'/></radialGradient></defs>` +
    `<circle cx='${n(x)}' cy='${n(y)}' r='${n(r * (2.7 + 0.12 * pulse))}' fill='url(#${id}-halo)'/>` +
    `<g transform='rotate(${n(6 * t)} ${n(x)} ${n(y)})' fill='${mix(disc, '#ffffff', 0.25)}' fill-opacity='0.9'>${rays}</g>` +
    `<circle cx='${n(x)}' cy='${n(y)}' r='${n(r)}' fill='${disc}' stroke='${mix(disc, '#e07a00', 0.5)}' stroke-width='${n(3 * k)}'/>` +
    `<circle cx='${n(x - r * 0.3)}' cy='${n(y - r * 0.3)}' r='${n(r * 0.28)}' fill='#ffffff' fill-opacity='0.35'/>` +
    `</g>`
  );
}

/** A drawn line is split into this many pieces at most, each in the colour at its middle. */
const DRAW_PIECES = 72;
/** How long the pen's glow takes to fade once the line is done. */
const PEN_FADE = 0.6;

/** The colour `u` (0..1) of the way along a line coloured by `colors`, spread evenly. */
export function colorAlong(colors: string[], u: number): string {
  if (colors.length === 1) return colors[0];
  const at = clamp01(u) * (colors.length - 1);
  const i = Math.min(colors.length - 2, Math.floor(at));
  return mix(colors[i], colors[i + 1], at - i);
}

/**
 * A line drawn on as the shot plays: the pen passes one point of `points` in the same time
 * each, from `start` over `duration`, so a script paces it by how closely it puts them.
 * What is drawn stays in the colour it was drawn in, so the pen changes colour as it goes;
 * the line is cut into pieces, each in the colour at its middle, under one opacity so the
 * pieces do not darken where they meet. `zoom` is the plane's, for a fixed width.
 */
function drawLine(e: Effect, id: string, t: number, k: number, zoom: number): string {
  const pts = e.points ?? [];
  const last = pts.length - 1;
  if (last < 1 || t <= e.start) return '';
  const reached = Math.min(last, ((t - e.start) / e.duration) * last);
  const colors = e.colors ?? [e.color ?? '#ffffff'];
  const width = ((e.width ?? 2) * (e.fixedWidth ? 1 : k)) / (e.fixedWidth ? zoom : 1);
  const whole = Math.floor(reached);
  const frac = reached - whole;
  // The pen's tip: between the last point it passed and the next.
  const tip: [number, number] =
    whole < last
      ? [
          pts[whole][0] + (pts[whole + 1][0] - pts[whole][0]) * frac,
          pts[whole][1] + (pts[whole + 1][1] - pts[whole][1]) * frac,
        ]
      : pts[last];
  const step = colors.length === 1 ? last : Math.max(1, Math.ceil(last / DRAW_PIECES));
  let lines = '';
  for (let a = 0; a < reached; a += step) {
    const b = Math.min(a + step, whole);
    const run = pts.slice(a, b + 1);
    if (b < a + step && b < reached) run.push(tip);
    if (run.length < 2) continue;
    // The colour at the piece's middle once it is whole, so the piece being drawn keeps it.
    const color = colorAlong(colors, (a + Math.min(step, last - a) / 2) / last);
    lines += `<polyline points='${run.map((p) => `${n(p[0])},${n(p[1])}`).join(' ')}' stroke='${color}'/>`;
  }
  const group =
    `<g fill='none' stroke-width='${n(width)}' stroke-linecap='round' stroke-linejoin='round'` +
    (e.opacity < 1 ? ` opacity='${n(e.opacity)}'` : '') +
    `>${lines}</g>`;
  if (!e.pen) return group;
  // The pen glows while it draws and fades out once it is done.
  const done = isFinite(t) ? t - (e.start + e.duration) : Infinity;
  const glow = done <= 0 ? 1 : 1 - clamp01(done / PEN_FADE);
  if (glow <= 0) return group;
  const color = colorAlong(colors, reached / last);
  const r = Math.max(width * 4, e.fixedWidth ? 7 / zoom : 7 * k);
  return (
    group +
    `<defs><radialGradient id='${id}-pen'><stop offset='0' stop-color='#ffffff' stop-opacity='${n(glow)}'/>` +
    `<stop offset='0.25' stop-color='${color}' stop-opacity='${n(0.8 * glow)}'/>` +
    `<stop offset='1' stop-color='${color}' stop-opacity='0'/></radialGradient></defs>` +
    `<circle cx='${n(tip[0])}' cy='${n(tip[1])}' r='${n(r)}' fill='url(#${id}-pen)'/>`
  );
}
