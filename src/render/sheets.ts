import { depthOf, perspectiveAt } from '../engine/depth.js';
import { groundOf, middleY } from '../engine/area.js';
import type { Finding } from '../engine/world.js';
import type { Area } from '../engine/types.js';
import {
  beatWings,
  bowFlex,
  backOf,
  castsShadow,
  catchPart,
  characterBody,
  drawnOver,
  heldAmong,
  holdDrawnArms,
  keepOffFloor,
  onNearArm,
  partTip,
  placeCharacter,
  poseFor,
  renderActor,
  renderArchery,
  SHADOW_DEFS,
  shadowSvg,
  takePosture,
} from '../engine/actor.js';
import { endBody, type End } from '../engine/ends.js';
import { DAYLIGHT } from '../engine/shade.js';
import { MAX_TURN, SKIRT_MAX_TURN, springParts } from '../engine/springs.js';
import { SWAY_FAR, swayMost, swayTip } from '../engine/sway.js';
import { LOOK_LIMIT, sailLean } from '../engine/timeline.js';
import { composeFrame, layerTransform, PARALLAX } from '../engine/compose.js';
import { cullOffFrame, IDENTITY } from '../engine/cull.js';
import { createHash } from 'node:crypto';
import { frameSvg, keepPixels, PICTURE_HOST } from './sketch.js';
import { rasterizePixels } from './raster.js';
import { CAST_DEFS, castLights, floorMap, throwOf } from '../engine/cast.js';
import { effectsSvg, fireLights, type EffectLayer } from '../engine/effects.js';
import { strikeAt } from '../engine/weather.js';
import { cueSheet, shotStarts, type Bus, type Cue } from '../engine/sound.js';
import {
  AMOUNT,
  applyVerb,
  basePose,
  EMOTION_FACE,
  isPosture,
  laughFace,
  leanForward,
  pickVariant,
  propUp,
  pullAt,
  pullBeats,
  resolveFace,
  sitAstride,
  type Pose,
  type VerbHow,
} from '../engine/motion.js';
import { landingTime } from '../engine/gait.js';
import { otherHand, rigOf } from '../engine/rigs.js';
import { escapeXml, n, scopeIds } from '../engine/svg.js';
import {
  STAGE_SHORTCUTS,
  resolveCamera,
  resolveFrame,
  resolvePosition,
} from '../engine/timeline.js';
import {
  CharacterSchema,
  ProjectMetaSchema,
  SceneSchema,
  ShotSchema,
  type Character,
  type Emotion,
  type Project,
  type Scene,
  type Shot,
} from '../engine/types.js';
import { lintCharacter, partBox } from '../project/construction.js';

const LABEL_FONT = 'Helvetica, Arial, sans-serif';

/** A drawn frame's content without its own `<svg>` wrapper, to nest it in another. */
export const innerSvg = (svg: string): string =>
  svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');

interface Cell {
  label: string;
  pose: Pose;
  /** Vertical shift of the feet line, for poses that hang below it (sit). */
  lift?: number;
  /** Lifted with nothing under the feet (astride: the mount's flank). */
  hangs?: boolean;
  /** Horizontal shift back, for poses that reach forward out of the cell (legs out). */
  shift?: number;
  /** Drawn smaller, for a pose wider than the cell (a person lying down). */
  zoom?: number;
  /** Drawn with the character, in its box: a bow and arrow in the hands, a bow's string. */
  extra?: string;
  /** Drawn behind the character, in its box: a bow in the far hand. */
  under?: string;
  /** The near arm drawn again over `extra`: the hand on a bow's string, over the arrow. */
  nearOver?: boolean;
  /** Drawn end-on instead (`Character.ends`), standing or at this phase of a walk. */
  end?: { view: End; phase?: number };
  /** A bow drawn with its limbs bent back this far (`bowFlex`), its string pulled. */
  flex?: number;
  /** A prop turned this far about its grip, degrees clockwise: a sail leaned by the wind. */
  tilt?: number;
  /** A point marked in the character's box: where a drawn arm pose's hand holds (`hands`). */
  mark?: [number, number];
  /**
   * The arm holding `extra` and how it is drawn round it (`heldAmong`): its fingers again
   * over it, and what is drawn over that arm.
   */
  grip?: { arm: string; fingers: boolean; front: boolean };
}

/** A bow with its string drawn into its main part, straight from tip to tip, for a sheet. */
function withString(bow: Character): Character {
  const [[ax, ay], [bx, by]] = bow.bowstring!;
  const d = `M${ax} ${ay} L${bx} ${by}`;
  const line = `<path d='${d}' stroke='#f4ead2' stroke-width='2.2'/>`;
  const part = bow.parts.body;
  const body =
    typeof part === 'string'
      ? part + line
      : Object.fromEntries(Object.entries(part).map(([k, v]) => [k, v + line]));
  return { ...bow, parts: { ...bow.parts, body } };
}

/** A plain bow and arrow for the pose sheet's archery cells, sized to the archer. */
function sheetArchery(archer: Character): { bow: Character; arrow: Character } {
  const bow = CharacterSchema.parse({
    id: 'sheet-bow',
    name: 'bow',
    rig: 'simple',
    height: Math.round(archer.height * 0.66),
    grip: [110, 100],
    bowstring: [
      [80, 10],
      [80, 190],
    ],
    colors: { line: '#3a2a1a' },
    parts: {
      body:
        `<path d='M80 10 Q86 4 92 6 Q118 50 116 100 Q118 150 92 194 Q86 196 80 190 Q108 150 106 100 Q108 50 80 10 Z' fill='#b9803c'/>` +
        `<rect x='104' y='88' width='14' height='24' rx='3' fill='#b3262b'/>`,
    },
  });
  const arrow = CharacterSchema.parse({
    id: 'sheet-arrow',
    name: 'arrow',
    rig: 'simple',
    height: Math.round(archer.height * 0.38),
    grip: [6, 180],
    tip: [198, 180],
    colors: { line: '#3a2a1a' },
    parts: {
      body:
        `<path d='M8 177 L176 178 L176 182 L8 183 Z' fill='#d2ad6c'/>` +
        `<path d='M10 179 L22 166 L44 177 L44 183 L22 194 L10 181 Z' fill='#f6f1e6'/>` +
        `<path d='M172 172 L198 180 L172 188 L177 180 Z' fill='#6b7078'/>`,
    },
  });
  return { bow, arrow };
}

/**
 * A cell drawn by the engine itself from a little shot of its own: `character` at the middle
 * of the floor with `props` (each cast there too; `hidden` ones start unseen) and `actions`,
 * at `t`. As the frame draws them: a prop in the far hand behind (`under`), the rest over
 * the body, under the arm that works them (the near arm, or the hand on an instrument's
 * strings), which is drawn again on top (see compose.ts).
 */
function shotCell(
  character: Character,
  props: Character[],
  actions: unknown[],
  label: string,
  t: number,
  hidden: string[] = []
): Cell {
  const rig = rigOf(character);
  const s = character.height / rig.height;
  const at = { x: 500, y: 1000 };
  const shot = ShotSchema.parse({
    id: 'sheet',
    scene: 'sheet',
    duration: 10,
    cast: {
      [character.id]: { at },
      ...Object.fromEntries(
        props.map((p) => [p.id, { at, ...(hidden.includes(p.id) ? { visible: false } : {}) }])
      ),
    },
    actions,
  });
  const p: Project = {
    meta: ProjectMetaSchema.parse({ title: 'sheet', width: 1000, height: 1000 }),
    characters: { [character.id]: character, ...Object.fromEntries(props.map((c) => [c.id, c])) },
    scenes: { sheet: SceneSchema.parse({ id: 'sheet', name: 'sheet', svg: '' }) },
    shots: [shot],
  };
  const frame = resolveFrame(p, shot, t);
  const who = frame.actors.find((a) => a.id === character.id)!;
  let under = '';
  let over = '';
  for (const a of frame.actors) {
    if (a.id === character.id) continue;
    if (a.behind) under += renderActor(a, t);
    if (a.behind) over += renderArchery(a);
    else over += renderActor(a, t) + renderArchery(a);
  }
  // From the little shot's scene into the character's box, kept inside the cell.
  const id = `tk-sheet-${label.replace(/\W/g, '')}`;
  const place = (svg: string, key: string) =>
    `<defs><clipPath id='${id}-${key}'><rect x='${rig.width / 2 - 82}' y='-120' width='214' height='540'/></clipPath></defs>` +
    `<g clip-path='url(#${id}-${key})'><g transform='translate(${rig.width / 2} ${rig.height}) scale(${n(1 / s)}) translate(${-at.x} ${-at.y})'>${svg}</g></g>`;
  return {
    label,
    pose: poseFor(who, t),
    under: place(under, 'under'),
    extra: place(over, 'over'),
    nearOver: true,
    shift: 25,
  };
}

