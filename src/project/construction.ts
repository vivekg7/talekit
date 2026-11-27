import { Resvg } from '@resvg/resvg-js';
import { jointRadius, skins } from '../engine/actor.js';
import { isPosture } from '../engine/motion.js';
import { rigOf, type Rig } from '../engine/rigs.js';
import { applyColors, splitFingers, topLevelPieces } from '../engine/svg.js';
import type { Character } from '../engine/types.js';
import type { Problem } from './validate.js';

/**
 * The construction linter: checks a character the way an animation lead would before it
 * goes on a rig. It works on pixels, not on SVG maths: each part (and each top-level shape
 * in it) is rasterised at one pixel per canonical unit, so strokes, caps, arcs and transforms
 * count exactly as drawn.
 */

/** Margin around the canonical box, so overflow is measurable. */
const M = 60;
/** Overlap, in canonical units, below which a joint shows a gap once the part moves. */
const MIN_OVERLAP = 12;
/** Units a limb may be drawn past the disc round its knee or elbow before the bend shows it. */
const JOINT_SPILL = 4;
const FACE = new Set(['eyes', 'mouth', 'face']);

/**
 * Drawn pixels, one per canonical unit. (`x0`, `y0`) is the canonical point of the first
 * pixel: a whole part's mask starts at (-M, -M), a mask cropped to one piece at its box.
 */
interface Mask {
  w: number;
  h: number;
  x0: number;
  y0: number;
  data: Uint8Array;
}

export interface Mark {
  x: number;
  y: number;
  w: number;
  h: number;
  n: number;
}

export interface Construction {
  problems: Problem[];
  /** Boxes in canonical coordinates for the numbered warnings that have a place. */
  marks: Mark[];
}

