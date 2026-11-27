import { describe, expect, it } from 'vitest';
import { characterBody } from '../src/engine/actor.js';
import { composeFrame } from '../src/engine/compose.js';
import { emptyPose } from '../src/engine/motion.js';
import { splitFingers, spanAt, verticalExtent } from '../src/engine/svg.js';
import { CharacterSchema, ShotSchema, type Character, type Project } from '../src/engine/types.js';
import { LIBRARY } from '../src/library/index.js';
import { lintCharacter } from '../src/project/construction.js';
import { validateCharacter } from '../src/project/validate.js';
import { characterSheetSvg } from '../src/render/sheets.js';

describe('measuring a drawing through its groups', () => {
  // A see-through shade: the whole limb inside one opacity group.
  const faded = (inner: string) => `<g opacity='0.55'>${inner}</g>`;

  it('finds the span of shapes inside an opacity group', () => {
    const arm = `<rect x='85' y='170' width='30' height='120' fill='#000'/>`;
    expect(spanAt(faded(arm), 226, 100)).toEqual([85, 115]);
    expect(spanAt(faded(faded(arm)), 226, 100)).toEqual([85, 115]);
  });

  it('gives a group the paint its shapes inherit from it', () => {
    const line = `<g stroke='#000' stroke-width='10' fill='none'><path d='M100 170 L100 290'/></g>`;
    expect(spanAt(line, 226, 100)).toEqual([95, 105]);
  });

  it('reaches as low as the lowest shape in a group', () => {
    const legs = faded(
      `<rect x='80' y='272' width='16' height='100' fill='#000'/><circle cx='100' cy='390' r='10' fill='#000'/>`
    );
    expect(verticalExtent(legs)).toEqual([272, 400]);
  });

  it('measures a clipped group by what is in it, leaving its definitions out', () => {
    const fist =
      `<g><defs><clipPath id='k-fist'><rect x='120' y='270' width='30' height='30'/></clipPath></defs>` +
      `<g clip-path='url(#k-fist)'><rect x='85' y='170' width='30' height='120' fill='#000'/></g></g>`;
    expect(verticalExtent(fist)).toEqual([170, 290]);
    expect(spanAt(fist, 226, 100)).toEqual([85, 115]);
  });

  it('still cannot measure a group it cannot read cheaply', () => {
    const rect = `<rect x='0' y='0' width='10' height='10' fill='#000'/>`;
    expect(verticalExtent(`<g transform='translate(0 50)'>${rect}</g>`)).toBe(undefined);
    expect(verticalExtent(faded(`${rect}<path d='m0 0 l10 10'/>`))).toBe(undefined);
    expect(spanAt(`<g transform='translate(0 50)'>${rect}</g>`, 55, 5)).toBe(undefined);
  });
});

// Fingers drawn round the hand at the rig's hold points, in colours found nowhere else.
const NEAR_FINGERS = `<g class='fingers'><rect x='122' y='278' width='14' height='12' fill='#a1b2c3'/></g>`;
const FAR_FINGERS = `<g class='fingers'><rect x='64' y='278' width='14' height='12' fill='#c3b2a1'/></g>`;
const POLE = CharacterSchema.parse({
  id: 'pole',
  name: 'Pole',
  rig: 'simple',
  height: 120,
  parts: { body: `<rect x='94' y='0' width='12' height='200' fill='#5a3b22'/>` },
});

/** The kid, its arms drawn with fingers that close round what they hold (or not). */
function kid(fingers: boolean): Character {
  const k = LIBRARY.characters.kid;
  const drawn = (part: string) => {
    const p = k.parts[part];
    return typeof p === 'string' ? p : p.default;
  };
  if (!fingers) return k;
  return {
    ...k,
    parts: {
      ...k.parts,
      armR: drawn('armR') + NEAR_FINGERS,
      armL: drawn('armL') + FAR_FINGERS,
    },
  };
}

function holding(fingers: boolean, hand?: 'near' | 'far'): Project {
  const shot = ShotSchema.parse({
    id: 's',
    scene: 'park',
    duration: 2,
    cast: { kid: { at: { x: 400, y: 640 } }, pole: { at: { x: 400, y: 640 } } },
    actions: [{ t: 0, actor: 'pole', attach: 'kid', ...(hand ? { hand } : {}) }],
  });
  return {
    meta: { title: 't', width: 1280, height: 720, fps: 24, font: 'sans-serif' },
    characters: { kid: kid(fingers), pole: POLE },
    scenes: { park: LIBRARY.scenes.park },
    shots: [shot],
  };
}