/**
 * An archer's cells: the bow held up at full draw (level, and up at a bird), and the moment
 * after the arrow is loosed.
 */
function archeryCells(character: Character): Cell[] {
  const { bow, arrow } = sheetArchery(character);
  const eye = 1000 - character.height * 0.72;
  const cell = (label: string, up: number, t: number): Cell =>
    shotCell(
      character,
      [bow, arrow],
      [
        { t: 0, actor: 'sheet-bow', attach: character.id },
        {
          t: 0,
          actor: character.id,
          do: 'aim',
          to: { x: 2500, y: eye - 2000 * Math.tan((up * Math.PI) / 180) },
          arrow: 'sheet-arrow',
          duration: 8,
        },
        { t: 2, actor: character.id, do: 'shoot' },
      ],
      label,
      t,
      ['sheet-arrow']
    );
  return [cell('aim', 8, 1.2), cell('aim: up 35°', 35, 1.2), cell('shoot: loosed', 8, 2.012)];
}

/** A person playing a plain lyre (`play`): held before the chest, a hand on its strings. */
function playCell(character: Character): Cell {
  const lyre = CharacterSchema.parse({
    id: 'sheet-lyre',
    name: 'lyre',
    rig: 'simple',
    height: Math.round(character.height * 0.3),
    grip: [142, 90],
    strings: [100, 110],
    colors: { line: '#3a2a1a' },
    parts: {
      body:
        `<path d='M70 150 Q40 90 58 30 L70 32 Q56 90 82 150 Z M130 150 Q160 90 142 30 L130 32 Q144 90 118 150 Z' fill='#5a4030'/>` +
        `<rect x='56' y='32' width='88' height='10' fill='#7a5230'/>` +
        `<path d='M86 42 L86 170 M95 42 L95 170 M105 42 L105 170 M114 42 L114 170' stroke='#e9d8a6' stroke-width='2'/>` +
        `<ellipse cx='100' cy='168' rx='44' ry='32' fill='#b5772e'/>`,
    },
  });
  return shotCell(
    character,
    [lyre],
    [
      { t: 0, actor: 'sheet-lyre', attach: character.id },
      { t: 0, actor: character.id, do: 'play', duration: 8 },
    ],
    'play',
    2
  );
}

/**
 * A pole held upright in each hand drawn with its fingers apart (`splitFingers`), between
 * the palm and the fingers as a frame draws it; and in each hand of a body that draws it
 * in among its parts otherwise (`heldAmong`: a body drawn three-quarters).
 */
function gripCells(character: Character): Cell[] {
  const pole = CharacterSchema.parse({
    id: 'sheet-pole',
    name: 'pole',
    rig: 'simple',
    height: Math.round(character.height * 0.6),
    parts: { body: `<rect x='93' y='0' width='14' height='200' rx='4' fill='#8a5a32'/>` },
  });
  return (['near', 'far'] as const).flatMap((hand) => {
    const cell = shotCell(
      character,
      [pole],
      [{ t: 0, actor: 'sheet-pole', attach: character.id, hand }],
      hand === 'near' ? 'holds' : 'holds far',
      1
    );
    const grip = heldAmong(character, cell.pose, otherHand(character, hand));
    if (!grip) return [];
    const label = grip.fingers ? `${cell.label}: fingers` : cell.label;
    // A pole in a hand drawn behind the body is drawn behind it: in among its parts here.
    return [{ ...cell, label, extra: cell.under! + cell.extra!, under: '', nearOver: false, grip }];
  });
}

/** A bow's own cells: its string, straight, and the bow drawn with the string pulled back. */
function bowCells(character: Character, base: () => Pose): Cell[] {
  const [[ax, ay], [bx, by]] = character.bowstring!;
  const line = character.colors.line ?? '#2a2320';
  const path = (d: string) =>
    `<path d='${d}' fill='none' stroke='${line}' stroke-width='5' stroke-linejoin='round'/><path d='${d}' fill='none' stroke='#f4ead2' stroke-width='2.2' stroke-linejoin='round'/>`;
  const flex = bowFlex(character, 1);
  const [fa, fb] = [flex.map([ax, ay]), flex.map([bx, by])];
  // Pulled back about as far as an archer's arm takes it from the grip.
  const [gx, gy] = character.grip ?? [100, 100];
  const pulled = path(`M${n(fa[0])} ${n(fa[1])} L${n(gx - 150)} ${n(gy)} L${n(fb[0])} ${n(fb[1])}`);
  return [{ label: 'drawn (in an aim)', pose: base(), extra: pulled, shift: -40, flex: 1 }];
}

/** A character's face on a sheet, at one fixed moment of the blink and the talk. */
const sheetFace = (c: Character, emotion: Emotion = 'neutral', talking = false, back = false) =>
  resolveFace(c.parts, { emotion, overrides: {}, talking, t: 0.06, phase: 0.2, back });

