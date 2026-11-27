import { linkFor, type Link, type Pt } from './chain.js';
import { spanAt, splitFingers, topLevelPieces, verticalExtent } from './svg.js';
import type { Character, RigName } from './types.js';

interface RigPart {
  parent?: string;
  /** In canonical coordinates. */
  pivot: [number, number];
  /** Draw order; lower is further back. */
  z: number;
  /** Hung as cloth (`hangs` with `cloth`): see springs.ts and cloth.ts. */
  cloth?: boolean;
  /** Drawn just behind this part, wherever it is drawn this pose (`hangs` with `behind`). */
  under?: string;
}

export interface Rig {
  name: RigName;
  width: number;
  height: number;
  parts: Record<string, RigPart>;
  /** Used for parts the character defines that the rig does not know about. */
  unknown: RigPart;
  required: string;
  /** Parts that animate when present; missing ones are worth a warning. */
  expected: string[];
  /** Parts that must reach the base line: the feet. Empty means "the lowest point". */
  feet: string[];
  /** Linter checks: `part` sinks into `into`, and with `pivot` also covers its own pivot. */
  joints: { part: string; into: string; pivot: boolean }[];
  /** Where a speech bubble points, in canonical coordinates: just above the head. */
  speaker: [number, number];
  /** Follow-through parts that swing on a spring unless the character lists its own. */
  springs: string[];
  /** Between the eyes: where a look starts and where others look to. */
  eye: [number, number];
  /**
   * Where a carried prop is held (`attach`): a point drawn in `part`, so it moves with it.
   * A person's is `armR`, the arm on the side they face (the front shoulder of a body drawn
   * three-quarters), which every one-handed verb uses unless the action names the other.
   */
  hold: { part: string; point: [number, number] };
  /**
   * Where the other hand holds what is carried in it: a bow, in the bow hand, so the
   * holding hand is free to draw the string (see `aim`). Only a rig with two hands has one.
   */
  farHold?: { part: string; point: [number, number] };
  /** A person's arm drawn in front of the body (`Character.nearArm`), when it isn't `armR`. */
  near?: string;
  /**
   * How far a hand's drawing reaches past its hold point down the hanging arm, per arm:
   * where the fingertips are, for a hand that lays its fingers on something (`play`). Set
   * by `rigOf` from the character's drawing when it can be read, with the hold moved into
   * the drawn fist.
   */
  fingers?: Record<string, number>;
  /**
   * Arms drawn hanging as a relaxed arm hangs, which rest as drawn: the engine's resting
   * elbow bend (`REST_BEND`) is for an arm drawn as a straight stroke. The
   * character's `relaxed`, and any arm drawn bent at least that far. Set by `rigOf`.
   */
  relaxed?: string[];
  /**
   * A person's lower body drawn sitting (`legR.sit`): how far in front of the front hip the
   * drawn thighs reach, read across the drawing at the hips, and how far down the drawings
   * for the posture go. A lap drawn as seen (a three-quarter body's thighs come toward the
   * viewer, so they are shorter than the rig's) is where the hands rest. `seat`: how far
   * under the hips the drawing meets the seat, when the character says (`lapSeat`).
   * `shoulders`: how far each arm's shoulder lies from its standing pivot in a body drawn
   * sitting turned unlike the standing one (`pivots` `armR.sit`). Set by `rigOf`.
   */
  lap?: { reach: number; bottom: number; seat?: number; shoulders?: Record<string, Pt> };
  /**
   * A person's lower body drawn down on one knee (`legR.kneel`): where its front knee is,
   * as the joint (`knee`, box units), and how far down the drawings for the posture go. A
   * drawn kneel is the character's own, so the body kneels to fit it rather than its bends:
   * a knee bend placed for the walk need not make the thigh as long as it is drawn kneeling.
   * Set by `rigOf`.
   */
  kneel?: { knee: Pt; bottom: number };
  /**
   * A person's lower body drawn down on both knees (`legR.knees`): how far down the drawings
   * for the posture go, which the body comes down to the floor by. Set by `rigOf`.
   */
  knees?: { bottom: number };
  /** Width of the ground shadow, canonical units: about the span of the feet. */
  shadow: number;
  /**
   * Parts whose outline is drawn with another part's, under its fill: where the two
   * overlap there is no line between them, so a neck grows out of the shoulders instead
   * of being stuck on in front of them. Keyed by the part, valued by the one it joins.
   */
  fuse: Record<string, string>;
  /**
   * Where each limb bends, in the limb's own coordinates: the knee on a leg, the elbow on
   * an arm, a point on the line the limb hangs along. The composer cuts a bent limb here,
   * turns the lower half (`Pose.bend`) and sweeps the limb as drawn round the outside of the
   * joint, so every limb drawn as one straight stroke gets a round joint for free.
   * A character's elbows move across to the middle of its arms as drawn (`rigOf`).
   */
  bends: Record<string, [number, number]>;
  /**
   * Parts that bend along their length (see chain.ts), and into how many links, unless the
   * character says otherwise (`Character.chains`): a quadruped's tail.
   */
  chains?: Record<string, number>;
  /** Each chain part's links, worked out from how this character draws it. */
  links?: Record<string, Link>;
  /**
   * Limbs whose joint points back, not forward: an animal's hind legs, which bend at the
   * hock. Lifting such a foot swings the joint back and tucks the foot forward under it,
   * where a knee or a wrist comes forward and lets the foot trail.
   */
  hocks?: string[];
  /** The underside a four-legged animal lies on; a character moves it (`belly`): a deer's is higher than a bear's. */
  belly?: number;
  /** Hooves: lying, the forelegs fold under the chest rather than stretch out in front. */
  hooves?: boolean;
  /**
   * A reptile's low sprawl rather than legs under the body: the belly just off the floor
   * and the knees and elbows out, so `sit` and `lie` only let the belly down, level, with
   * the feet where they stand, instead of tipping back onto the haunches; and the hind
   * knee points forward, the elbow back. A character says so (`sprawl`).
   */
  sprawl?: boolean;
  /** Where a person's torso ends (lower for a kurta): what `sit` rests on the seat. */
  hem?: number;
  /**
   * Where the torso is cut when the body bends over from the hips (`Pose.bend.torso`), its
   * box point: what is drawn below it (a shirt's tail, a kurta's skirt) hangs from here.
   */
  waist?: [number, number];
  /**
   * The turn: `parts` (the face) are drawn front-on, centred on x = `centre`, and the
   * engine slides them `shift` units toward the way the character faces and narrows them to
   * `narrow`, which turns a round head to three-quarters (`Pose.yaw`); a turning character's
   * face passes through front-on. The body turns with it: `body` parts narrow to
   * `bodyNarrow` about the centre and the `limbs` hang that much closer in, so the far
   * shoulder and hip go behind the body.
   */
  turn?: {
    parts: string[];
    centre: number;
    shift: number;
    narrow: number;
    body: string[];
    limbs: string[];
    bodyNarrow: number;
  };
}