describe('fingers closed round a held prop', () => {
  // The actors as drawn, after their shadows (cast ones are drawn from the same parts).
  const frame = (p: Project) => {
    const svg = composeFrame(p, p.shots[0], 1);
    return svg.slice(svg.indexOf("class='actor actor-"));
  };
  const all = (svg: string, s: string) =>
    [...svg.matchAll(new RegExp(s, 'g'))].map((m) => m.index!);

  it('takes the fingers out of a hand drawing', () => {
    const arm = `<path d='M124 170 L129 284' stroke='#000'/>${NEAR_FINGERS}`;
    expect(splitFingers(arm)).toEqual({
      palm: `<path d='M124 170 L129 284' stroke='#000'/>`,
      fingers: NEAR_FINGERS,
    });
    expect(splitFingers(`<path d='M0 0 L1 1'/>`)).toBe(undefined);
  });

  it('draws the prop over the palm and the fingers over the prop', () => {
    const svg = frame(holding(true));
    const prop = svg.indexOf("class='actor actor-pole'");
    const arm = all(svg, "class='part-armR'");
    expect(arm).toHaveLength(2);
    expect(arm[0]).toBeLessThan(prop);
    expect(svg.indexOf('#a1b2c3')).toBeGreaterThan(prop);
    // Drawn once: not again in the prop's own turn.
    expect(all(svg, "class='actor actor-pole'")).toHaveLength(1);
  });

  it('does the same in the far hand, the rest of the body still over the prop', () => {
    const svg = frame(holding(true, 'far'));
    const prop = svg.indexOf("class='actor actor-pole'");
    expect(all(svg, "class='part-armL'")[0]).toBeLessThan(prop);
    expect(svg.indexOf('#c3b2a1')).toBeGreaterThan(prop);
    expect(svg.lastIndexOf("class='part-torso'")).toBeGreaterThan(prop);
    // The near hand holds nothing: its fingers are drawn with its arm, once.
    expect(all(svg, "class='part-armR'")).toHaveLength(1);
  });

  it('shows a pole closed in each such fist on the pose sheet', () => {
    expect(characterSheetSvg(kid(true))).toContain('holds far: fingers');
    expect(characterSheetSvg(kid(false))).not.toContain('holds: fingers');
  });

  it('warns of fingers drawn where no hand holds, or not at the top level', () => {
    const k = kid(true);
    const warnings = (c: Character) =>
      lintCharacter(c)
        .problems.map((p) => p.message)
        .filter((m) => m.includes("class 'fingers'"));
    expect(warnings(k)).toEqual([]);
    const head = k.parts.head as Record<string, string>;
    const misplaced = {
      ...k,
      parts: { ...k.parts, head: { ...head, default: head.default + NEAR_FINGERS } },
    };
    expect(warnings(misplaced)[0]).toMatch(/^'head' variant 'default' has fingers/);
    const buried = { ...k, parts: { ...k.parts, armR: `<g>${k.parts.armR as string}</g>` } };
    expect(warnings(buried)[0]).toMatch(/inside another element/);
  });

  it('keeps a hand drawn without fingers under the prop', () => {
    const svg = frame(holding(false));
    expect(svg.lastIndexOf("class='part-armR'")).toBeLessThan(
      svg.indexOf("class='actor actor-pole'")
    );
  });

  // A body drawn three-quarters (`nearArm: 'armL'`) holds in the arm drawn behind its chest
  // (armR) unless told, and in the one drawn in front (armL) on `near`: what each holds goes
  // with the hand as drawn.
  const turned = (p: Project): Project => ({
    ...p,
    characters: { ...p.characters, kid: { ...p.characters.kid, nearArm: 'armL' } },
  });

  it('covers a prop in its holding hand, drawn behind the body, with the body', () => {
    const svg = frame(turned(holding(false)));
    const prop = svg.indexOf("class='actor actor-pole'");
    for (const part of ['armR', 'torso', 'head', 'armL'])
      expect(svg.lastIndexOf(`class='part-${part}'`), part).toBeGreaterThan(prop);
    // With fingers drawn apart, only the palm goes under it.
    const fist = frame(turned(holding(true)));
    const held = fist.indexOf("class='actor actor-pole'");
    expect(fist.indexOf("class='part-armR'")).toBeLessThan(held);
    for (const part of ['armR', 'torso', 'head'])
      expect(fist.lastIndexOf(`class='part-${part}'`), part).toBeGreaterThan(held);
  });

  it('draws a prop in a hand drawn in front of the body over the body', () => {
    const svg = frame(turned(holding(false, 'near')));
    const prop = svg.indexOf("class='actor actor-pole'");
    for (const part of ['armR', 'torso', 'head', 'armL'])
      expect(svg.lastIndexOf(`class='part-${part}'`), part).toBeLessThan(prop);
  });

  it('shows a pole in the holding hand of a body drawn three-quarters on the pose sheet', () => {
    const sheet = characterSheetSvg(turned(holding(false)).characters.kid);
    // The holding hand, behind the chest; the near one draws its pole over the body anyway.
    expect(sheet).toMatch(/>holds far</);
    expect(sheet).not.toMatch(/>holds</);
    expect(characterSheetSvg(kid(false))).not.toMatch(/>holds( far)?</);
  });
});

describe('a hung part drawn behind a part it does not hang from (`hangs.behind`)', () => {
  // Wings tied on at the shoulders, hung from the torso, drawn behind the far arm.
  const wings = (behind: string, nearArm?: 'armL') =>
    CharacterSchema.parse({
      ...LIBRARY.characters.kid,
      id: 'winged',
      ...(nearArm ? { nearArm } : {}),
      parts: {
        ...LIBRARY.characters.kid.parts,
        wing: `<path d='M100 180 L20 120 L40 260 Z' fill='#333'/>`,
      },
      hangs: { wing: { from: 'torso', at: [100, 180], behind } },
    });
  const order = (c: Character) =>
    [...characterBody(c, emptyPose(), null).matchAll(/class='part-(\w+)'/g)].map((m) => m[1]);

  it('goes just behind that part, moving with the one it hangs from', () => {
    const o = order(wings('armL'));
    expect(o.indexOf('wing')).toBe(o.indexOf('armL') - 1);
    expect(o.indexOf('wing')).toBe(0);
  });

  it('follows the arms trading places in a body drawn three-quarters', () => {
    // There the far arm is armR, drawn first: behind it is behind everything.
    const o = order(wings('armR', 'armL'));
    expect(o.slice(0, 2)).toEqual(['wing', 'armR']);
  });

  it('must name a part', () => {
    const msgs = validateCharacter(wings('armX')).map((p) => p.message);
    expect(msgs.some((m) => /behind 'armX'/.test(m))).toBe(true);
  });
});