/** Every pose the engine can put a character in, so the agent sees the whole range at once. */
export function characterSheetSvg(character: Character): string {
  const rig = rigOf(character);
  const make = (
    label: string,
    build: () => Pose,
    emotion: Emotion = 'neutral',
    talking = false
  ): Cell => {
    const pose = build();
    keepOffFloor(rig, pose, 'tail');
    pose.face = sheetFace(character, emotion, talking, pose.back);
    beatWings(character, pose, false, 0);
    takePosture(character, rig, pose);
    return { label, pose };
  };
  const base = (loco: Parameters<typeof basePose>[1], t: number) => basePose(rig, loco, t, 0);
  // A pose worked out by the timeline keeps its own face; the sheet's is the neutral one.
  const faced = (pose: Pose): Pose => {
    keepOffFloor(rig, pose, 'tail');
    pose.face = sheetFace(character, 'neutral', false, pose.back);
    return pose;
  };
  const withVerb =
    (
      verb: Parameters<typeof applyVerb>[2],
      u: number,
      loco: Parameters<typeof basePose>[1] = 'idle',
      seat = 0,
      how: VerbHow = {},
      to?: [number, number]
    ) =>
    () => {
      const p = base(loco, 0);
      applyVerb(rig, p, verb, u, seat, to, 1, undefined, false, 0, how);
      return p;
    };
  // Laughing: the head back and the face laughing on a "ha".
  const laughing = (label: string, amount: number): Cell => {
    const cell = make(label, withVerb('laugh', 0.375, 'idle', 0, { amount }));
    laughFace(character.parts, cell.pose.face, {}, 0.375, 1, amount);
    return cell;
  };
  // Label an emotion cell with any part that could not give the variant it wanted, so a
  // missing `eyes.angry` is visible on the sheet instead of silently rendering as open eyes.
  const emotionLabel = (emotion: Emotion): string => {
    const notes: string[] = [];
    for (const [name, wanted] of Object.entries(EMOTION_FACE[emotion])) {
      const part = character.parts[name];
      if (!part || typeof part === 'string') continue;
      const picked = pickVariant(part, name, wanted);
      if (picked !== wanted[0]) notes.push(`${name}→${picked}`);
    }
    return notes.length ? `${emotion} · ${notes.join(' ')}` : emotion;
  };
  const emotionCell = (emotion: Emotion) =>
    make(emotionLabel(emotion), () => base('idle', 0), emotion);
  // A pull at the top of a jerk (its second, of the default three over three seconds), on
  // `to`, sat first when `seat` is given.
  const PULL_SPAN = 3;
  let jerk = 0;
  for (let u = 0, most = -1; u <= 1; u += 0.005) {
    const { haul } = pullBeats(u, PULL_SPAN);
    if (u > 0.4 && u < 0.6 && haul > most) [jerk, most] = [u, haul];
  }
  const pulling = (to: [number, number], seat?: number) => () => {
    const p = base('idle', 0);
    if (seat !== undefined) applyVerb(rig, p, 'sit', 1, seat);
    applyVerb(rig, p, 'pull', jerk, 0, to, PULL_SPAN, undefined, false, 0, { amount: 0.8 });
    return p;
  };
  // A spring part caught at a point (`catch`) off to the side of and below where it hangs,
  // bent to keep its tip there while the body hauls: the point ringed.
  const caught = springParts(character).find((part) => rig.parts[part] && partTip(character, part));
  const caughtCell = (): Cell | undefined => {
    if (!caught) return undefined;
    const cell = make(`${caught}: caught`, pulling([226, 262]));
    const p = cell.pose;
    const [tx, ty] = partTip(character, caught)!;
    const [px, py] = rig.parts[caught].pivot;
    const len = Math.hypot(tx - px, ty - py);
    // Back and down from where it hangs, most of its length away, on or over the floor.
    const to: [number, number] = [px - 0.65 * len, Math.min(rig.height - 6 - p.dy, py + 0.6 * len)];
    catchPart(rig, p, caught, [tx, ty], to);
    return { ...cell, mark: [to[0] + p.dx, to[1] + p.dy], shift: -20 };
  };
  const quad = rig.name === 'quadruped';
  const far =
    rig.feet.length === 2 && [...rig.feet].sort((a, b) => rig.parts[a].z - rig.parts[b].z)[0];
  const farLanding = far ? landingTime(rig, 'run', far) : undefined;
  // The follow-through parts that turn about a pivot of the rig's.
  // A draped skirt trails as cloth does (springs.ts), though it is no spring part.
  const thrown = [
    ...springParts(character),
    ...(character.parts.skirt !== undefined ? ['skirt'] : []),
  ].filter((part, i, all) => rig.parts[part] && all.indexOf(part) === i);
  const cells: Cell[] = [
    make('idle', () => base('idle', 0)),
    make('walk', () => base('walk', quad ? 0.175 : 0.16)),
    ...(quad
      ? [
          make('run: stretched', () => base('run', 0.12)),
          make('run: gathered', () => base('run', 0.36)),
        ]
      : // As the far foot lands, the near heel kicked up behind it.
        [make('run', () => base('run', farLanding ?? 0.1))]),
    ...(rig.name === 'humanoid'
      ? [
          make('walk: lean 0.5', () => {
            const p = base('walk', 0.16);
            leanForward(rig, p, 0.5);
            return p;
          }),
        ]
      : []),
    // Wings at the top and the bottom of the beat.
    ...(character.flaps?.length
      ? (
          [
            ['fly: wings up', 0],
            ['fly: wings down', 0.4],
          ] as const
        ).map(([label, cycle]) => {
          const cell = make(label, () => base('fly', 0));
          beatWings(character, cell.pose, true, cycle);
          return cell;
        })
      : []),
    make('wave', withVerb('wave', 0.3)),
    make('point', withVerb('point', 0.5)),
    make('jump: crouch', withVerb('jump', 0.1)),
    make('jump', withVerb('jump', 0.5)),
    make('tremble', withVerb('tremble', 0.3)),
    // Food at the mouth (head down to it, on four legs), chewing with the mouth open.
    {
      ...make('eat', withVerb('eat', 0.42), 'neutral', true),
      ...(quad ? { zoom: 0.8, shift: 30 } : {}),
    },
    { ...make('pickup', withVerb('pickup', 0.5)), zoom: 0.8, shift: 30 },
    ...(rig.name === 'humanoid'
      ? [
          // Hands out to a table at waist height in front, and to the dusting in front of
          // the chest.
          make('pickup: table', () => {
            const p = base('idle', 0);
            applyVerb(rig, p, 'pickup', 0.5, 0, [222, 250]);
            return p;
          }),
          // The same off the floor bent from the waist, the legs straight.
          {
            ...make('pickup: waist', withVerb('pickup', 0.5, 'idle', 0, { stoop: 'waist' })),
            zoom: 0.8,
            shift: 30,
          },
          make('wipe', withVerb('wipe', 0.4)),
          // Hauling on something at the waist in front, both hands on it; and sat, on
          // something low in front (a wedge in the log it sits astride).
          { ...make('pull', pulling(pullAt(rig, 236))), shift: -25 },
          { ...make('pull: sat', pulling(pullAt(rig, 224, 46), 0)), shift: 40 },
          // Handing something over: the near hand out in front, where the other's meets it.
          make('give', withVerb('give', 0.5)),
          // Up a ladder, from behind: one hand reaching for the next rung, the other foot up.
          make('climb', () => {
            const p = base('climb', 0.28);
            p.back = true;
            p.depth = 0.75;
            p.yaw = 2;
            return faced(p);
          }),
          // A dig's stroke: the tool up over the shoulder, then bent over into the blow.
          make('dig: lift', withVerb('dig', 0.34)),
          { ...make('dig: blow', withVerb('dig', 0.58)), zoom: 0.8, shift: 30 },
          // Drawing a bow, held at full draw, and just loosed.
          ...archeryCells(character).map((c) => ({ ...c, pose: faced(c.pose) })),
          // Playing an instrument, a hand on its strings.
          ...[playCell(character)].map((c) => ({ ...c, pose: faced(c.pose) })),
          // A pole closed in each fist drawn with its fingers apart.
          ...gripCells(character).map((c) => ({ ...c, pose: faced(c.pose) })),
          // A small bow and a deep one, a duck, kneeling on one knee and on both, a laugh
          // and a chuckle.
          {
            ...make('bow', withVerb('bow', 0.5, 'idle', 0, { amount: AMOUNT.bow })),
            zoom: 0.75,
            shift: 45,
          },
          {
            ...make('bow: deep', withVerb('bow', 0.5, 'idle', 0, { amount: 1 })),
            zoom: 0.6,
            shift: 30,
          },
          { ...make('duck', withVerb('duck', 0.5)), zoom: 0.85, shift: 25 },
          { ...make('kneel', withVerb('kneel', 0.5)), zoom: 0.9, shift: 10 },
          { ...make('kneel: both', withVerb('kneel', 0.5, 'idle', 0, { knees: 2 })), shift: -15 },
          laughing('laugh', AMOUNT.laugh!),
          laughing('laugh: chuckle', 0.3),
          // On a seat as high as a shin, the dashed line, with the floor below it.
          { ...make('sit', withVerb('sit', 1, 'idle', 70)), lift: 70 },
          { ...make('sit: ground', withVerb('sit', 1)), shift: 55 },
          // Astride a mount: the seat on the line, the legs hanging below it.
          {
            ...make('astride', () => {
              const p = base('idle', 0);
              sitAstride(rig, p, 1, 0);
              return p;
            }),
            lift: 105,
            hangs: true,
          },
        ]
      : quad
        ? [make('sit', withVerb('sit', 1)), make('pull', pulling([0, 0]))]
        : [
            make('bounce', withVerb('bounce', 0.25)),
            ...(character.bowstring ? bowCells(character, () => base('idle', 0)) : []),
          ]),
    // Lying is layered on sitting on the ground, as the timeline does it.
    {
      ...make('lie', () => {
        const p = base('idle', 0);
        applyVerb(rig, p, 'sit', 1);
        applyVerb(rig, p, 'lie', 1);
        return p;
      }),
      ...(rig.name === 'humanoid' ? { zoom: 0.5, shift: -40 } : {}),
    },
    // The head and shoulders raised, as on someone's lap.
    ...(rig.name === 'humanoid'
      ? [
          {
            ...make('lie: propped', () => {
              const p = base('idle', 0);
              applyVerb(rig, p, 'sit', 1);
              applyVerb(rig, p, 'lie', 1);
              propUp(rig, p, 1);
              return p;
            }),
            zoom: 0.5,
            shift: -40,
          },
        ]
      : []),
    make('talking', () => base('idle', 0), 'neutral', true),
    // Halfway through a turn the face looks straight out: check it is centred on the head.
    ...(rig.turn
      ? [
          make('turning', () => {
            const p = base('idle', 0);
            p.yaw = 0;
            return p;
          }),
          // Walking into the screen: the face hidden, the `back` variants drawn.
          make('from behind', () => {
            const p = base('idle', 0);
            p.back = true;
            return p;
          }),
        ]
      : []),
    ...(character.parts.eyes
      ? [
          make('looking up', () => {
            const p = base('idle', 0);
            const head = rig.name === 'simple' ? 'body' : 'head';
            p.rot[head] = (p.rot[head] ?? 0) - LOOK_LIMIT[rig.name];
            return p;
          }),
        ]
      : []),
    // A tail and ears thrown as far as follow-through ever throws them, each way: a part
    // rooted shallow in the body comes away at one end of the swing.
    ...(thrown.length
      ? ([-MAX_TURN, MAX_TURN] as const).map((deg) =>
          make(`follow-through ${deg > 0 ? '+' : '−'}${MAX_TURN}°`, () => {
            const p = base('idle', 0);
            // A skirt, held round the legs, is thrown no further than its own limit.
            for (const part of thrown)
              p.rot[part] =
                (p.rot[part] ?? 0) + (part === 'skirt' ? Math.sign(deg) * SKIRT_MAX_TURN : deg);
            return p;
          })
        )
      : []),
    ...(caught ? [caughtCell()!] : []),
    // A sail carried in a gale, leaned about its grip as far as the wind ever leans it. In
    // the hand it is turned to face downwind, so it only ever leans toward its drawn right.
    ...(character.sail
      ? [
          {
            ...make(`in a gale +${Math.round(sailLean(character.sail))}°`, () => base('idle', 0)),
            tilt: sailLean(character.sail),
          },
        ]
      : []),
    // End-on drawings, standing and mid-stride (a leg up), for walking up or down the screen.
    ...(['back', 'front'] as const).flatMap((view) =>
      character.ends?.[view]
        ? [
            { ...make(`${view} view`, () => base('idle', 0)), end: { view } },
            { ...make(`${view} view: walk`, () => base('idle', 0)), end: { view, phase: 0.8 } },
          ]
        : []
    ),
    emotionCell('happy'),
    emotionCell('sad'),
    emotionCell('surprised'),
    emotionCell('angry'),
    emotionCell('scared'),
  ];
  // Variants of parts the emotions do not drive (a lantern's lit body, a tilted hat) are
  // only ever selected by a `face` action, so show each one or the agent cannot check it.
  for (const [name, part] of Object.entries(character.parts)) {
    if (typeof part === 'string' || name === 'eyes' || name === 'mouth') continue;
    for (const variant of Object.keys(part)) {
      // `default` is the idle cell; `back` is on the from-behind cell; a posture on the
      // sit cells.
      if (variant === 'default' || variant === 'back' || isPosture(variant)) continue;
      const cell = make(`${name}: ${variant}`, () => base('idle', 0));
      cell.pose.face[name] = variant;
      // A drawn arm pose, held as drawn, with its hand marked.
      holdDrawnArms(character, cell.pose, new Set());
      cell.mark = character.hands?.[name]?.[variant];
      cells.push(cell);
    }
  }

  const cols = rig.width > 200 ? 6 : 7;
  const cellW = Math.max(230, rig.width + 30);
  const cellH = rig.height + 170;
  const rows = Math.ceil(cells.length / cols);
  const W = cols * cellW;
  const H = rows * cellH + 40;
  let out = `<svg xmlns='http://www.w3.org/2000/svg' width='${W}' height='${H}' viewBox='0 0 ${W} ${H}'><defs>${SHADOW_DEFS}</defs><rect width='${W}' height='${H}' fill='#e9eef3'/>`;
  const shadow = castsShadow(character);
  out += `<text x='12' y='26' font-family='${LABEL_FONT}' font-size='18' fill='#333'>${escapeXml(character.name)} (${character.id}) · rig ${rig.name} · height ${character.height}px${shadow ? '' : ' · no ground shadow'}</text>`;
  cells.forEach((cell, i) => {
    const cx = (i % cols) * cellW;
    const cy = 40 + Math.floor(i / cols) * cellH;
    const feetY = cy + 110 + rig.height - (cell.lift ?? 0);
    out += `<rect x='${cx + 8}' y='${cy + 8}' width='${cellW - 16}' height='${cellH - 16}' rx='10' fill='#fff' stroke='#cfd6dd'/>`;
    out += `<line x1='${cx + 20}' y1='${feetY}' x2='${cx + cellW - 20}' y2='${feetY}' stroke='#bbb' stroke-dasharray='4 4'/>`;
    if (cell.lift && !cell.hangs)
      out += `<line x1='${cx + 20}' y1='${feetY + cell.lift}' x2='${cx + cellW - 20}' y2='${feetY + cell.lift}' stroke='#bbb'/>`;
    // A bow's string, which the engine draws: straight, drawn into the bow's own part so it
    // moves with it, unless the cell pulls it back.
    const strung = character.bowstring && !cell.extra ? withString(character) : character;
    // Drawn again over `extra`: the near arm, or the hand on an instrument's strings.
    const near = (part: string) => onNearArm(rig, part, cell.pose.pluck);
    // A fist round `extra`: the palm and what is under it, then over it the fingers and the rest.
    const grip = cell.grip;
    const over = grip ? drawnOver(strung, cell.pose, grip.arm) : undefined;
    const side = (after: boolean) => (part: string) =>
      part !== grip!.arm
        ? over!(part) === after
        : grip!.fingers
          ? after
            ? 'fingers'
            : 'palm'
          : grip!.front !== after;
    let body = cell.end
      ? endBody(character, cell.end.view, 'walk', cell.end.phase, DAYLIGHT)
      : cell.grip
        ? characterBody(strung, cell.pose, undefined, 1, side(false))
        : cell.nearOver
          ? characterBody(strung, cell.pose, undefined, 1, (part) => !near(part))
          : characterBody(strung, cell.pose);
    if (cell.flex) body = `<g transform='${bowFlex(character, cell.flex).tf}'>${body}</g>`;
    if (cell.tilt) {
      const [gx, gy] = character.grip ?? [rig.width / 2, rig.height / 2];
      body = `<g transform='rotate(${n(cell.tilt)} ${gx} ${gy})'>${body}</g>`;
    }
    if (cell.under) body = cell.under + body;
    if (cell.extra) body += cell.extra;
    if (cell.nearOver) body += characterBody(strung, cell.pose, undefined, 1, near);
    if (cell.grip) body += characterBody(strung, cell.pose, undefined, 1, side(true));
    if (cell.mark)
      body += `<circle cx='${cell.mark[0]}' cy='${cell.mark[1]}' r='6' fill='none' stroke='#0a7' stroke-width='2.5'/>`;
    const x = cx + cellW / 2 - (cell.shift ?? 0);
    const scale = (rig.height / character.height) * (cell.zoom ?? 1);
    // Each cell's ids its own: a knee's clip is placed for its pose (svg.ts `scopeIds`).
    out += scopeIds(
      (shadow ? shadowSvg(character, cell.pose, x, feetY, scale, 1) : '') +
        placeCharacter(character, body, x, feetY, scale, 'right'),
      `tk-c${i}-`
    );
    out += `<text x='${cx + cellW / 2}' y='${cy + cellH - 22}' text-anchor='middle' font-family='${LABEL_FONT}' font-size='${cell.label.length > 18 ? 12 : 16}' fill='#555'>${escapeXml(cell.label)}</text>`;
  });
  return out + '</svg>';
}

