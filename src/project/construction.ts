import { Resvg } from '@resvg/resvg-js';
import {
  characterBody,
  holdDrawnArms,
  jointRadius,
  outlineWidth,
  postureParts,
  skins,
} from '../engine/actor.js';
import { toRoot, type Pt } from '../engine/gait.js';
import {
  applyTake,
  applyVerb,
  emptyPose,
  isPosture,
  moveShoulders,
  POSTURES,
  resolveFace,
  type Pose,
  type Posture,
} from '../engine/motion.js';
import { rigOf, rigPart, type Rig } from '../engine/rigs.js';
import { DEFAULT_LINE_COLOR } from '../engine/outline.js';
import { applyColors, splitFingers, topLevelPieces } from '../engine/svg.js';
import { LOOK_LIMIT } from '../engine/timeline.js';
import { EmotionSchema, type Character, type Emotion, type Verb } from '../engine/types.js';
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

/** The colours a mask was drawn in (RGBA), for the masks `maskOf` rasterised. */
const colours = new WeakMap<Mask, Uint8Array>();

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
  const mask = { w, h, x0: -M, y0: -M, data };
  colours.set(mask, px);
  return mask;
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

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Pixel bounds in canonical coordinates, or undefined for an empty mask. */
function bounds(m: Mask): Box | undefined {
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

/**
 * Construction problems of a character, at rest and as the engine moves its joints. Errors
 * for drawing outside the box and for a joint that plainly comes apart in motion.
 */
export function lintCharacter(c: Character): Construction {
  // Everything that shapes or poses the drawing (the rig's pivots, hangs, near arm, …), and
  // the id the findings name; not what only describes it.
  const key = JSON.stringify({ ...c, name: undefined, description: undefined, voice: undefined });
  const hit = cache.get(key);
  if (hit) return hit;
  const rig = rigOf(c);
  const where = `character '${c.id}'`;
  const problems: Problem[] = [];
  const marks: Mark[] = [];
  const warn = (message: string, box?: Box, level: Problem['level'] = 'warning') => {
    let msg = message;
    if (box) {
      const n = marks.length + 1;
      marks.push({ x: box.x0, y: box.y0, w: box.x1 - box.x0, h: box.y1 - box.y0, n });
      msg = `[${n}] ${message}`;
    }
    problems.push({ level, where, message: msg });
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

  // 8. The joints as the engine moves them, in every posture the character is drawn in.
  for (const f of movedJoints(c, rig)) warn(f.message, f.box, f.level);

  const result = { problems, marks };
  if (cache.size > 200) cache.clear();
  cache.set(key, result);
  return result;
}

/** A gap at least this wide (canonical units) between parts the engine moves shows plainly. */
const GAP_PLAIN = 4;
/** A cut of this much background (units², its width summed along it) shows plainly however thin. */
const CUT_PLAIN = 60;
/** Narrower than this a gap is lost in the line and the anti-aliasing. */
const GAP_SEEN = 2;
/**
 * Units of a join that must come open before it counts. A neck or a fall of hair is wider
 * than this; a shorter opening is where the head's outline crosses the body's (a chin over a
 * shoulder), and lifting the head there shows that outline moving, not a gap.
 */
const SEAM_MIN = 12;
/** How far round a limb's pivot its hold on the body is judged as it swings. */
const SHOULDER = 24;
/**
 * Verbs that swing a limb furthest from how it is drawn: out level (a point), up beside the
 * head (a wave), overhead (a jump's throw). Each is posed where it swings furthest.
 */
const SWINGS: Verb[] = ['point', 'wave', 'jump'];
/** A turn smaller than this leaves a joint about as drawn. */
const SWUNG = 30;

/**
 * Whether two fills are one form drawn on across two parts: the same hue and colourfulness
 * (`r:g:b`), one perhaps in shadow (down to about half as light), or both near black (hair,
 * a dark cloak). Skin and the shadow under a jaw are one; skin and a yellow sleeve are not,
 * though they are about as far apart in plain RGB.
 */
function oneFill(a: number[], b: number[]): boolean {
  const [la, lb] = [a, b].map((c) => c[0] + c[1] + c[2]);
  if (Math.max(la, lb) < 90) return true;
  if (Math.min(la, lb) < 0.55 * Math.max(la, lb)) return false;
  return Math.hypot(...a.map((v, k) => v / la - b[k] / lb)) < 0.06;
}

const depths = new WeakMap<Mask, Float32Array>();

/** The line a character is drawn with: the outline's width round each part, and its colour. */
interface Ink {
  width: number;
  rgb?: number[];
}

/**
 * The colour a drawing is filled with near (x, y): the median of what is drawn round it, in
 * from its edge past its outline (half of `ink.width` outside the fill) and the
 * anti-aliasing, and not in its line colour, which every part is drawn round with.
 */
function fillNear(m: Mask, x: number, y: number, ink: Ink): number[] | undefined {
  const rgba = colours.get(m);
  if (!rgba) return undefined;
  let depth = depths.get(m);
  if (!depth) depths.set(m, (depth = distances({ ...m, data: m.data.map((v) => 1 - v) })));
  const seen: number[][] = [[], [], []];
  const deep = ink.width / 2 + 3;
  const r = Math.ceil(deep + 3);
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      const px = Math.floor(x) + dx - m.x0;
      const py = Math.floor(y) + dy - m.y0;
      if (px < 0 || py < 0 || px >= m.w || py >= m.h || depth[py * m.w + px] < deep) continue;
      const i = (py * m.w + px) * 4;
      const rgb = [rgba[i], rgba[i + 1], rgba[i + 2]];
      if (ink.rgb && Math.hypot(...rgb.map((v, k) => v - ink.rgb![k])) < 40) continue;
      for (let k = 0; k < 3; k++) seen[k].push(rgb[k]);
    }
  if (!seen[0].length) return undefined;
  const mid = (v: number[]) => v.sort((p, q) => p - q)[v.length >> 1];
  return [mid(seen[0]), mid(seen[1]), mid(seen[2])];
}

/** Chamfer distance, in canonical units, from every pixel of `m`'s grid to its nearest drawn one. */
function distances(m: Mask): Float32Array {
  const { w, h } = m;
  const d = new Float32Array(w * h).fill(1e6);
  for (let i = 0; i < d.length; i++) if (m.data[i]) d[i] = 0;
  const pass = (x: number, y: number, s: 1 | -1) => {
    const i = y * w + x;
    let v = d[i];
    if (x - s >= 0 && x - s < w) v = Math.min(v, d[i - s] + 1);
    if (y - s >= 0 && y - s < h) {
      const j = i - s * w;
      v = Math.min(v, d[j] + 1);
      if (x > 0) v = Math.min(v, d[j - 1] + Math.SQRT2);
      if (x < w - 1) v = Math.min(v, d[j + 1] + Math.SQRT2);
    }
    d[i] = v;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) pass(x, y, 1);
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) pass(x, y, -1);
  return d;
}