/**
 * Humanoid: 200×400 box, feet on y=400, centre x=100. Drawn facing slightly right.
 * The engine rotates parts around these pivots, so artwork should hang from them:
 * arms from the shoulders, legs from the hips, the head from the neck.
 */
export const HUMANOID: Rig = {
  name: 'humanoid',
  width: 200,
  height: 400,
  required: 'torso',
  parts: {
    armL: { parent: 'torso', pivot: [76, 170], z: 0 }, // far arm, drawn behind the torso
    legL: { pivot: [86, 272], z: 1 },
    legR: { pivot: [114, 272], z: 2 },
    // A long skirt or sari over both legs, bent by them (skirt.ts): under the torso's hem.
    skirt: { pivot: [100, 272], z: 2.5 },
    // The skirt's inside, behind both legs and bent by them as the skirt is: where the legs
    // part or the cloth swings off a thigh, the skirt shows round the leg, not the ground.
    skirtBack: { pivot: [100, 272], z: 0.5 },
    torso: { pivot: [100, 272], z: 3 },
    head: { parent: 'torso', pivot: [100, 152], z: 5 },
    // Nose, cheeks, freckles, glasses: what is drawn on the face and turns with it.
    face: { parent: 'head', pivot: [100, 152], z: 5.5 },
    eyes: { parent: 'head', pivot: [100, 152], z: 6 },
    mouth: { parent: 'head', pivot: [100, 152], z: 7 },
    armR: { parent: 'torso', pivot: [124, 170], z: 8 }, // near arm, drawn in front
  },
  unknown: { parent: 'torso', pivot: [100, 272], z: 4 },
  expected: ['head', 'legL', 'legR', 'armL', 'armR'],
  feet: ['legL', 'legR'],
  joints: [
    { part: 'armL', into: 'torso', pivot: true },
    { part: 'armR', into: 'torso', pivot: true },
    { part: 'legL', into: 'torso', pivot: true },
    { part: 'legR', into: 'torso', pivot: true },
    { part: 'head', into: 'torso', pivot: false },
  ],
  speaker: [100, 8],
  springs: [],
  // Where the turned face puts them.
  eye: [122, 96],
  // The near hand, at the end of a hanging arm.
  hold: { part: 'armR', point: [129, 284] },
  // The far hand, its mirror.
  farHold: { part: 'armL', point: [71, 284] },
  shadow: 130,
  hem: 292,
  waist: [100, 272],
  // The chin keeps its line against the chest: a person's head sits in front of the body.
  fuse: {},
  // Knees halfway from the hip to the top of the shoe; elbows halfway down the arm.
  bends: { legL: [86, 330], legR: [114, 330], armL: [73, 226], armR: [127, 226] },
  // A third of the way round a head about 110 across: far enough that the face looks the
  // way the body goes, near enough that both eyes stay on it.
  // The body, wider than it is deep, narrows less than the face moves.
  turn: {
    parts: ['face', 'eyes', 'mouth'],
    centre: 100,
    shift: 22,
    narrow: 0.8,
    body: ['torso'],
    limbs: ['armL', 'armR', 'legL', 'legR'],
    bodyNarrow: 0.88,
  },
};