export type SheetKind = 'character' | 'scene';

/**
 * What `id` names, for a sheet. Characters (props among them) and scenes are stored apart,
 * so one id can name both: then `kind` must say which, rather than one silently winning.
 */
export function sheetTarget(
  project: Project,
  id: string,
  kind?: SheetKind
): { kind: 'character'; character: Character } | { kind: 'scene'; scene: Scene } {
  const character = kind === 'scene' ? undefined : project.characters[id];
  const scene = kind === 'character' ? undefined : project.scenes[id];
  if (character && scene)
    throw new Error(
      `'${id}' is both a character and a scene: add --kind character or --kind scene`
    );
  if (character) return { kind: 'character', character };
  if (scene) return { kind: 'scene', scene };
  throw new Error(`no ${kind ?? 'character or scene'} '${id}'`);
}

/**
 * The scene with its anchors, the stage shortcuts, and a ghost for scale: the project's
 * tallest character once there is one (a cast of 100px animals needs a different floor
 * band than a 300px adult), otherwise a 220px humanoid.
 */
export function sceneSheetSvg(project: Project, scene: Scene): string {
  const { width: W, height: H } = project.meta;
  // A bold label outlined in black, readable over any art.
  const tag = (x: number, y: number, size: number, fill: string, text: string) =>
    `<text x='${n(x)}' y='${n(y)}' font-family='${LABEL_FONT}' font-size='${size}' font-weight='bold' fill='${fill}' stroke='#000' stroke-width='4' paint-order='stroke'>${text}</text>`;
  const mark = (name: string, x: number, y: number, color: string) =>
    `<g><circle cx='${n(x)}' cy='${n(y)}' r='7' fill='${color}' stroke='#fff' stroke-width='2'/>` +
    `${tag(x + 11, y - 9, 20, color, escapeXml(name))}</g>`;
  let marks = '';
  for (const s of STAGE_SHORTCUTS) {
    const p = resolvePosition(project, scene, s);
    if (p.x >= 0 && p.x <= W) marks += mark(s, p.x, p.y, '#ffd166');
  }
  for (const [name, a] of Object.entries(scene.anchors)) {
    marks += mark(name, a.x, a.y, '#06d6a0');
    // A place used a certain way: an arrow the way its user faces, and its work point
    // crossed in pink, tied to the anchor, so a stone's cloth spot can be checked on the art.
    const u = a.use;
    if (u?.facing) {
      const s = u.facing === 'right' ? 1 : -1;
      marks += `<path d='M${n(a.x)} ${n(a.y + 16)} h${s * 26} m${-s * 8} -6 l${s * 8} 6 l${-s * 8} 6' fill='none' stroke='#06d6a0' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'/>`;
    }
    if (u?.at) {
      const [x, y] = u.at;
      marks +=
        `<line x1='${n(a.x)}' y1='${n(a.y)}' x2='${n(x)}' y2='${n(y)}' stroke='#ff4fa3' stroke-width='2' stroke-dasharray='5 4'/>` +
        `<path d='M${n(x - 8)} ${n(y - 8)} l16 16 m0 -16 l-16 16' stroke='#fff' stroke-width='6' stroke-linecap='round'/>` +
        `<path d='M${n(x - 8)} ${n(y - 8)} l16 16 m0 -16 l-16 16' stroke='#ff4fa3' stroke-width='3' stroke-linecap='round'/>`;
    }
  }
  // The world: where feet can stand (green), the water (blue, paler where it can be
  // waded), what can be climbed (orange) and the solids feet go round (red), hatched over
  // the art so what it covers shows.
  const ground = groundOf(scene);
  const area = (pts: Area, color: string, label: string) => {
    const d = 'M' + pts.map(([x, y]) => `${n(x)} ${n(y)}`).join(' L') + ' Z';
    const top = pts.reduce((b, p) => (p[1] < b[1] ? p : b), pts[0]);
    const lx = Math.max(8, Math.min(W - 80, top[0]));
    return (
      `<path d='${d}' fill='${color}' fill-opacity='0.18' stroke='${color}' stroke-width='2.5' stroke-dasharray='10 5'/>` +
      tag(lx, Math.max(18, top[1] - 6), 15, color, label)
    );
  };
  let world = '';
  for (const a of ground.walk) world += area(a, '#7CFC00', 'walk');
  for (const a of ground.deep) world += area(a, '#3fa9ff', 'water');
  for (const a of ground.shallow) world += area(a, '#9fdcff', 'water (wade)');
  for (const a of ground.climb) world += area(a, '#ff9f1c', 'climb');
  for (const [id, sol] of Object.entries(scene.solids ?? {})) {
    const passed = { svg: 'in front', foreground: 'behind', depth: 'either side' }[sol.layer];
    world += area(sol.area, '#ff5a4f', `solid ${escapeXml(id)} (passed ${passed})`);
    // Drawn by depth: the line it stands at, feet behind it are drawn behind it.
    if (sol.layer === 'depth') {
      const xs = sol.area.map((p) => p[0]);
      const y = n(middleY(sol.area));
      world += `<line x1='${n(Math.min(...xs))}' y1='${y}' x2='${n(Math.max(...xs))}' y2='${y}' stroke='#ff5a4f' stroke-width='3'/>`;
    }
  }
  marks = world + marks;
  // Each swaying group's pivot, a pink ring, labelled with its id (on far or near, in that
  // layer's own coordinates, which line up with the frame when the camera is at rest).
  // The arc its far end sweeps at its furthest turn in the scene's wind, and how far that is
  // (red past what reads as a sway, validate.ts SWAY_FAR).
  for (const [id, { at, amount }] of Object.entries(scene.sway ?? {})) {
    const tip = swayTip(scene, id);
    let arc = '';
    let far = 0;
    if (tip) {
      const [fx, fy] = tip.tip;
      const reach = tip.reach;
      const most = (swayMost(reach, amount ?? 1, scene.weather?.wind ?? 0) * Math.PI) / 180;
      far = reach * most;
      const turn = (a: number) => {
        const [dx, dy] = [fx - at[0], fy - at[1]];
        return `${n(at[0] + dx * Math.cos(a) - dy * Math.sin(a))} ${n(at[1] + dx * Math.sin(a) + dy * Math.cos(a))}`;
      };
      const colour = far > SWAY_FAR ? '#ff3b30' : '#ff70c8';
      arc =
        `<path d='M${n(at[0])} ${n(at[1])} L${n(fx)} ${n(fy)}' stroke='#ff70c8' stroke-width='1.5' stroke-dasharray='6 6' opacity='0.7'/>` +
        `<path d='M${turn(-most)} A${n(reach)} ${n(reach)} 0 0 1 ${turn(most)}' fill='none' stroke='${colour}' stroke-width='4'/>`;
    }
    marks +=
      `<g>${arc}<circle cx='${n(at[0])}' cy='${n(at[1])}' r='8' fill='none' stroke='#ff70c8' stroke-width='3'/>` +
      `${tag(at[0] + 11, at[1] + 18, 16, far > SWAY_FAR ? '#ff3b30' : '#ff70c8', `~${escapeXml(id)}${tip ? ` ±${Math.round(far)} px` : ''}`)}</g>`;
  }
  for (const sh of scene.shelters)
    marks +=
      `<path d='M${n(sh.x)} ${n(sh.y)} L${n(sh.x + sh.width)} ${n(sh.y)}' stroke='#4ea8ff' stroke-width='5' stroke-dasharray='14 6'/>` +
      tag(sh.x, sh.y - 8, 18, '#4ea8ff', 'shelter');
  const centre = resolvePosition(project, scene, 'center');
  const tallest = Object.values(project.characters).sort((a, b) => b.height - a.height)[0];
  const ghostH = tallest?.height ?? 220;
  const ghostW = tallest ? (ghostH * rigOf(tallest).width) / rigOf(tallest).height : 110;
  const ghostLabel = tallest ? `${tallest.id} (${ghostH}px, tallest)` : '220px character';
  const ghostBox = `<rect x='${n(centre.x - ghostW / 2)}' y='${n(centre.y - ghostH)}' width='${n(ghostW)}' height='${n(ghostH)}' rx='${n(Math.min(40, ghostW / 2))}'`;
  // Each light marked where it is, and the shadow it throws of the ghost.
  const lights = castLights(scene, fireLights(scene.effects, 1, W, H));
  let shadows = '';
  for (const l of lights) {
    const th = throwOf(l, centre.x, centre.y, ghostH, W, H, scene.weather ?? {});
    if (th)
      shadows += `<g opacity='${n(th.opacity)}' filter='url(#tk-cast)'>${ghostBox} transform='${floorMap(th, centre.y)}' fill='#000'/></g>`;
    marks +=
      `<g><circle cx='${n(l.x)}' cy='${n(l.y)}' r='13' fill='none' stroke='#ffe14d' stroke-width='4'/>` +
      `${tag(l.x + 18, l.y + 7, 18, '#ffe14d', l.kind === 'sky' ? 'light (sky)' : 'light (lamp)')}</g>`;
  }
  // The scene's perspective: the ghost's height at a few depths, from its farthest anchor
  // to the ground line, so the author sees how big someone is drawn further back.
  let depthBars = '';
  if (scene.perspective) {
    const ys = Object.values(scene.anchors).map(depthOf);
    const top = Math.min(...ys, scene.perspective[0][0], scene.perspective[1][0]);
    const bottom = Math.max(...ys, centre.y);
    const rows = 5;
    for (let i = 0; i < rows; i++) {
      const y = top + ((bottom - top) * i) / (rows - 1);
      const s = perspectiveAt(scene, y)!;
      const h = ghostH * s;
      const x = W * (0.06 + (0.88 * i) / (rows - 1));
      depthBars +=
        `<g><line x1='${n(x - 30)}' y1='${n(y)}' x2='${n(x + 30)}' y2='${n(y)}' stroke='#7fe7ff' stroke-width='3'/>` +
        `<rect x='${n(x - 7)}' y='${n(y - h)}' width='14' height='${n(h)}' rx='7' fill='#7fe7ff' fill-opacity='0.55' stroke='#003a4a' stroke-width='2'/>` +
        `${tag(x + 12, y - h + 14, 16, '#7fe7ff', `×${s.toFixed(2)}`)}</g>`;
    }
  }
  const ghost = `<defs>${CAST_DEFS}</defs>${shadows}<g opacity='0.35'>${ghostBox} fill='#333'/><text x='${n(centre.x)}' y='${n(centre.y - ghostH - 8)}' text-anchor='middle' font-family='${LABEL_FONT}' font-size='16' fill='#333'>${escapeXml(ghostLabel)}</text></g>`;
  // Effects stand still at one moment here, where they are placed against the anchors (drawn
  // lines whole); the strip underneath shows them moving with the weather.
  const fx = (plane: EffectLayer) =>
    effectsSvg(scene.effects, plane, 1, scene.weather?.wind ?? 0, W, H, { finished: true });
  const strips = [
    scene.far || scene.near ? layerStrip(project, scene) : undefined,
    scene.weather || scene.effects.length || scene.sway ? motionStrip(project, scene) : undefined,
  ].filter((x) => x !== undefined);
  // Culled as a film frame is: resvg aborts on a see-through shape far off the canvas (cull.ts).
  const art = cullOffFrame(
    (scene.far ? `<g>${scene.far}</g>` : '') +
      fx('far') +
      `<g>${scene.svg}</g>${fx('stage')}${ghost}${fx('over')}` +
      (scene.foreground ? `<g>${scene.foreground}</g>` : '') +
      fx('front') +
      (scene.near ? `<g>${scene.near}</g>` : '') +
      fx('near'),
    IDENTITY,
    W,
    H
  );
  let y = H;
  let below = '';
  for (const st of strips) {
    below += `<g transform='translate(0 ${n(y)})'>${st.svg}</g>`;
    y += st.height;
  }
  return (
    `<svg xmlns='http://www.w3.org/2000/svg' width='${W}' height='${n(y)}' viewBox='0 0 ${W} ${n(y)}'>` +
    `<rect width='${W}' height='${n(y)}' fill='#000'/>` +
    art +
    marks +
    depthBars +
    `<text x='12' y='28' font-family='${LABEL_FONT}' font-size='20' fill='#fff' stroke='#000' stroke-width='4' paint-order='stroke'>${escapeXml(scene.name)} (${scene.id}) · green = anchors · yellow = stage shortcuts${scene.shelters.length ? ' · blue = shelters' : ''}${lights.length ? ' · yellow rings = lights' : ''}${scene.sway ? ' · pink = sway pivots' : ''}${scene.perspective ? ' · cyan bars = perspective' : ''}</text>` +
    below +
    `</svg>`
  );
}