/** The parts hung from `root`, however deep, and `root` itself. */
function familyOf(rig: Rig, names: string[], root: string): string[] {
  return names.filter((name) => {
    const seen = new Set<string>();
    for (let p: string | undefined = name; p && !seen.has(p); p = rigPart(rig, p).parent) {
      if (p === root) return true;
      seen.add(p);
    }
    return false;
  });
}

/** One way the engine moves a joint: what it does to the pose, and how to say it. */
interface Move {
  /** The arms whose hands it takes: the rig's arm is drawn for them, not a posture's. */
  busy: string[];
  emotion: Emotion;
  /** Not done sitting or kneeling (a jump stands up first). */
  stands?: boolean;
  /**
   * Which way it goes, where that opens a different side of the joint: a head tipped back
   * opens the front of its neck, tipped forward the back (hair down the back).
   */
  way?: string;
  apply: (pose: Pose) => void;
  /** What it is, short ("a surprised take"). */
  name: string;
  /** How far it moved the part, as posed. */
  how: (pose: Pose) => string;
}

const deg = (v: number) => `${Math.round(Math.abs(v))}°`;

/** The u (0..1) at which `f` turns `part` furthest, and that turn. */
function furthest(part: string, f: (pose: Pose, u: number) => void): { u: number; rot: number } {
  let best = { u: 0, rot: 0 };
  for (let u = 0.02; u < 1; u += 0.02) {
    const pose = emptyPose();
    f(pose, u);
    const rot = pose.rot[part] ?? 0;
    if (Math.abs(rot) > Math.abs(best.rot)) best = { u, rot };
  }
  return best;
}