/**
 * Simple: 200×200 box, base on y=200. One `body` part plus optional face parts.
 * Good for animals, props and anything that moves by bobbing rather than walking.
 */
const SIMPLE: Rig = {
  name: 'simple',
  width: 200,
  height: 200,
  required: 'body',
  parts: {
    body: { pivot: [100, 200], z: 1 },
    eyes: { parent: 'body', pivot: [100, 100], z: 2 },
    mouth: { parent: 'body', pivot: [100, 100], z: 3 },
  },
  unknown: { parent: 'body', pivot: [100, 100], z: 4 },
  expected: [],
  feet: [],
  joints: [],
  speaker: [100, 8],
  springs: [],
  eye: [130, 80],
  hold: { part: 'body', point: [150, 110] },
  shadow: 120,
  fuse: {},
  bends: {},
};

/**
 * Quadruped: 260×200 box, feet on y=200, facing right. Every leg, the tail and the head
 * hang from the body, so tilting the body (sit, the gallop's rock) carries them; the ears
 * and face hang from the head. The body turns about the hips, which is how an animal sits.
 * L is the far side, R the near side, as on the humanoid: far legs behind the body.
 */
export const QUADRUPED: Rig = {
  name: 'quadruped',
  width: 260,
  height: 200,
  required: 'body',
  parts: {
    legBL: { parent: 'body', pivot: [66, 132], z: 0 }, // far hind leg
    legFL: { parent: 'body', pivot: [178, 132], z: 1 }, // far front leg
    tail: { parent: 'body', pivot: [44, 110], z: 2 },
    body: { pivot: [72, 132], z: 3 },
    legBR: { parent: 'body', pivot: [82, 132], z: 5 }, // near hind leg
    legFR: { parent: 'body', pivot: [194, 132], z: 6 }, // near front leg: points, waves
    // Both ears sit behind the head, so the head's outline closes their base: an ear in
    // front would carry its own line across the forehead and look stuck on.
    earL: { parent: 'head', pivot: [204, 46], z: 7 }, // far ear
    earR: { parent: 'head', pivot: [220, 46], z: 7.5 },
    head: { parent: 'body', pivot: [196, 108], z: 8 },
    eyes: { parent: 'head', pivot: [196, 108], z: 10 },
    mouth: { parent: 'head', pivot: [196, 108], z: 11 },
  },
  unknown: { parent: 'body', pivot: [124, 120], z: 4 },
  expected: ['head', 'legFL', 'legFR', 'legBL', 'legBR'],
  feet: ['legFL', 'legFR', 'legBL', 'legBR'],
  joints: [
    { part: 'legBL', into: 'body', pivot: true },
    { part: 'legFL', into: 'body', pivot: true },
    { part: 'legBR', into: 'body', pivot: true },
    { part: 'legFR', into: 'body', pivot: true },
    { part: 'tail', into: 'body', pivot: true },
    { part: 'head', into: 'body', pivot: false },
    { part: 'earL', into: 'head', pivot: true },
    { part: 'earR', into: 'head', pivot: true },
  ],
  speaker: [214, 8],
  springs: ['tail', 'earL', 'earR'],
  eye: [226, 62],
  // In the mouth, under the muzzle.
  hold: { part: 'head', point: [240, 100] },
  shadow: 200,
  // The head is drawn with its neck, which sinks into the shoulders. The near legs grow out
  // of the body the same way: a haunch or a shoulder with a line all round it reads as a
  // drumstick stuck on the side, so the line shows only where the leg leaves the body.
  // The far legs are behind the body, which already hides their tops.
  fuse: { head: 'body', legBR: 'body', legFR: 'body' },
  // Stifle on the hind legs, elbow on the front ones: halfway down.
  bends: {
    legBL: [66, 166],
    legFL: [178, 166],
    legBR: [82, 166],
    legFR: [194, 166],
  },
  hocks: ['legBL', 'legBR'],
  chains: { tail: 4 },
  belly: 152,
};