/**
 * A whole frame on a sheet: drawn on its own at the cell's size and placed as a picture.
 * Nested as SVG it would be clipped to its cell, and resvg gives that clip a canvas as wide
 * as all the frame draws (a floor line running far off it). The canvases inside are then
 * bounded from that far corner, not the frame's as cull.ts assumes, and resvg aborts the
 * whole process on one past them. Alone, the frame draws exactly as the film draws it.
 */
export function framePicture(svg: string, x: number, y: number, w: number, h: number): string {
  const px = Math.round(w);
  const key = createHash('sha1').update(svg).digest('hex').slice(0, 20);
  const href = `${PICTURE_HOST}frame/${key}@${px}.png`;
  const img = rasterizePixels(svg, px);
  keepPixels(
    href,
    new Uint8ClampedArray(img.pixels.buffer, img.pixels.byteOffset, img.pixels.byteLength),
    img.width,
    img.height
  );
  return `<image x='${n(x)}' y='${n(y)}' width='${n(w)}' height='${n(h)}' preserveAspectRatio='none' href='${href}'/>`;
}

/** A row of small labelled pictures, each a whole frame, starting at y = 0. */
function strip(W: number, H: number, cells: [string, string][]): { svg: string; height: number } {
  const gap = 10;
  const cw = (W - gap * (cells.length + 1)) / cells.length;
  const ch = (cw * H) / W;
  let svg = `<rect width='${W}' height='${n(ch + 2 * gap + 24)}' fill='#222'/>`;
  cells.forEach(([label, inner], i) => {
    const x = gap + i * (cw + gap);
    svg += framePicture(
      `<svg xmlns='http://www.w3.org/2000/svg' width='${W}' height='${H}' viewBox='0 0 ${W} ${H}'>${inner}</svg>`,
      x,
      gap,
      cw,
      ch
    );
    svg += `<text x='${n(x + 4)}' y='${n(gap + ch + 18)}' font-family='${LABEL_FONT}' font-size='15' fill='#ddd'>${escapeXml(label)}</text>`;
  });
  return { svg, height: ch + 2 * gap + 24 };
}