/**
 * How the engine moves a head: each emotion's take at its height, alone and while looking
 * the way it tips the head (a look tips it up to `LOOK_LIMIT`), and the looks alone.
 */
function headMoves(rig: Rig, part: string): Move[] {
  const look = LOOK_LIMIT[rig.name];
  const how = (pose: Pose) => {
    const rot = pose.rot[part] ?? 0;
    const rise = -(pose.off[part]?.[1] ?? 0);
    return `the head tipped ${deg(rot)} ${rot > 0 ? 'forward' : 'back'}${Math.abs(rise) >= 1 ? `, ${rise > 0 ? 'lifted' : 'dropped'} ${Math.round(Math.abs(rise))}` : ''}`;
  };
  const looking = (way: number) => `looking ${way > 0 ? 'down' : 'up'}`;
  const moves: Move[] = [1, -1].map((way) => ({
    busy: [],
    emotion: 'neutral',
    way: way > 0 ? 'forward' : 'back',
    apply: (pose: Pose) => void (pose.rot[part] = way * look),
    name: `${looking(way)} at someone`,
    how,
  }));
  for (const emotion of EmotionSchema.options) {
    const { u, rot } = furthest(part, (pose, u) => applyTake(rig, pose, emotion, u));
    const way = Math.sign(rot);
    for (const and of [false, true])
      moves.push({
        busy: [],
        emotion,
        way: way > 0 ? 'forward' : 'back',
        apply: (pose) => {
          if (and) pose.rot[part] = way * look;
          applyTake(rig, pose, emotion, u);
        },
        name: `${/^[aeiou]/.test(emotion) ? 'an' : 'a'} ${emotion} take${and ? ` while ${looking(way)}` : ''}`,
        how,
      });
  }
  return moves;
}

/** How the engine swings a limb: each of `SWINGS` that turns it, posed where it is furthest. */
function swings(rig: Rig, part: string): Move[] {
  const moves: Move[] = [];
  for (const verb of SWINGS)
    for (const far of [false, true]) {
      const act = (pose: Pose, u: number) =>
        applyVerb(rig, pose, verb, u, 0, undefined, 2, undefined, false, 0, { far });
      const { u, rot } = furthest(part, act);
      if (Math.abs(rot) < SWUNG) continue;
      const probe = emptyPose();
      act(probe, u);
      moves.push({
        busy: ['armL', 'armR'].filter((a) => Math.abs(probe.rot[a] ?? 0) >= SWUNG),
        emotion: 'neutral',
        stands: verb === 'jump',
        apply: (pose) => act(pose, u),
        name: `a '${verb}'${far ? ' with the far hand' : ''}`,
        how: (pose) => `turned ${deg(pose.rot[part] ?? 0)}`,
      });
    }
  return moves;
}

/**
 * The character in `posture` (standing when undefined) with only `moving` moved by `move`:
 * the rest held as drawn, since what turns, lifts or stretches the whole body moves both
 * sides of a joint alike.
 */
function posedAs(
  c: Character,
  posture: Posture | undefined,
  busy: string[],
  moving: string[],
  move: ((pose: Pose) => void) | undefined,
  emotion: Emotion
): Pose {
  const all = emptyPose();
  move?.(all);
  const pose = emptyPose();
  for (const n of moving) {
    if (all.rot[n] !== undefined) pose.rot[n] = all.rot[n];
    if (all.bend[n] !== undefined) pose.bend[n] = all.bend[n];
    if (all.off[n] !== undefined) pose.off[n] = all.off[n];
  }
  pose.face = resolveFace(c.parts, { emotion, overrides: {}, talking: false, t: 1, phase: 0 });
  holdDrawnArms(c, pose, new Set(busy));
  if (posture) {
    const parts = postureParts(c, posture, {}, new Set(busy));
    // Sat, the arms not drawn in it hang from the shoulders the drawing has, as `takePosture`.
    if (posture === 'sit') moveShoulders(rigOf(c), pose, 1, parts);
    pose.posed = { parts, variant: posture, f: 1 };
  }
  return pose;
}

interface Moved {
  level: Problem['level'];
  message: string;
  box?: Box;
  gap: number;
}

const levelOf = (gap: number): Problem['level'] => (gap >= GAP_PLAIN ? 'error' : 'warning');