export const RIGS: Record<RigName, Rig> = {
  humanoid: HUMANOID,
  simple: SIMPLE,
  quadruped: QUADRUPED,
};

export function rigPart(rig: Rig, name: string): RigPart {
  return rig.parts[name] ?? rig.unknown;
}

/**
 * The rig a character is drawn on, with its own `hangs` (child parts, linted as joints; a
 * chain that loops or never reaches a rig part falls back to `unknown`), `pivots`, `bends`
 * and `chains` applied.
 */
export function rigOf(character: RigSource): Rig {
  const own = JOINTED.get(character);
  if (own) return own;
  const rig = relaxed(
    knelt(
      lapped(
        nearSide(handed(jointed(shaped(character), character), character), character),
        character
      ),
      character
    ),
    character
  );
  JOINTED.set(character, rig);
  return rig;
}

type RigSource = Pick<
  Character,
  'rig' | 'hangs' | 'belly' | 'hem' | 'lapSeat' | 'hooves' | 'muzzle' | 'relaxed'
> &
  Partial<Pick<Character, 'nearArm'>> &
  Partial<Pick<Character, 'pivots' | 'bends' | 'chains' | 'sprawl' | 'parts'>>;

const JOINTED = new WeakMap<object, Rig>();

function jointed(rig: Rig, character: RigSource): Rig {
  const pivots = Object.entries(character.pivots ?? {}).filter(([name]) => rig.parts[name]);
  const knees = Object.entries(character.bends ?? {}).filter(([name]) => rig.bends[name]);
  const sprawl = rig.belly !== undefined && !!character.sprawl;
  const chains = { ...rig.chains, ...character.chains };
  const parts = { ...rig.parts };
  for (const [name, pivot] of pivots) parts[name] = { ...parts[name], pivot };
  // A person bends from the hips: hips drawn higher or lower move the torso's turn with them,
  // or a bow swings the waist out from under itself (a pivot below the drawn hips).
  const hips = hipsMoved(rig, character);
  if (hips) parts.torso = { ...parts.torso, pivot: hips };
  const bends = { ...rig.bends, ...Object.fromEntries(knees) };
  // An unplaced elbow sits mid-arm as drawn: off a wide arm's centre line the turned
  // forearm would step out from under the upper arm.
  let centred = false;
  for (const [name, [kx, ky]] of Object.entries(rig.bends)) {
    if (!name.startsWith('arm') || character.bends?.[name]) continue;
    const span = spanAt(drawingOf(character, name) ?? '', ky, kx);
    if (!span || span[1] - span[0] > 80) continue;
    const mid = (span[0] + span[1]) / 2;
    if (Math.abs(mid - kx) < 0.5) continue;
    bends[name] = [Math.round(mid * 10) / 10, ky];
    centred = true;
  }
  const links: Record<string, Link> = {};
  for (const [name, spec] of Object.entries(chains)) {
    const svg = drawingOf(character, name);
    if (!svg) continue;
    const link = linkFor(svg, rigPart({ ...rig, parts }, name).pivot, spec as number | Pt[]);
    if (link && parts[name]?.cloth) link.shares = clothShares(link.shares.length);
    if (link) links[name] = link;
  }
  if (!pivots.length && !knees.length && !centred && !sprawl && !Object.keys(links).length)
    return rig;
  const own: Rig = { ...rig, parts, bends, links };
  if (hips && rig.waist) own.waist = hips;
  // A hand hangs at the end of its arm: an arm hung from a shoulder of the character's own
  // holds things that much further over.
  const hand = (hold: Rig['hold'] | undefined) => {
    if (!hold?.part.startsWith('arm')) return hold;
    const [dx, dy] = [0, 1].map((i) => parts[hold.part].pivot[i] - rig.parts[hold.part].pivot[i]);
    return dx || dy
      ? { part: hold.part, point: [hold.point[0] + dx, hold.point[1] + dy] as [number, number] }
      : hold;
  };
  own.hold = hand(rig.hold)!;
  own.farHold = hand(rig.farHold);
  if (sprawl) {
    // The hind knee comes forward as a person's does; the elbow goes back.
    own.sprawl = true;
    own.hocks = Object.keys(bends).filter((leg) => leg.startsWith('legF'));
  }
  return own;
}