/**
 * Under a scene with weather or effects: the empty scene as the film draws it at a few
 * moments, so falling rain, drifting clouds, flames and waves show that they move and
 * where they reach.
 */
function motionStrip(project: Project, scene: Scene): { svg: string; height: number } {
  const { width: W, height: H } = project.meta;
  const withScene = { ...project, scenes: { ...project.scenes, [scene.id]: scene } };
  const shot = ShotSchema.parse({ id: `sheet-${scene.id}`, scene: scene.id, duration: 4 });
  // Swaying scenery moves slowly: moments further apart, across about one sway (with a
  // quick pair first when rain or flames are moving too).
  const quick = !!scene.weather || scene.effects.length > 0;
  const times = !scene.sway ? [0, 0.4, 0.8, 1.6] : quick ? [0, 0.4, 1.6, 3.2] : [0, 1.2, 2.4, 3.6];
  // Catch a strike just as it lights up, when there is lightning to see.
  const every = scene.weather?.lightning?.every;
  if (every) times[3] = Math.round((strikeAt(shot.id, every, 0) + 0.02) * 100) / 100;
  const cells: [string, string][] = times.map((t, i) => [
    `moving · t=${t}s`,
    innerSvg(composeFrame(withScene, shot, t)),
  ]);
  return strip(W, H, cells);
}

/**
 * Under a layered scene: each layer on its own (the far layer must fill the frame, the
 * near one should keep to the edges), and the camera zoomed into either side so the
 * parallax shows as the far layer sitting differently behind the stage.
 */
function layerStrip(project: Project, scene: Scene): { svg: string; height: number } {
  const { width: W, height: H } = project.meta;
  const zoom = 1.6;
  const view = (
    cam: { zoom: number; x: number; y: number },
    parts: ('far' | 'stage' | 'near')[]
  ) => {
    const at = (p: number) => layerTransform(cam, W, H, p);
    let out = `<rect width='${W}' height='${H}' fill='#000'/>`;
    if (parts.includes('far') && scene.far)
      out += `<g transform='${at(scene.parallax?.far ?? PARALLAX.far)}'>${scene.far}</g>`;
    if (parts.includes('stage'))
      out += `<g transform='${at(1)}'>${scene.svg}${scene.foreground ?? ''}</g>`;
    if (parts.includes('near') && scene.near)
      out += `<g transform='${at(scene.parallax?.near ?? PARALLAX.near)}'>${scene.near}</g>`;
    return cullOffFrame(out, IDENTITY, W, H);
  };
  const still = { zoom: 1, x: W / 2, y: H / 2 };
  const y = H - H / (2 * zoom);
  const cells: [string, string][] = [
    ...(scene.far ? [['far layer alone', view(still, ['far'])] as [string, string]] : []),
    ...(scene.near ? [['near layer alone', view(still, ['near'])] as [string, string]] : []),
    [`camera ${zoom}× left`, view({ zoom, x: W / (2 * zoom), y }, ['far', 'stage', 'near'])],
    [`camera ${zoom}× right`, view({ zoom, x: W - W / (2 * zoom), y }, ['far', 'stage', 'near'])],
  ];
  return strip(W, H, cells);
}

/**
 * Tile labelled frames. Two columns of 630px: wide enough to tell a thought bubble from a
 * speech bubble and read its text, and the sheet stays under the size at which image
 * models downscale it. Each frame is its own picture (`framePicture`).
 */
function tileFrames(
  project: Project,
  frames: { label: string; svg: string }[],
  cols = 2,
  cellW = 630,
  footer?: (width: number) => { svg: string; height: number }
): string {
  const { width: W, height: H } = project.meta;
  const cellH = Math.round((cellW * H) / W);
  const gap = 10;
  const rows = Math.ceil(frames.length / cols);
  const SW = cols * (cellW + gap) + gap;
  const foot = footer?.(SW - 2 * gap);
  const top = rows * (cellH + gap + 22) + gap;
  const SH = top + (foot ? foot.height + gap : 0);
  let out = `<svg xmlns='http://www.w3.org/2000/svg' width='${SW}' height='${SH}' viewBox='0 0 ${SW} ${SH}'><rect width='${SW}' height='${SH}' fill='#222'/>`;
  frames.forEach((f, i) => {
    const x = gap + (i % cols) * (cellW + gap);
    const y = gap + Math.floor(i / cols) * (cellH + gap + 22);
    out += framePicture(f.svg, x, y, cellW, cellH);
    out += `<text x='${x + 4}' y='${y + cellH + 17}' font-family='${LABEL_FONT}' font-size='14' fill='#ddd'>${escapeXml(f.label)}</text>`;
  });
  if (foot) out += `<g transform='translate(${gap} ${top})'>${foot.svg}</g>`;
  return out + '</svg>';
}

const LANE_COLORS: Record<Bus, string> = {
  music: '#8338ec',
  ambience: '#2a9d8f',
  sfx: '#e9c46a',
  voice: '#3a86ff',
};

/**
 * What these shots sound like, against their clock: a row for each speaker, then the
 * effects, the ambience and the music. `marks` are dashed lines (the sampled frames, or the
 * cuts); `detail` writes each line's length and each sound's name, which a whole film has
 * no room for. Undefined when nothing sounds.
 */