/**
 * The joints as the engine moves them. A joint that overlaps well in the drawing at rest can
 * still come apart in a film: an emotion's take tips the head back and lifts it, a look tips
 * it down at someone, a point swings an arm out level, and a drawn posture (`sit`, `floor`,
 * `kneel`) puts the head and arms on a body drawn elsewhere than the standing torso. So
 * each joint is posed as the engine poses it (`applyTake`, `applyVerb`, a look's
 * `LOOK_LIMIT`), in each posture the character is drawn in, and drawn by the engine's own
 * composer, part by part.
 *
 * Two ways a joint comes apart. A limb that hangs from a pivot (an arm) must keep some of
 * its top in the body round that pivot: once none is, it has come off. The head joins along
 * a seam (the neck, and hair drawn partly on the head and partly down the back): each place
 * the head covered the body's outline at rest is followed to where the head carries it, and
 * where the way there now crosses empty background the seam has opened.
 */
function movedJoints(c: Character, rig: Rig): Moved[] {
  const names = Object.keys(c.parts);
  // Parts that swing on their own (a plait on springs, a chain, cloth) are in no join:
  // they move as they please.
  const free = new Set([
    ...(c.springs ?? rig.springs),
    ...Object.keys(rig.links ?? {}),
    ...names.filter((n) => rig.parts[n]?.cloth),
  ]);
  const drawnIn = (p: Posture) =>
    names.some((n) => {
      const part = c.parts[n];
      return typeof part === 'object' && part[p] !== undefined;
    });
  // Lying, the whole person is one drawing: nothing hangs on it.
  const postures = POSTURES.filter((p) => !p.startsWith('lie') && drawnIn(p));
  const masks = new Map<string, Mask>();
  const draw = (pose: Pose, only: string[]): Mask => {
    const key = JSON.stringify([
      only,
      pose.posed,
      only.map((n) => pose.face[n]),
      pose.rot,
      pose.bend,
      pose.off,
    ]);
    let m = masks.get(key);
    if (!m) {
      const svg = characterBody(c, pose, null, 1, (n) => only.includes(n));
      masks.set(key, (m = maskOf(svg, rig)));
    }
    return m;
  };
  const hex = /^#([\da-f]{6})$/i.exec(c.colors.line ?? DEFAULT_LINE_COLOR)?.[1];
  const ink: Ink = {
    width: c.outline ? outlineWidth(c) : 0,
    rgb: hex ? [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) : undefined,
  };
  const found: Moved[] = [];
  for (const joint of rig.joints) {
    const { part } = joint;
    if (!c.parts[part] || !c.parts[joint.into]) continue;
    const family = familyOf(rig, names, part);
    const moving = family.filter((n) => !free.has(n));
    const body = names
      .filter((n) => !family.includes(n))
      .sort((a, b) => rigPart(rig, a).z - rigPart(rig, b).z);
    // A leg under a skirt swings under cloth that bends with it (skirt.ts): its hip never shows.
    if (rig.feet.includes(part) && rig.parts.skirt && c.parts.skirt) continue;
    // An animal's head is one outline with its body (`Rig.fuse`) and its throat runs on into
    // the chest: lifting it opens the throat's line, which is how an animal looks up.
    const moves = joint.pivot
      ? swings(rig, part)
      : rig.name === 'humanoid'
        ? headMoves(rig, part)
        : [];
    // Where the joint is, standing. A posture that draws the same there joins it as standing
    // does, and needs no second look.
    const standing = posedAs(c, undefined, [], moving, undefined, 'neutral');
    const at = bounds(draw(standing, moving));
    if (!at) continue;
    const zone = [at.x0 - 8, at.y0 - 8, at.x1 + 8, at.y1 + 8] as const;
    const redrawn = (rest: Pose) =>
      !!rest.posed?.parts.some((n) => {
        if (moving.includes(n)) return true;
        const [a, b] = [rest, standing].map((pose) => crop(draw(pose, [n]), ...zone).data);
        return a.some((v, i) => v !== b[i]);
      });
    const bodyIn = (rest: Pose) => {
      const parts = body.map((n) => ({ name: n, mask: draw(rest, [n]), free: free.has(n) }));
      return {
        parts,
        B: union(
          parts.map((p) => p.mask),
          parts[0].mask
        ),
      };
    };
    for (const posture of [undefined, ...postures]) {
      const where = posture ? `in its drawn '${posture}'` : 'standing';
      if (!joint.pivot) {
        // A head that does not touch the body even at rest floats over it, however it moves.
        const rest = posedAs(c, posture, [], moving, undefined, 'neutral');
        if (posture && !redrawn(rest)) continue;
        const off = cameOff(
          rig,
          part,
          rest,
          bodyIn(rest).B,
          draw(rest, moving),
          where,
          posture,
          'at rest'
        );
        if (off) {
          found.push({ ...off, message: off.message.replace(' comes off', ' does not reach') });
          continue;
        }
      }
      const worst = new Map<string | undefined, Moved & { by: string; also: string[] }>();
      for (const m of moves) {
        if (posture && m.stands) continue;
        const rest = posedAs(c, posture, m.busy, moving, undefined, m.emotion);
        if (posture && !redrawn(rest)) continue;
        const pose = posedAs(c, posture, m.busy, moving, m.apply, m.emotion);
        const { parts, B } = bodyIn(rest);
        const C = draw(pose, moving);
        if (!bounds(C) || !bounds(B)) continue;
        const say = `${m.name} (${m.how(pose)})`;
        const f = joint.pivot
          ? cameOff(rig, part, pose, B, C, where, posture, `in ${say}`)
          : seamOpen(rig, part, pose, parts, B, draw(rest, moving), C, ink, where, posture, say);
        if (!f) continue;
        const was = worst.get(m.way);
        if (!was || f.gap > was.gap)
          worst.set(m.way, { ...f, by: m.name, also: was ? [...was.also, was.by] : [] });
        else was.also.push(m.name);
      }
      // The worst each way, and what else opens it: how often a film will show it.
      for (const { level, gap, box, also, message } of worst.values())
        found.push({
          level,
          gap,
          box,
          message: also.length
            ? `${message}. It opens too in ${also.length > 3 ? `${also.slice(0, 3).join(', ')} and ${also.length - 3} more` : also.join(', ')}`
            : message,
        });
    }
  }
  return found;
}