/**
 * Where a humanoid's torso turns when the character moves both hips (`pivots`) and not the
 * torso: between them, as the rig's own torso turns between its hips.
 */
function hipsMoved(rig: Rig, character: RigSource): [number, number] | undefined {
  const own = character.pivots ?? {};
  const [l, r] = [own.legL, own.legR];
  if (rig.name !== 'humanoid' || own.torso || !l || !r) return undefined;
  return [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2];
}

/**
 * Each link's share of a cloth's turn: the tip far more than the root, the reverse of a
 * tail's. Cloth is held where it is tied on and hangs free below, so it swings from low
 * down; turning it from the top would lift what lies above the knot off the body.
 */
function clothShares(count: number): number[] {
  const w = Array.from({ length: count }, (_, i) => 1 + 2 * i);
  const sum = w.reduce((s, v) => s + v, 0);
  return w.map((v) => v / sum);
}

/**
 * How far down a hanging arm's drawing, shoulder to fingertips, the hand holds things: the
 * middle of the fist (the rig's own hold, 284 on an arm drawn from 170 to 299).
 */
const FIST = 0.88;

/**
 * The rig with each hand where the character drew it: an arm drawn longer or shorter than
 * the rig's holds things in its own fist (a long Gemini arm would hold them at the wrist,
 * the fingers sticking out past what they carry), or in the middle of the fingers drawn
 * apart to close round it, and how far the fingers reach past that (`Rig.fingers`). Only
 * an arm whose every piece can be read cheaply is measured; the rest keep the rig's hold,
 * and a reach no longer than the forearm (a sleeve hanging past the hand can't send it
 * away).
 */
function handed(rig: Rig, character: RigSource): Rig {
  const fingers: Record<string, number> = {};
  const fist = (hold: Rig['hold'] | undefined): Rig['hold'] | undefined => {
    const elbow = hold && rig.bends[hold.part];
    const svg = hold && elbow && drawingOf(character, hold.part);
    if (!hold || !elbow || !svg) return hold;
    const ends = topLevelPieces(svg).map((p) => verticalExtent(p));
    if (!ends.length || ends.some((e) => !e)) return hold;
    const bottom = Math.max(...ends.map((e) => e![1]));
    const top = rig.parts[hold.part].pivot[1];
    // A fist drawn round what it holds ends a few units past the grip, where an open hand
    // reaches on a hand's length: the prop goes through the middle of the fingers.
    const closed = closedFingers(svg);
    const y = closed ? (closed[0] + closed[1]) / 2 : top + FIST * (bottom - top);
    if (y <= elbow[1] + 1) return hold;
    const span = spanAt(svg, y, hold.point[0]);
    const x = span ? (span[0] + span[1]) / 2 : hold.point[0];
    fingers[hold.part] = Math.min(bottom - y, y - elbow[1]);
    return { part: hold.part, point: [Math.round(x * 10) / 10, Math.round(y * 10) / 10] };
  };
  const hold = fist(rig.hold)!;
  const farHold = fist(rig.farHold);
  if (!Object.keys(fingers).length) return rig;
  return { ...rig, hold, farHold, fingers };
}

/**
 * How far down the arm its fingers drawn apart (`splitFingers`) reach, when they can be
 * read: no further than a clip they are cut by (a hand traced as one shape redraws itself
 * inside a clip round the fist).
 */