function audioLane(
  project: Project,
  shots: Shot[],
  marks: { t: number; label?: string }[],
  from: number,
  to: number,
  detail: boolean
): ((width: number) => { svg: string; height: number }) | undefined {
  const cues = cueSheet(project, shots);
  if (!cues.length) return undefined;
  const ends = new Map<string, number>();
  shotStarts(shots).forEach((at, i) => ends.set(shots[i].id, at + shots[i].duration));
  const rows: { name: string; bus: Bus; cues: Cue[] }[] = [];
  // A row for each speaker, so who talks over whom shows.
  for (const name of [...new Set(cues.filter((c) => c.bus === 'voice').map((c) => c.label))])
    rows.push({
      name,
      bus: 'voice',
      cues: cues.filter((c) => c.bus === 'voice' && c.label === name),
    });
  for (const bus of ['sfx', 'ambience', 'music'] as Bus[]) {
    const mine = cues.filter((c) => c.bus === bus);
    if (mine.length) rows.push({ name: bus === 'sfx' ? 'sounds' : bus, bus, cues: mine });
  }
  return (width) => {
    const label = 90;
    const rowH = 24;
    const height = rows.length * rowH + 22;
    const span = Math.max(1e-6, to - from);
    const x = (t: number) => label + ((t - from) / span) * (width - label);
    let svg = `<rect width='${width}' height='${height}' rx='6' fill='#2c2c2c'/>`;
    for (const m of marks) {
      svg += `<path d='M${x(m.t)} 0 v${height}' stroke='#555' stroke-dasharray='3 3'/>`;
      if (m.label)
        svg += `<text x='${x(m.t) + 3}' y='14' font-family='${LABEL_FONT}' font-size='11' fill='#bbb'>${escapeXml(m.label)}</text>`;
    }
    if (detail)
      for (let s = Math.ceil(from); s <= to; s++)
        svg += `<text x='${x(s)}' y='14' font-family='${LABEL_FONT}' font-size='11' fill='#999' text-anchor='middle'>${s}s</text>`;
    rows.forEach((row, i) => {
      const y = 20 + i * rowH;
      const color = LANE_COLORS[row.bus];
      svg += `<text x='6' y='${y + 16}' font-family='${LABEL_FONT}' font-size='13' fill='#ccc'>${escapeXml(row.name)}</text>`;
      // Where the last label in this row ends: one that would run over it is left out (a walk's steps).
      let labelEnd = -Infinity;
      for (const c of row.cues) {
        if (c.at > to) continue;
        const a = Math.max(from, c.at);
        const length = c.until !== undefined ? c.until - c.at : (c.length ?? 0);
        const b = Math.min(to, c.at + length);
        // A line still speaking when its shot cuts is cut off with it: outlined in red.
        const over = c.bus === 'voice' && c.at + length > ends.get(c.shot)! + 0.01;
        const outline = over ? ` stroke='#ff4d4d' stroke-width='3'` : '';
        if (b - a > 0.05)
          svg += `<rect x='${x(a)}' y='${y + 3}' width='${x(b) - x(a)}' height='${rowH - 6}' rx='4' fill='${color}' opacity='0.55'${outline}/>`;
        else svg += `<path d='M${x(a)} ${y + 3} v${rowH - 6}' stroke='${color}' stroke-width='3'/>`;
        const text =
          c.bus === 'voice' ? `${length.toFixed(1)}s${over ? ' · cut off' : ''}` : c.label;
        if ((detail || c.bus === 'music' || c.bus === 'ambience') && x(a) >= labelEnd) {
          labelEnd = x(a) + 10 + text.length * 7;
          svg += `<text x='${x(a) + 5}' y='${y + 16}' font-family='${LABEL_FONT}' font-size='12' fill='#fff'>${escapeXml(text)}</text>`;
        }
      }
    });
    return { svg, height };
  };
}

/**
 * The whole film's sound on one clock, a row per speaker and per kind of sound, with the
 * cuts marked and numbered: returned by set_audio, where the music and narrator change.
 */
export function audioMapSvg(project: Project, shots: Shot[] = project.shots): string {
  const starts = shotStarts(shots);
  const total = shots.reduce((s, x) => s + x.duration, 0);
  const width = 1200;
  const marks = starts.map((t, i) => ({ t, label: String(i + 1) }));
  const lane = audioLane(project, shots, marks, 0, total, false)?.(width - 20);
  const body = lane
    ? `<g transform='translate(10 34)'>${lane.svg}</g>`
    : `<text x='20' y='60' font-family='${LABEL_FONT}' font-size='14' fill='#ccc'>Nothing sounds yet: no music, ambience, sounds or voiced lines.</text>`;
  const height = 44 + (lane?.height ?? 40);
  return (
    `<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}' viewBox='0 0 ${width} ${height}'>` +
    `<rect width='${width}' height='${height}' fill='#222'/>` +
    `<text x='12' y='22' font-family='${LABEL_FONT}' font-size='15' fill='#eee'>${escapeXml(project.meta.title)} · ${total.toFixed(0)}s · ${shots.length} shots (numbered at each cut)</text>` +
    body +
    '</svg>'
  );
}

/** Evenly spaced frames from a shot (or from `from` to `to` in it), tiled with time stamps. */
export function contactSheetSvg(
  project: Project,
  shot: Shot,
  count = 6,
  cols = 2,
  from = 0,
  to = shot.duration
): string {
  const times = Array.from({ length: count }, (_, i) => from + ((i + 0.5) / count) * (to - from));
  const frames = times.map((t) => ({
    label: `${shot.id} · t=${t.toFixed(2)}s`,
    svg: frameSvg(project, shot, t),
  }));
  const marks = times.map((t) => ({ t }));
  return tileFrames(project, frames, cols, 630, audioLane(project, [shot], marks, from, to, true));
}

/** One frame from the middle of each shot: the whole film at a glance, returned by `render`. */
export function filmSheetSvg(project: Project, shots: Shot[]): string {
  const frames = shots.map((shot, i) => ({
    label: `${i + 1}. ${shot.id} · ${shot.duration}s`,
    svg: frameSvg(project, shot, shot.duration / 2),
  }));
  return tileFrames(project, frames, shots.length > 4 ? 3 : 2, shots.length > 4 ? 420 : 630);
}

const PART_COLORS = ['#e76f51', '#2a9d8f', '#e9c46a', '#8338ec', '#3a86ff', '#ff006e', '#06d6a0'];

/**
 * Joint stress test per rig: the limbs swung well past a walk, so any joint that is not
 * sunk deep enough opens up on the sheet. Multiplied by +1 and -1 for the two panels.
 */
const SWING: Partial<Record<Character['rig'], Record<string, number>>> = {
  humanoid: { armR: -100, armL: 60, legL: 32, legR: -32, head: 10 },
  quadruped: {
    legFR: 32,
    legBL: 32,
    legFL: -32,
    legBR: -32,
    head: 12,
    tail: -30,
    earL: -18,
    earR: -18,
  },
};

/**
 * What the construction linter sees, so the agent can match each numbered warning to a
 * place: part boxes and pivots over the drawing, the silhouette (does it read as one thing
 * in solid black?), and for the rigs with limbs two swing poses that open any gap at a joint.
 */