function maskOf(svg: string, rig: Rig): Mask {
  const w = rig.width + 2 * M;
  const h = rig.height + 2 * M;
  const doc = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='${-M} ${-M} ${w} ${h}'>${svg}</svg>`;
  // No text in parts, so skip loading system fonts: that alone costs ~50 ms per render.
  const img = new Resvg(doc, { font: { loadSystemFonts: false } }).render();
  const px = img.pixels;
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = px[i * 4 + 3] > 110 ? 1 : 0;
  return { w, h, x0: -M, y0: -M, data };
}

/** The part of m inside a canonical box (end exclusive), clipped to m. */
function crop(m: Mask, x0: number, y0: number, x1: number, y1: number): Mask {
  const ax = Math.max(x0, m.x0);
  const ay = Math.max(y0, m.y0);
  const w = Math.max(0, Math.min(x1, m.x0 + m.w) - ax);
  const h = Math.max(0, Math.min(y1, m.y0 + m.h) - ay);
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const from = (y + ay - m.y0) * m.w + (ax - m.x0);
    data.set(m.data.subarray(from, from + w), y * w);
  }
  return { w, h, x0: ax, y0: ay, data };
}

function and(a: Mask, b: Mask): Mask {
  const data = new Uint8Array(a.data.length);
  for (let i = 0; i < data.length; i++) data[i] = a.data[i] & b.data[i];
  return { ...a, data };
}

function union(masks: Mask[], like: Mask): Mask {
  const data = new Uint8Array(like.w * like.h);
  for (const m of masks) for (let i = 0; i < data.length; i++) data[i] |= m.data[i];
  return { ...like, data };
}

/**
 * Chamfer (3,4) distance to the nearest empty pixel, in canonical units; max over the mask.
 * Worked over the mask's own bounds plus a pixel: everything outside is empty, which is
 * what the edge counts as, so the answer is the same and a small joint costs little.
 */
function maxDepth(m: Mask): number {
  const b = bounds(m);
  if (!b) return 0;
  const c = crop(m, b.x0, b.y0, b.x1, b.y1);
  // A pixel of empty all round, so the edge reads as empty as the canvas does.
  const w = c.w + 2;
  const h = c.h + 2;
  const d = new Uint16Array(w * h);
  const BIG = 60000;
  for (let y = 0; y < c.h; y++)
    for (let x = 0; x < c.w; x++) if (c.data[y * c.w + x]) d[(y + 1) * w + x + 1] = BIG;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!d[i]) continue;
      d[i] = Math.min(
        d[i],
        at(x - 1, y) + 3,
        at(x, y - 1) + 3,
        at(x - 1, y - 1) + 4,
        at(x + 1, y - 1) + 4
      );
    }
  let best = 0;
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!d[i]) continue;
      d[i] = Math.min(
        d[i],
        at(x + 1, y) + 3,
        at(x, y + 1) + 3,
        at(x + 1, y + 1) + 4,
        at(x - 1, y + 1) + 4
      );
      if (d[i] > best) best = d[i];
    }
  return best / 3;
}

/** Thickness of the thickest spot of a region: how solid a joint is. */
const thickness = (m: Mask): number => 2 * maxDepth(m);

/** Pixel bounds in canonical coordinates, or undefined for an empty mask. */
function bounds(m: Mask): { x0: number; y0: number; x1: number; y1: number } | undefined {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let y = 0; y < m.h; y++)
    for (let x = 0; x < m.w; x++)
      if (m.data[y * m.w + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x0 === Infinity) return undefined;
  return { x0: x0 + m.x0, y0: y0 + m.y0, x1: x1 + 1 + m.x0, y1: y1 + 1 + m.y0 };
}

/** The mask's bounding box grown by `pad`, as a mask. */
function near(m: Mask, pad: number): Mask {
  const data = new Uint8Array(m.w * m.h);
  const b = bounds(m);
  if (b)
    for (let y = Math.max(0, b.y0 - m.y0 - pad); y < Math.min(m.h, b.y1 - m.y0 + pad); y++)
      for (let x = Math.max(0, b.x0 - m.x0 - pad); x < Math.min(m.w, b.x1 - m.x0 + pad); x++)
        data[y * m.w + x] = 1;
  return { ...m, data };
}

function area(m: Mask): number {
  let n = 0;
  for (let i = 0; i < m.data.length; i++) n += m.data[i];
  return n;
}

function covers(m: Mask, x: number, y: number, r: number): boolean {
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      const px = Math.round(x) + dx - m.x0;
      const py = Math.round(y) + dy - m.y0;
      if (px >= 0 && py >= 0 && px < m.w && py < m.h && m.data[py * m.w + px]) return true;
    }
  return false;
}

/**
 * The run of drawn pixels across row y through x (or the nearest within 12 units), as
 * canonical [left, right], or undefined when nothing is drawn there.
 */
function runAt(m: Mask, x: number, y: number): [number, number] | undefined {
  const row = Math.round(y) - m.y0;
  if (row < 0 || row >= m.h) return undefined;
  const on = (px: number) => px >= 0 && px < m.w && m.data[row * m.w + px] === 1;
  let at = Math.round(x) - m.x0;
  if (!on(at)) {
    const near = [...Array(12).keys()]
      .map((d) => d + 1)
      .flatMap((d) => [at - d, at + d])
      .find(on);
    if (near === undefined) return undefined;
    at = near;
  }
  let a = at;
  let b = at;
  while (on(a - 1)) a--;
  while (on(b + 1)) b++;
  return [a + m.x0, b + 1 + m.x0];
}

const firstVariant = (part: Character['parts'][string]): string =>
  typeof part === 'string' ? part : (Object.values(part).find((v) => v.trim()) ?? '');

function short(piece: string): string {
  const s = piece.replace(/\s+/g, ' ');
  return s.length > 48 ? `${s.slice(0, 45)}…` : s;
}

/** Box of a part's first drawable variant in canonical coordinates, for the sheet. */
export function partBox(
  c: Character,
  name: string
): { x: number; y: number; w: number; h: number } | undefined {
  const svg = firstVariant(c.parts[name]);
  const b = svg.trim() ? bounds(maskOf(applyColors(svg, c.colors), rigOf(c))) : undefined;
  return b && { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 };
}

const cache = new Map<string, Construction>();

/** Construction problems of a character at rest. Errors only for drawing outside the box. */
export function lintCharacter(c: Character): Construction {
  const key = JSON.stringify([c.rig, c.colors, c.parts, c.belly, c.hem, c.bends, c.hangs]);
  const hit = cache.get(key);
  if (hit) return hit;
  const rig = rigOf(c);
  const where = `character '${c.id}'`;
  const problems: Problem[] = [];
  const marks: Mark[] = [];
  const warn = (message: string, box?: ReturnType<typeof bounds>) => {
    let msg = message;
    if (box) {
      const n = marks.length + 1;
      marks.push({ x: box.x0, y: box.y0, w: box.x1 - box.x0, h: box.y1 - box.y0, n });
      msg = `[${n}] ${message}`;
    }
    problems.push({ level: 'warning', where, message: msg });
  };
  // Each drawing rasterised once: the checks below look at the same parts again and again.
  const drawn = new Map<string, Mask>();
  const draw = (svg: string) => {
    let m = drawn.get(svg);
    if (!m) drawn.set(svg, (m = maskOf(applyColors(svg, c.colors), rig)));
    return m;
  };

  // 1. Everything inside the box, every variant: the box is what the engine scales and
  // places, and bubbles hang from its top edge. Not a person drawn lying (`lie`): as long as
  // they are tall, they lie across the box. A held posture (sit, kneel) may spill out to the
  // sides: a body folded up is wider than the standing one the box was sized for, and the
  // width scales and places nothing, so shrinking the drawing to fit would only make it wrong.
  for (const [name, part] of Object.entries(c.parts)) {
    const variants = typeof part === 'string' ? { '': part } : part;
    for (const [variant, svg] of Object.entries(variants)) {
      if (!svg.trim() || variant === 'lie' || variant === 'lie.closed') continue;
      const b = bounds(draw(svg));
      if (!b) continue;
      const sideways = !isPosture(variant);
      const sides = [
        ['left', sideways ? -b.x0 : 0],
        ['top', -b.y0],
        ['right', sideways ? b.x1 - rig.width : 0],
        ['bottom', b.y1 - rig.height],
      ].filter(([, over]) => (over as number) > 2) as [string, number][];
      if (sides.length)
        problems.push({
          level: 'error',
          where,
          message: `part '${name}'${variant ? ` variant '${variant}'` : ''} sticks out of the ${rig.width}×${rig.height} box (${sides.map(([s, o]) => `${Math.round(o)} units ${s}`).join(', ')}); everything must fit inside x 0–${rig.width}, y 0–${rig.height}`,
        });
    }
  }

  const parts = new Map<string, Mask>();
  for (const [name, part] of Object.entries(c.parts)) {
    const svg = firstVariant(part);
    if (svg.trim()) parts.set(name, draw(svg));
  }
  const anyMask = [...parts.values()][0];
  if (!anyMask) return { problems, marks };
  const body = [...parts.entries()].filter(([name]) => !FACE.has(name));

  // 2. Standing on the line.
  if (rig.feet.length) {
    for (const leg of rig.feet) {
      const m = parts.get(leg);
      const b = m && bounds(m);
      if (b && rig.height - b.y1 > 4)
        warn(
          `'${leg}' ends at y=${b.y1}, ${rig.height - b.y1} units above the feet line y=${rig.height}: the character will float`,
          b
        );
    }
  } else {
    const b = bounds(
      union(
        body.map(([, m]) => m),
        anyMask
      )
    );
    if (b && rig.height - b.y1 > 4)
      warn(
        `the lowest point is y=${b.y1}, ${rig.height - b.y1} units above the base line y=${rig.height}: it will hover over its anchor (right only for something that flies)`
      );
  }

  // 3. Joints: a limb hangs from its pivot and sinks into what it hangs from, the neck into
  // the head. A thin limb (a mouse leg, a tail) sinks three quarters of its own width.
  for (const { part: limb, into, pivot } of rig.joints) {
    const m = parts.get(limb);
    const parent = parts.get(into);
    if (!m || !parent) continue;
    const [px, py] = rig.parts[limb].pivot;
    // Under a skirt (skirt.ts) the cloth hides the hip and bends with the leg, so the leg
    // need only reach up under it; a leg that reached the hip would show as the body leans.
    const skirt = rig.parts.skirt && parts.get('skirt');
    if (skirt && rig.feet.includes(limb)) {
      if (!covers(skirt, px, py, 4))
        warn(
          `the skirt does not cover '${limb}''s hip (${px},${py}): draw it down from the waist over both hips`,
          bounds(skirt)
        );
      continue;
    }
    if (pivot && !covers(m, px, py, 4))
      warn(
        `'${limb}' does not start at its pivot (${px},${py}); the engine rotates it around that point, so draw it hanging from there`,
        bounds(m)
      );
    const joint = and(m, parent);
    const t = thickness(joint);
    // Judged by the limb's width where it joins: a lion's tail is thin at the rump even
    // though its tuft is fat.
    const at = t > 0 ? and(m, near(joint, 6)) : m;
    const need = Math.min(MIN_OVERLAP, Math.floor(thickness(at) * 0.75));
    if (t < need)
      warn(
        limb === 'head' && into === 'torso'
          ? `the neck reaches only ${Math.round(t)} units into the head; overlap at least ${need} so the head does not look stuck on when it turns`
          : limb === 'head'
            ? `the head overlaps the ${into} by only ${Math.round(t)} units; draw the neck in the head part and sink it at least ${need} into the ${into}`
            : `'${limb}' overlaps the ${into} by only ${Math.round(t)} units; sink it at least ${need} in so no gap opens when it swings`,
        bounds(m)
      );
  }

  // 4. Pieces that only touch the rest: the leg that reads as a separate stick.
  const pieces: { part: string; svg: string; mask: Mask }[] = [];
  for (const [name] of body)
    for (const svg of topLevelPieces(firstVariant(c.parts[name])))
      pieces.push({ part: name, svg, mask: draw(svg) });
  if (pieces.length > 1) {
    // How many pieces cover each pixel, so "every piece but this one" is one subtraction
    // rather than a fresh union per piece: a character of 60 pieces took seconds that way.
    const cover = new Uint16Array(anyMask.w * anyMask.h);
    for (const p of pieces) for (let i = 0; i < cover.length; i++) cover[i] += p.mask.data[i];
    pieces.forEach((p) => {
      const box = bounds(p.mask);
      if (!box) return;
      // Everything below happens within 6 of the piece (the joint is inside it, the zone
      // round the joint 6 past that), so it is worked in that box rather than the canvas.
      const [x0, y0, x1, y1] = [box.x0 - 6, box.y0 - 6, box.x1 + 6, box.y1 + 6];
      const mine = crop(p.mask, x0, y0, x1, y1);
      if (area(mine) < 30) return;
      const own = thickness(mine);
      if (own < 6) return; // line work: whiskers, creases, strings
      const rest: Mask = { ...mine, data: new Uint8Array(mine.data.length) };
      for (let y = 0; y < mine.h; y++)
        for (let x = 0; x < mine.w; x++) {
          const i = y * mine.w + x;
          const at = (y + mine.y0 - p.mask.y0) * p.mask.w + (x + mine.x0 - p.mask.x0);
          rest.data[i] = cover[at] - mine.data[i] > 0 ? 1 : 0;
        }
      const joint = and(mine, rest);
      const overlap = thickness(joint);
      // Judge at the joint, against both sides as they are there: a bow tied on a thin string
      // cannot sink 12 units into it, an antler 8 wide cannot overlap by more than 8.
      const zone = near(joint, 6);
      const need = Math.min(
        MIN_OVERLAP,
        thickness(and(mine, zone)) * 0.75,
        thickness(and(rest, zone)) * 0.75
      );
      if (overlap > 0 && overlap >= need) return;
      warn(
        overlap === 0
          ? `in '${p.part}', ${short(p.svg)} does not touch the rest of the character`
          : `in '${p.part}', ${short(p.svg)} overlaps the rest by only ${Math.round(overlap)} units; sink it at least ${Math.round(need)} in so it reads as attached`,
        box
      );
    });
  }

  // 5. Detail on a face that turns: the engine slides the eyes, mouth and `face` toward the
  // way the character faces, so a nose or cheeks drawn in the head would stay behind.
  if (rig.turn) {
    const [x0, x1] = [rig.turn.centre - 36, rig.turn.centre + 36];
    const variants = c.parts.head;
    // The back of the head has no face on it.
    const all =
      typeof variants === 'string'
        ? [variants]
        : Object.entries(variants ?? {})
            .filter(([k]) => k !== 'back')
            .map(([, v]) => v);
    // Every variant of the head, each piece once.
    for (const piece of new Set(all.flatMap(topLevelPieces))) {
      const width = /stroke-width='([\d.]+)'/.exec(piece);
      const opacity = /\bopacity='([\d.]+)'/.exec(piece);
      const detail =
        (/stroke='(?!none)/.test(piece) && width && +width[1] < 8) ||
        (opacity && +opacity[1] < 0.95);
      const b = detail ? bounds(draw(piece)) : undefined;
      if (!b) continue;
      const cx = (b.x0 + b.x1) / 2;
      const cy = (b.y0 + b.y1) / 2;
      if (cx > x0 && cx < x1 && cy > rig.eye[1] - 30 && cy < rig.parts.head.pivot[1] - 10)
        warn(
          `in 'head', ${short(piece)} is drawn on the face but will not turn with it: move it into the 'face' part, which the engine turns with the eyes and mouth`,
          b
        );
    }
  }

  // 6. What the body rests on: `lie` lays a four-legged animal's belly line on the floor
  // and `sit` puts a person's hem on the seat, so a body drawn lower than the rig (or the
  // character's `belly` or `hem`) says sinks in, and one drawn higher floats. Judged by
  // the middle of the underside: between the legs, across the torso.
  const rests = [
    {
      part: 'body',
      field: 'belly',
      at: rig.belly,
      x: [90, 150],
      what: "the body's underside",
      how: 'lying',
    },
    { part: 'torso', field: 'hem', at: rig.hem, x: [70, 130], what: 'the torso', how: 'sitting' },
  ];
  for (const r of rests) {
    if (r.at === undefined || !c.parts[r.part]) continue;
    const m = draw(firstVariant(c.parts[r.part]));
    const under: number[] = [];
    for (let x = r.x[0] - m.x0; x <= r.x[1] - m.x0; x++)
      for (let y = m.h - 1; y >= 0; y--)
        if (m.data[y * m.w + x]) {
          under.push(y + 1 + m.y0);
          break;
        }
    under.sort((a, b) => a - b);
    const at = under[Math.floor(under.length / 2)];
    if (at !== undefined && Math.abs(at - r.at) > 5)
      warn(
        `${r.what} ends at y=${at}, but ${r.how} rests y=${r.at} on the ${r.part === 'body' ? 'floor' : 'seat'}, so it would ${at < r.at ? 'float' : 'sink'} ${Math.abs(at - r.at)} units: set "${r.field}": ${at}`
      );
  }

  // 7. Knees and elbows: a bent limb is cut across its joint, and the lower half turns under
  // a disc round the joint (actor.ts `bentLimb`). Drawn wider there than the disc, or off to
  // one side of it, the corners of the cut stick out of the bend: a split elbow. A person's
  // arm isn't cut but bent point by point (skin.ts), so only an elbow off the drawing's
  // middle is wrong there: the forearm swings about a point beside the arm.
  for (const [name, joint] of Object.entries(rig.bends)) {
    const part = c.parts[name];
    if (!part) continue;
    const [kx, ky] = joint;
    const variants = typeof part === 'string' ? { '': part } : part;
    for (const [variant, raw] of Object.entries(variants)) {
      // A posture is drawn as it is, never bent.
      if (!raw.trim() || isPosture(variant)) continue;
      const svg = applyColors(raw, c.colors);
      const run = runAt(draw(raw), kx, ky);
      if (!run) continue;
      const r = jointRadius(svg, joint);
      const spill = Math.max(kx - run[0], run[1] - kx) - r;
      if (spill <= JOINT_SPILL) continue;
      const knee = name.startsWith('leg') ? 'knee' : 'elbow';
      const mid = Math.round((run[0] + run[1]) / 2);
      const skinned = skins(rig, name);
      if (skinned && Math.abs(mid - kx) <= 2) continue;
      warn(
        `'${name}'${variant ? ` variant '${variant}'` : ''} is drawn x ${run[0]}–${run[1]} across its ${knee} (y ${ky}), ` +
          (skinned
            ? `off the point the engine bends it about (x ${Math.round(kx)}): when it bends, the forearm swings about a point beside the arm. `
            : `past the round joint the engine bends it about (x ${Math.round(kx - r)}–${Math.round(kx + r)}): when it bends, the corners of the cut stick out. `) +
          (Math.abs(mid - kx) > 2
            ? `Set "bends": { "${name}": [${mid}, ${ky}] } to bend it about the middle of the drawing, or draw it centred on x ${Math.round(kx)} there`
            : `Draw it narrower at the ${knee}`),
        { x0: run[0], y0: ky - 6, x1: run[1], y1: ky + 6 }
      );
    }
  }

  // Fingers drawn apart close round a prop only in a hand that holds, at the top level.
  const hands = new Set([rig.hold.part, rig.farHold?.part]);
  for (const [name, part] of Object.entries(c.parts)) {
    const variants = typeof part === 'string' ? { '': part } : part;
    for (const [variant, svg] of Object.entries(variants)) {
      if (!/\sclass=(['"])(?:[^'"]*\s)?fingers[\s'"]/.test(svg)) continue;
      const which = `'${name}'${variant ? ` variant '${variant}'` : ''}`;
      if (!hands.has(name))
        warn(
          `${which} has fingers drawn apart (class 'fingers'), but only a hand that holds (${[...hands].filter(Boolean).join(', ')}) closes them over what it carries: move them into that arm`
        );
      else if (!splitFingers(svg))
        warn(
          `${which} has a group with class 'fingers' inside another element: put it at the top level of the drawing, or the fingers are drawn under what the hand holds`
        );
    }
  }

  const result = { problems, marks };
  if (cache.size > 200) cache.clear();
  cache.set(key, result);
  return result;
}