function closedFingers(svg: string): [number, number] | undefined {
  const fingers = splitFingers(svg)?.fingers;
  if (!fingers) return undefined;
  const reach = (frag: string) => {
    const ends = topLevelPieces(frag).map((p) => verticalExtent(p));
    if (!ends.length || ends.some((e) => !e)) return undefined;
    return [Math.min(...ends.map((e) => e![0])), Math.max(...ends.map((e) => e![1]))];
  };
  let got = reach(fingers);
  for (const [, inner] of fingers.matchAll(/<clipPath\b[^>]*>([\s\S]*?)<\/clipPath>/g)) {
    const clip = reach(inner);
    if (got && clip) got = [Math.max(got[0], clip[0]), Math.min(got[1], clip[1])];
  }
  return got && got[0] < got[1] ? [got[0], got[1]] : undefined;
}

/**
 * How far a hanging arm is bent at the elbow at rest, degrees (`Pose.bend`): a straight
 * stroke hung straight looks stiff.
 */
export const REST_BEND = -8;

/**
 * The rig with the arms that rest as drawn (`Rig.relaxed`): those the character lists, and
 * those drawn bent at the elbow at least as far as the engine would bend them (most near
 * arms traced from Gemini's standing figures), which bent again hung their hands out past
 * where they were drawn. A straight one can't be told from a library stroke by its shape.
 */
function relaxed(rig: Rig, character: RigSource): Rig {
  if (rig.name !== 'humanoid') return rig;
  const listed = new Set<string>(character.relaxed ?? []);
  const arms = ['armL', 'armR'].filter((arm) => {
    if (listed.has(arm)) return true;
    const svg = defaultDrawing(character, arm);
    const fold = svg && rig.bends[arm] && drawnFold(svg, rig.parts[arm].pivot, rig.bends[arm]);
    return !!fold && fold >= -REST_BEND;
  });
  return arms.length ? { ...rig, relaxed: arms } : rig;
}

/**
 * How far an arm is drawn bent at its elbow, degrees, positive with the forearm turned the
 * way the engine bends one (the hand toward the way the person faces): the slant of the
 * drawing's middle down the forearm less its slant down the upper arm, each fitted through
 * the middle of the drawing across a dozen lines. The ends are left out: the shoulder's
 * cap, the elbow's turn and the hand. What can't be read cheaply (a group: shading laid
 * over the arm) is left out; undefined when the arm itself can't be read across.
 */
export function drawnFold(
  svg: string,
  [, py]: [number, number],
  [ex, ey]: [number, number]
): number | undefined {
  let bottom = -Infinity;
  for (const piece of topLevelPieces(svg))
    bottom = Math.max(bottom, verticalExtent(piece)?.[1] ?? -Infinity);
  if (bottom <= ey + 10 || ey <= py + 10) return undefined;
  const slant = (y0: number, y1: number): number | undefined => {
    const pts: Pt[] = [];
    let x = ex;
    for (let i = 0; i <= 12; i++) {
      const y = y0 + ((y1 - y0) * i) / 12;
      const span = spanAt(svg, y, x);
      if (!span) continue;
      x = (span[0] + span[1]) / 2;
      pts.push([x, y]);
    }
    if (pts.length < 6) return undefined;
    const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    let num = 0;
    let den = 0;
    for (const [x2, y] of pts) {
      num += (y - my) * (x2 - mx);
      den += (y - my) ** 2;
    }
    return (Math.atan(num / den) * 180) / Math.PI;
  };
  const upper = slant(py + 0.3 * (ey - py), ey - 0.1 * (ey - py));
  const fore = slant(ey + 0.1 * (bottom - ey), ey + 0.6 * (bottom - ey));
  return upper === undefined || fore === undefined ? undefined : fore - upper;
}

/** The rig knowing which arm is drawn in front (`Rig.near`), for a body drawn three-quarters. */
function nearSide(rig: Rig, character: RigSource): Rig {
  return character.nearArm === 'armL' && rig.farHold ? { ...rig, near: 'armL' } : rig;
}

/**
 * Whether what the rig's other hand (`Rig.farHold`) carries goes behind the holder: unless
 * that arm is the one drawn in front (`Rig.near`, a body drawn three-quarters).
 */
export function otherHandBehind(rig: Rig): boolean {
  return !!rig.farHold && rig.farHold.part !== rig.near;
}

/**
 * Whether an action's `hand` names the rig's other hand (`Rig.farHold`) rather than the one
 * that holds unless told (`Rig.hold`, `armR`). `near` is the arm drawn in front and `far`
 * the one behind the body: on a body drawn three-quarters (`nearArm: armL`) the holding
 * hand is the far one, the front shoulder's, which reaches out in front as Gemini draws it.
 */