export function constructionSheetSvg(character: Character): string {
  const rig = rigOf(character);
  const { problems, marks } = lintCharacter(character);
  const scale = rig.name === 'humanoid' ? 1 : rig.name === 'quadruped' ? 1.2 : 2;
  const pw = rig.width * scale + 60;
  const ph = rig.height * scale + 60;
  const restFace = sheetFace(character);
  const rest = basePose(rig, 'move', 0, 0);
  rest.face = restFace;
  const drawn = (pose: Pose) => characterBody(character, pose, null);
  const swing = (sign: number): Pose => {
    const p = basePose(rig, 'move', 0, 0);
    p.face = restFace;
    p.rot = Object.fromEntries(
      Object.entries(SWING[rig.name] ?? {}).map(([part, deg]) => [part, deg * sign])
    );
    return p;
  };
  // Each panel's ids its own: the swings bend the knees two ways (svg.ts `scopeIds`).
  const panel = (i: number, label: string, inner: string) => {
    const x = 10 + i * (pw + 10);
    return (
      `<g transform='translate(${x} 40)'><rect width='${pw}' height='${ph + 30}' rx='10' fill='#fff' stroke='#cfd6dd'/>` +
      `<g transform='translate(30 30) scale(${scale})'>` +
      `<rect width='${rig.width}' height='${rig.height}' fill='none' stroke='#9aa5b1' stroke-dasharray='4 4' stroke-width='${1 / scale}'/>` +
      `<line x1='-20' y1='${rig.height}' x2='${rig.width + 20}' y2='${rig.height}' stroke='#e63946' stroke-width='${1.5 / scale}'/>` +
      `${scopeIds(inner, `tk-p${i}-`)}</g>` +
      `<text x='${pw / 2}' y='${ph + 20}' text-anchor='middle' font-family='${LABEL_FONT}' font-size='15' fill='#555'>${escapeXml(label)}</text></g>`
    );
  };

  let parts = `<g opacity='0.45'>${drawn(rest)}</g>`;
  let pivots = '';
  const names = Object.keys(character.parts);
  // Spring parts are labelled with a ~: they swing behind the motion on their own.
  const springs = springParts(character);
  names.forEach((name, i) => {
    const color = PART_COLORS[i % PART_COLORS.length];
    const box = partBox(character, name);
    const label = springs.includes(name) ? `${name} ~` : name;
    if (box)
      parts += `<rect x='${box.x}' y='${box.y}' width='${box.w}' height='${box.h}' fill='none' stroke='${color}' stroke-width='${1.5 / scale}'/><text x='${box.x + 2}' y='${box.y - 3}' font-family='${LABEL_FONT}' font-size='${11 / scale}' fill='${color}'>${escapeXml(label)}</text>`;
    const rp = rig.parts[name];
    if (rp && !['eyes', 'mouth'].includes(name))
      pivots += `<circle cx='${rp.pivot[0]}' cy='${rp.pivot[1]}' r='${4 / scale}' fill='#fff' stroke='#111' stroke-width='${1.5 / scale}'/><circle cx='${rp.pivot[0]}' cy='${rp.pivot[1]}' r='${1.2 / scale}' fill='#111'/>`;
  });
  // Where a carried prop is held, and where this character is held when it is the prop.
  const marker = (x: number, y: number, label: string) =>
    `<path d='M${x - 6 / scale} ${y} L${x + 6 / scale} ${y} M${x} ${y - 6 / scale} L${x} ${y + 6 / scale}' stroke='#0a7' stroke-width='${2 / scale}'/><text x='${x + 7 / scale}' y='${y + 4 / scale}' font-family='${LABEL_FONT}' font-size='${11 / scale}' fill='#0a7'>${label}</text>`;
  if (character.parts[rig.hold.part] && character.parts.eyes)
    parts += marker(...rig.hold.point, 'hold');
  if (rig.name === 'humanoid' && character.parts.torso)
    parts += marker(...backOf(character), 'back');
  if (character.grip) parts += marker(...character.grip, 'grip');
  for (const [look, at] of Object.entries(character.grips ?? {}))
    parts += marker(...at, `grip: ${escapeXml(look)}`);
  if (character.tip) parts += marker(...character.tip, 'tip');
  if (character.mark) parts += marker(...character.mark, 'mark');
  if (character.saddle) parts += marker(...character.saddle, 'saddle');
  if (character.strings) parts += marker(...character.strings, 'strings');
  // A bow's string, from tip to tip, and where the arrow sits on it.
  if (character.bowstring) {
    const [[ax, ay], [bx, by]] = character.bowstring;
    parts += `<path d='M${ax} ${ay} L${bx} ${by}' stroke='#0a7' stroke-width='${1.5 / scale}' stroke-dasharray='${5 / scale} ${3 / scale}'/>`;
    parts += marker(ax, ay, 'string') + marker(bx, by, 'string');
    const [, gy] = character.grip ?? [rig.width / 2, rig.height / 2];
    const u = by !== ay ? (gy - ay) / (by - ay) : 0.5;
    parts += marker(...(character.nock ?? [ax + (bx - ax) * u, ay + (by - ay) * u]), 'nock');
  }
  // What it keeps the rain off: a blue span with drops stopping on it.
  const shelters = character.shelter
    ? Array.isArray(character.shelter)
      ? character.shelter
      : [character.shelter]
    : [];
  for (const sh of shelters) {
    const w = 2.5 / scale;
    parts +=
      `<path d='M${sh.x} ${sh.y} L${sh.x + sh.width} ${sh.y}' stroke='#1d6fd8' stroke-width='${w}' stroke-dasharray='${6 / scale} ${3 / scale}'/>` +
      `<text x='${sh.x}' y='${sh.y - 4 / scale}' font-family='${LABEL_FONT}' font-size='${11 / scale}' fill='#1d6fd8'>shelter${sh.when ? ` (${escapeXml(sh.when)})` : ''}</text>`;
  }
  for (const m of marks)
    parts += `<rect x='${m.x - 2}' y='${m.y - 2}' width='${m.w + 4}' height='${m.h + 4}' fill='#e63946' fill-opacity='0.12' stroke='#e63946' stroke-width='${2.5 / scale}'/><circle cx='${m.x + m.w}' cy='${m.y}' r='${9 / scale}' fill='#e63946'/><text x='${m.x + m.w}' y='${m.y + 4 / scale}' text-anchor='middle' font-family='${LABEL_FONT}' font-size='${11 / scale}' font-weight='bold' fill='#fff'>${m.n}</text>`;
  parts += pivots;

  const silhouette = `<defs><filter id='tk-sil'><feFlood flood-color='#1d1b22'/><feComposite in2='SourceAlpha' operator='in'/></filter></defs><g filter='url(#tk-sil)'>${drawn(rest)}</g>`;
  const panels = [
    panel(0, 'parts, pivots, warnings', parts),
    panel(1, 'silhouette', silhouette),
    ...(SWING[rig.name]
      ? [
          panel(2, 'swing: joints stay closed?', drawn(swing(1))),
          panel(3, 'swing, other way', drawn(swing(-1))),
        ]
      : []),
  ];
  const lines = problems.length
    ? problems.map((p) => `${p.level === 'error' ? 'ERROR ' : ''}${p.message}`)
    : ['construction OK: inside the box, standing on the line, joints closed, nothing detached'];
  const W = Math.max(panels.length * (pw + 10) + 10, 900);
  const textTop = 40 + ph + 30 + 28;
  const H = textTop + lines.length * 20 + 10;
  let out = `<svg xmlns='http://www.w3.org/2000/svg' width='${W}' height='${H}' viewBox='0 0 ${W} ${H}'><rect width='${W}' height='${H}' fill='#e9eef3'/>`;
  out += `<text x='12' y='26' font-family='${LABEL_FONT}' font-size='18' fill='#333'>${escapeXml(character.name)} (${character.id}) · construction · rig ${rig.name} ${rig.width}×${rig.height}${springs.length ? ` · springs ~ ${springs.join(', ')}` : ''}</text>`;
  out += panels.join('');
  lines.forEach((l, i) => {
    const text = l.length > 150 ? `${l.slice(0, 147)}…` : l;
    out += `<text x='12' y='${textTop + i * 20}' font-family='${LABEL_FONT}' font-size='13' fill='${l.startsWith('ERROR') ? '#c1121f' : '#333'}'>${escapeXml(text)}</text>`;
  });
  return out + '</svg>';
}

/**
 * A world finding as a picture: the frame where it starts (or a tenth of a second in, so a
 * fade from black has begun), the spot ringed in red and labelled with the finding's code.
 */
export function findingFrameSvg(project: Project, f: Finding): string {
  const shot = project.shots.find((x) => x.id === f.shot);
  if (!shot) throw new Error(`no shot '${f.shot}'`);
  const { width: W, height: H } = project.meta;
  const t = Math.min(Math.max(f.t[0], Math.min(0.1, f.t[1])), shot.duration - 1e-3);
  const svg = frameSvg(project, shot, t);
  let mark = '';
  if (f.at) {
    const c = resolveCamera(project, project.scenes[shot.scene], shot, t);
    const x = W / 2 + c.zoom * (f.at.x - c.x);
    const y = H / 2 + c.zoom * (f.at.y - c.y);
    const r = 34 * Math.max(1, Math.min(W, H) / 720);
    const lx = Math.max(10, Math.min(W - 260, x + r + 6));
    mark =
      `<circle cx='${n(x)}' cy='${n(y)}' r='${n(r)}' fill='none' stroke='#000' stroke-width='9' opacity='0.6'/>` +
      `<circle cx='${n(x)}' cy='${n(y)}' r='${n(r)}' fill='none' stroke='#ff2d2d' stroke-width='5'/>` +
      `<text x='${n(lx)}' y='${n(Math.max(28, y - r))}' font-family='${LABEL_FONT}' font-size='22' font-weight='bold' fill='#ff2d2d' stroke='#000' stroke-width='5' paint-order='stroke'>${escapeXml(f.code)} ${f.actors.join(', ')}</text>`;
  }
  const stamp = `<text x='12' y='${H - 12}' font-family='${LABEL_FONT}' font-size='18' fill='#fff' stroke='#000' stroke-width='4' paint-order='stroke'>${escapeXml(f.shot)} · t=${t.toFixed(1)}s</text>`;
  const end = svg.lastIndexOf('</svg>');
  return svg.slice(0, end) + mark + stamp + svg.slice(end);
}