/**
 * How far a limb posed as `C` stands off the body `B` round its pivot, as a finding, or
 * undefined while some of it is still in the body there.
 */
function cameOff(
  rig: Rig,
  part: string,
  pose: Pose,
  B: Mask,
  C: Mask,
  where: string,
  posture: Posture | undefined,
  how: string
): Moved | undefined {
  // Judged where the pose draws the pivot (the body narrowed with its turn carries it in);
  // named as the character gives it, sat at the shoulder the drawing has.
  const pivot = rigPart(rig, part).pivot;
  const [cx, cy] = toRoot(rig, pose, part, pivot).map(Math.round);
  const box = [cx - SHOULDER, cy - SHOULDER, cx + SHOULDER + 1, cy + SHOULDER + 1] as const;
  const [px, py] = pivot.map((v, i) => Math.round(v + (pose.shoulders?.[part]?.[i] ?? 0)));
  const near = crop(C, ...box);
  if (area(and(near, crop(B, ...box)))) return undefined;
  const d = distances(B);
  let gap = Infinity;
  const m = area(near) ? near : C;
  for (let y = 0; y < m.h; y++)
    for (let x = 0; x < m.w; x++)
      if (m.data[y * m.w + x]) gap = Math.min(gap, d[(y + m.y0 - B.y0) * B.w + x + m.x0 - B.x0]);
  if (!(gap >= GAP_SEEN)) return undefined;
  gap = Math.round(gap);
  return {
    level: levelOf(gap),
    gap,
    box: bounds(m),
    message:
      `'${part}' comes off the body ${where} ${how}: nothing of it is left in the body round its pivot (${px}, ${py}), and a gap of ${gap} units opens there. The engine turns it about that point, so its top must stay sunk in the body all the way round it` +
      (!posture || (part !== 'armL' && part !== 'armR')
        ? ''
        : `: an arm a verb takes is the rig's, not one drawn in '${posture}', so ` +
          (posture === 'sit'
            ? `give the shoulder the drawn sit has as "pivots": { "${part}.sit": [x, y] }, or draw the sit body under (${px}, ${py})`
            : `draw the '${posture}' body under (${px}, ${py})`)),
  };
}