export function otherHand(character: RigSource, hand?: 'near' | 'far' | 'back'): boolean {
  const rig = rigOf(character);
  if (!hand || hand === 'back' || !rig.farHold) return false;
  const near = rig.near ?? rig.hold.part;
  const far = near === rig.hold.part ? rig.farHold.part : rig.hold.part;
  return (hand === 'near' ? near : far) !== rig.hold.part;
}

/** What an action calls (`hand`) the rig's holding hand, or with `other` its other one. */
export function handWord(character: RigSource, other: boolean): 'near' | 'far' {
  const rig = rigOf(character);
  const arm = other && rig.farHold ? rig.farHold.part : rig.hold.part;
  return arm === (rig.near ?? rig.hold.part) ? 'near' : 'far';
}

/** How far below the hips a person sits: on the seat of the trousers. */
export const SEAT_DEPTH = 12;

/**
 * The rig with the lap a person is drawn sitting in (`Rig.lap`), when `legR.sit` can be
 * read across at the hips: the run of it there in front of the front hip. A lap drawn
 * meeting the seat lower (`lapSeat`) is drawn that much lower than the hips, and read
 * there. The bottom is every part's `sit` drawing's lowest point, as `takePosture`
 * measures it.
 */
function lapped(rig: Rig, character: RigSource): Rig {
  const sit = character.parts?.legR;
  if (rig.name !== 'humanoid' || typeof sit !== 'object' || !sit.sit) return rig;
  const [lx] = rig.parts.legL.pivot;
  const [rx, hip] = rig.parts.legR.pivot;
  const front = Math.max(lx, rx);
  const seat = character.lapSeat === undefined ? undefined : character.lapSeat - hip;
  const span = spanAt(sit.sit, hip + Math.max(0, (seat ?? SEAT_DEPTH) - SEAT_DEPTH), front);
  if (!span || span[1] <= front) return rig;
  const bottom = drawnBottom(character, 'sit');
  if (bottom === undefined) return rig;
  const shoulders: Record<string, Pt> = {};
  for (const arm of ['armL', 'armR']) {
    const at = character.pivots?.[`${arm}.sit`];
    const [x, y] = rig.parts[arm].pivot;
    if (at && (at[0] !== x || at[1] !== y)) shoulders[arm] = [at[0] - x, at[1] - y];
  }
  const lap = { reach: span[1] - front, bottom, seat };
  return { ...rig, lap: Object.keys(shoulders).length ? { ...lap, shoulders } : lap };
}

/**
 * The rig with the kneels a person is drawn in (`Rig.kneel`, `Rig.knees`). The front knee is the
 * frontmost point of `legR.kneel` between the hips and halfway down to its lowest point
 * (below that the shin runs down to the foot planted ahead), at the middle of the rows that
 * reach that far. The joint lies as far behind it as the front leg's bend lies behind that
 * leg's front edge, standing.
 */
function knelt(rig: Rig, character: RigSource): Rig {
  const legR = character.parts?.legR;
  if (rig.name !== 'humanoid' || typeof legR !== 'object') return rig;
  const both = legR.knees ? drawnBottom(character, 'knees') : undefined;
  if (both !== undefined) rig = { ...rig, knees: { bottom: both } };
  if (!legR.kneel) return rig;
  const drawing = legR.kneel;
  // The front leg as `kneel` takes it: the one whose hip is drawn further right.
  const front = rig.parts.legL.pivot[0] > rig.parts.legR.pivot[0] ? 'legL' : 'legR';
  const hip = rig.parts[front].pivot[1];
  const bottom = drawnBottom(character, 'kneel');
  if (bottom === undefined || bottom <= hip) return rig;
  // The far right of what is drawn across a row: the run nearest a point far off to the right.
  const edge = (svg: string, y: number) => spanAt(svg, y, 1e6)?.[1];
  const rows: [number, number][] = [];
  for (let y = Math.ceil(hip); y <= (hip + bottom) / 2; y++) {
    const x = edge(drawing, y);
    if (x !== undefined) rows.push([y, x]);
  }
  if (!rows.length) return rig;
  const most = Math.max(...rows.map(([, x]) => x));
  const at = rows.filter(([, x]) => x >= most - 0.5).map(([y]) => y);
  const [bx, by] = rig.bends[front];
  const standing = drawingOf(character, front);
  const inset = Math.max(0, (standing ? (spanAt(standing, by, bx)?.[1] ?? bx) : bx) - bx);
  const knee: Pt = [most - inset, (at[0] + at[at.length - 1]) / 2];
  return { ...rig, kneel: { knee, bottom } };
}