/**
 * Where the seam between a part (the head) and the body opens once the part is moved
 * (`pose`, drawn as `C`): an edge of the body the part covered or touched at rest (`rest`)
 * that the part has left, with empty background straight out from it before the part.
 */
function seamOpen(
  rig: Rig,
  part: string,
  pose: Pose,
  parts: { name: string; mask: Mask; free: boolean }[],
  B: Mask,
  rest: Mask,
  C: Mask,
  ink: Ink,
  where: string,
  posture: Posture | undefined,
  how: string
): Moved | undefined {
  const b = bounds(rest);
  if (!b) return undefined;
  const at = (m: Mask, x: number, y: number) => {
    const px = Math.floor(x) - m.x0;
    const py = Math.floor(y) - m.y0;
    return px >= 0 && py >= 0 && px < m.w && py < m.h && m.data[py * m.w + px] === 1;
  };
  const touched = (x: number, y: number) =>
    [-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => at(rest, x + dx, y + dy)));
  const opened: { x: number; y: number; gap: number; part: string }[] = [];
  for (let y = b.y0 - 1; y <= b.y1; y++)
    for (let x = b.x0 - 1; x <= b.x1; x++) {
      if (!at(B, x, y)) continue;
      const edge = !at(B, x - 1, y) || !at(B, x + 1, y) || !at(B, x, y - 1) || !at(B, x, y + 1);
      if (!edge || !touched(x, y)) continue;
      if (at(C, x, y)) continue;
      const p: Pt = [x + 0.5, y + 0.5];
      // Straight out from the body's edge, across the background, to the part: the gap.
      // Nothing there within as far as the part moved, and the edge is only the figure's
      // outline now (a throat shown as the chin lifts).
      const q = toRoot(rig, pose, part, p);
      const reach = Math.hypot(q[0] - p[0], q[1] - p[1]) + 2;
      let [nx, ny] = [0, 0];
      for (let dy = -3; dy <= 3; dy++)
        for (let dx = -3; dx <= 3; dx++)
          if (!at(B, x + dx, y + dy)) {
            nx += dx;
            ny += dy;
          }
      const len = Math.hypot(nx, ny);
      if (!len) continue;
      let gap = 0;
      let met = false;
      for (let s = 1; s <= reach && !met; s++) {
        const sx = p[0] + (nx / len) * s;
        const sy = p[1] + (ny / len) * s;
        if (at(C, sx, sy)) met = true;
        else if (at(B, sx, sy)) break;
        else gap++;
      }
      if (!met) continue;
      if (gap < GAP_SEEN) continue;
      // Only a form drawn on across the join (a neck, a fall of hair) is cut by the gap: a
      // chin lifting off a collar shows the background between two things, as it should.
      const owner = [...parts].reverse().find((o) => at(o.mask, x, y));
      if (!owner || owner.free) continue;
      const a = fillNear(owner.mask, x, y, ink);
      const h = fillNear(rest, x, y, ink);
      if (a && h && oneFill(a, h)) opened.push({ x, y, gap, part: owner.name });
    }
  if (opened.length < SEAM_MIN) return undefined;
  opened.sort((a, b) => b.gap - a.gap);
  const gap = opened[opened.length >> 1].gap;
  const box = {
    x0: Math.min(...opened.map((o) => o.x)),
    y0: Math.min(...opened.map((o) => o.y)),
    x1: Math.max(...opened.map((o) => o.x)) + 1,
    y1: Math.max(...opened.map((o) => o.y)) + 1,
  };
  // The body part most of the opened seam is the edge of.
  const count = new Map<string, number>();
  for (const o of opened) count.set(o.part, (count.get(o.part) ?? 0) + 1);
  const other = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'the body';
  const drawn = posture && pose.posed?.parts.includes(other) ? ` ('${posture}')` : '';
  const cut = opened.reduce((sum, o) => sum + o.gap, 0);
  return {
    level: cut >= CUT_PLAIN ? 'error' : levelOf(gap),
    gap,
    box,
    message: `${where[0].toUpperCase()}${where.slice(1)}, ${how} opens a gap of about ${gap} units between '${part}' and '${other}'${drawn} along ${opened.length} units of their join (x ${box.x0}–${box.x1}, y ${box.y0}–${box.y1}), where '${part}' covers the edge of '${other}' at rest and moves off it. Overlap them further there, by at least ${gap + 2} units, so the join holds as the ${part} moves`,
  };
}