/** The lowest point of every part's drawing for a posture, as `takePosture` measures it. */
function drawnBottom(character: RigSource, variant: string): number | undefined {
  let bottom = -Infinity;
  for (const part of Object.values(character.parts ?? {}))
    if (typeof part === 'object' && part[variant])
      for (const piece of topLevelPieces(part[variant])) {
        const e = verticalExtent(piece);
        if (e) bottom = Math.max(bottom, e[1]);
      }
  return Number.isFinite(bottom) ? bottom : undefined;
}

/** Its only drawing, or its default variant's (its first, if it has no default). */
function defaultDrawing(character: RigSource, name: string): string | undefined {
  const part = character.parts?.[name];
  return typeof part === 'string' ? part : part && (part.default ?? Object.values(part)[0]);
}

/** Its only drawing, or its first variant's. */
export function drawingOf(character: RigSource, name: string): string | undefined {
  const part = character.parts?.[name];
  return typeof part === 'string' ? part : part && Object.values(part)[0];
}

/** The rig with the parts the character hangs, and its belly, hem, hooves and muzzle. */
function shaped(character: RigSource): Rig {
  const rig = hungRig(character);
  const belly = rig.belly === undefined ? undefined : character.belly;
  const hem = rig.hem === undefined ? undefined : character.hem;
  const hooves = rig.belly !== undefined && !!character.hooves;
  // A quadruped's own mouth (a camel's, up a long neck): what holds a prop and what `eat` lowers.
  const muzzle = rig.belly === undefined ? undefined : character.muzzle;
  if ((belly ?? rig.belly) === rig.belly && (hem ?? rig.hem) === rig.hem && !hooves && !muzzle)
    return rig;
  const key = `${belly}/${hem}/${hooves}/${muzzle}`;
  let own = MOVED.get(rig);
  if (!own) MOVED.set(rig, (own = new Map()));
  if (!own.has(key))
    own.set(key, {
      ...rig,
      belly: belly ?? rig.belly,
      hem: hem ?? rig.hem,
      hooves,
      hold: muzzle ? { part: rig.hold.part, point: muzzle } : rig.hold,
    });
  return own.get(key)!;
}

const MOVED = new WeakMap<Rig, Map<string, Rig>>();

const HUNG = new WeakMap<object, Rig>();

function hungRig(character: Pick<Character, 'rig' | 'hangs'>): Rig {
  const base = RIGS[character.rig];
  const hangs = character.hangs;
  if (!hangs || !Object.keys(hangs).length) return base;
  const cached = HUNG.get(hangs);
  if (cached?.name === base.name) return cached;
  const parts = { ...base.parts };
  const joints = [...base.joints];
  const place = (name: string, seen: Set<string>): RigPart | undefined => {
    if (parts[name]) return parts[name];
    const h = hangs[name];
    if (!h || seen.has(name)) return undefined;
    seen.add(name);
    const from = place(h.from, seen);
    if (!from) return undefined;
    parts[name] = { parent: h.from, pivot: h.at, z: from.z + (h.front ? 0.05 : -0.05) };
    if (h.cloth) parts[name].cloth = true;
    // Cloth down a person's back hangs behind all of them, the legs and a skirt too (its inside
    // as well): hung just behind the torso, a pallu reaching below the hips lay over the sari.
    if (h.cloth && !h.front && base.turn?.body.includes(h.from)) {
      const legs = [...base.feet, 'skirtBack']
        .map((leg) => base.parts[leg]?.z)
        .filter((z) => z !== undefined);
      if (legs.length) parts[name].z = Math.min(...legs) - 0.05;
    }
    if (h.behind) {
      parts[name].under = h.behind;
      const under = place(h.behind, seen);
      if (under) parts[name].z = under.z - 0.05;
    }
    joints.push({ part: name, into: h.from, pivot: true });
    return parts[name];
  };
  for (const name of Object.keys(hangs)) if (!base.parts[name]) place(name, new Set());
  const rig = { ...base, parts, joints };
  HUNG.set(hangs, rig);
  return rig;
}
