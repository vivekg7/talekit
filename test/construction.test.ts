import { describe, expect, it } from 'vitest';
import { characterBody } from '../src/engine/actor.js';
import { emptyPose } from '../src/engine/motion.js';
import { rigOf } from '../src/engine/rigs.js';
import { CharacterSchema } from '../src/engine/types.js';
import { LIBRARY } from '../src/library/index.js';
import { lintCharacter } from '../src/project/construction.js';
import { validateCharacter } from '../src/project/validate.js';
import { constructionSheetSvg } from '../src/render/sheets.js';
import { rasterize } from '../src/render/raster.js';

const blob = (parts: Record<string, string>, rig: 'simple' | 'humanoid' = 'simple') =>
  CharacterSchema.parse({ id: 'x', name: 'X', rig, parts });

describe('construction linter', () => {
  it('is an error to draw outside the box', () => {
    const c = blob({
      body: `<circle cx='100' cy='170' r='30' fill='#c84'/><rect x='150' y='150' width='70' height='50' fill='#c84'/>`,
    });
    const errors = validateCharacter(c).filter((p) => p.level === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toMatch(/sticks out of the 200×200 box \(20 units right\)/);
  });

  it('lets a person drawn lying lie across the box', () => {
    const kid = LIBRARY.characters.kid;
    const torso =
      typeof kid.parts.torso === 'string' ? { default: kid.parts.torso } : kid.parts.torso;
    const lying = `<rect x='-100' y='340' width='400' height='60' fill='#c84'/>`;
    const c = CharacterSchema.parse({
      ...kid,
      parts: { ...kid.parts, torso: { ...torso, lie: lying, 'lie.closed': lying } },
    });
    expect(validateCharacter(c).filter((p) => p.level === 'error')).toEqual([]);
  });

  it('lets a held posture spill out of the box sideways, not over the top', () => {
    const kid = LIBRARY.characters.kid;
    const leg = typeof kid.parts.legR === 'string' ? { default: kid.parts.legR } : kid.parts.legR;
    const wide = `<rect x='-20' y='300' width='240' height='100' fill='#c84'/>`;
    const errors = (kneel: string) =>
      validateCharacter(
        CharacterSchema.parse({ ...kid, parts: { ...kid.parts, legR: { ...leg, kneel } } })
      ).filter((p) => p.level === 'error');
    expect(errors(wide)).toEqual([]);
    const tall = `<rect x='60' y='-30' width='80' height='430' fill='#c84'/>`;
    expect(errors(tall)[0].message).toMatch(/variant 'kneel' sticks out .*30 units top/);
  });

  it('finds the leg that only touches the body, and the one that floats', () => {
    const c = blob({
      body:
        `<ellipse cx='100' cy='120' rx='70' ry='40' fill='#c84'/>` +
        `<rect x='50' y='130' width='16' height='70' fill='#c84'/>` + // sunk 26 in: fine
        `<rect x='120' y='157' width='16' height='43' fill='#c84'/>` + // grazes the edge
        `<rect x='176' y='170' width='14' height='30' fill='#c84'/>`, // misses the body
    });
    const { problems, marks } = lintCharacter(c);
    const messages = problems.map((p) => p.message);
    expect(
      messages.some((m) => m.includes(`x='120'`) && m.includes('overlaps the rest by only'))
    ).toBe(true);
    expect(messages.some((m) => m.includes(`x='176'`) && m.includes('does not touch'))).toBe(true);
    expect(messages.some((m) => m.includes(`x='50'`))).toBe(false);
    expect(marks).toHaveLength(2);
  });

  it('checks humanoid joints and feet', () => {
    const c = blob(
      {
        torso: `<rect x='70' y='150' width='60' height='130' fill='#48c'/>`,
        head: `<circle cx='100' cy='100' r='50' fill='#fc9'/>`, // ends at 150: neck not inside
        legL: `<path d='M86 290 L86 360' stroke='#333' stroke-width='20' stroke-linecap='round'/>`,
        legR: `<path d='M114 272 L114 392' stroke='#333' stroke-width='20' stroke-linecap='round'/>`,
      },
      'humanoid'
    );
    const messages = lintCharacter(c)
      .problems.map((p) => p.message)
      .join('\n');
    expect(messages).toMatch(/the neck reaches only \d+ units into the head/);
    expect(messages).toMatch(/'legL' does not start at its pivot \(86,272\)/);
    expect(messages).toMatch(/'legL' ends at y=370/);
    expect(messages).not.toMatch(/legR/);
  });

  it('finds an arm drawn wider at the elbow than the joint it bends about', () => {
    // A broad arm, 28 across, hanging 7 to the right of the rig's elbow (127, 226): bent
    // about the rig's elbow, the corners of the cut stick out (a split elbow).
    const parts = {
      torso: `<rect x='70' y='150' width='60' height='130' fill='#48c'/>`,
      head: `<circle cx='100' cy='110' r='50' fill='#fc9'/>`,
      armR: `<path d='M134 170 L134 284' stroke='#c96' stroke-width='28' stroke-linecap='round' fill='none'/>`,
    };
    const placed = CharacterSchema.parse({
      id: 'x',
      name: 'X',
      rig: 'humanoid',
      parts,
      bends: { armR: [127, 226] },
    });
    const messages = lintCharacter(placed)
      .problems.map((p) => p.message)
      .join('\n');
    expect(messages).toMatch(/'armR' is drawn x 120–148 across its elbow \(y 226\)/);
    expect(messages).toMatch(/"bends": \{ "armR": \[134, 226\] \}/);
    // Bent about its middle, a broad arm is fine: it bends point by point, with no cut.
    const centred = CharacterSchema.parse({ ...placed, bends: { armR: [134, 226] } });
    expect(
      lintCharacter(centred)
        .problems.map((p) => p.message)
        .join()
    ).not.toMatch(/elbow/);
    // Left to the engine, the elbow moves to the middle of the arm, and the disc covers it.
    expect(
      lintCharacter(blob(parts, 'humanoid'))
        .problems.map((p) => p.message)
        .join()
    ).not.toMatch(/stick out/);
  });

  it('leaves a leg drawn in a posture unbent, however wide it is at the knee', () => {
    const lap = `<rect x='40' y='300' width='150' height='60' fill='#c84'/>`;
    const placed = CharacterSchema.parse({
      id: 'x',
      name: 'X',
      rig: 'humanoid',
      parts: {
        torso: `<rect x='70' y='150' width='60' height='130' fill='#48c'/>`,
        head: `<circle cx='100' cy='110' r='50' fill='#fc9'/>`,
        legR: {
          default: `<rect x='104' y='270' width='20' height='128' fill='#c84'/>`,
          floor: lap,
        },
        legL: { default: `<rect x='76' y='270' width='20' height='128' fill='#c84'/>`, floor: '' },
      },
    });
    const messages = lintCharacter(placed)
      .problems.map((p) => p.message)
      .join('\n');
    expect(messages).not.toMatch(/variant 'floor'/);
  });

  it('asks for a nose or cheeks drawn in the head to move into the turning face', () => {
    const c = blob(
      {
        torso: `<rect x='70' y='130' width='60' height='160' fill='#48c'/>`,
        head: `<circle cx='100' cy='96' r='54' fill='#fc9'/><circle cx='72' cy='114' r='9' fill='#f88' opacity='0.5'/><path d='M102 99 Q108 105 101 108' stroke='#333' stroke-width='3' fill='none'/><path d='M60 60 Q100 30 140 60' stroke='#531' stroke-width='4' fill='none'/>`,
      },
      'humanoid'
    );
    const turning = lintCharacter(c)
      .problems.map((p) => p.message)
      .filter((m) => m.includes('will not turn'));
    // The cheek and the nose; the hair line is not on the face.
    expect(turning).toHaveLength(2);
    expect(turning[0]).toMatch(/move it into the 'face' part/);
  });

  it('finds a neck that holds standing but comes apart sat, as a take lifts the head', () => {
    // Standing, the neck drawn in the head sinks 20 into the torso; sat, the body is drawn
    // 16 lower, so the neck reaches only 4 into it, and a surprised take lifts the head 9.
    // (Unoutlined: an outline round each part closes a gap that narrow.)
    const skin = '#fc9';
    const c = CharacterSchema.parse({
      id: 'x',
      name: 'X',
      rig: 'humanoid',
      outline: false,
      parts: {
        head: `<circle cx='100' cy='100' r='40' fill='${skin}'/><rect x='90' y='130' width='20' height='40' fill='${skin}'/>`,
        torso: {
          default: `<rect x='70' y='150' width='60' height='130' fill='${skin}'/>`,
          sit: `<rect x='70' y='166' width='60' height='130' fill='${skin}'/>`,
        },
      },
    });
    const moved = lintCharacter(c).problems.filter((p) => /take|looking/.test(p.message));
    expect(moved).toHaveLength(1);
    expect(moved[0].level).toBe('error');
    expect(moved[0].message).toMatch(
      /^\[\d+\] In its drawn 'sit', a surprised take .*\(the head tipped \d+° back, lifted 9\) opens a gap of about \d+ units between 'head' and 'torso' \('sit'\)/
    );
    // Drawn sat as deep as it stands, the join holds.
    const deep = CharacterSchema.parse({
      ...c,
      parts: {
        ...c.parts,
        torso: {
          default: (c.parts.torso as Record<string, string>).default,
          sit: (c.parts.torso as Record<string, string>).default,
        },
      },
    });
    expect(lintCharacter(deep).problems.filter((p) => /take|looking/.test(p.message))).toEqual([]);
  });

  it('lets a chin lift off a collar of another colour', () => {
    // The chin covers the top of the shirt; lifted, it shows the background between two
    // things, which is how a person looks up. The neck itself is sunk deep.
    const c = CharacterSchema.parse({
      id: 'x',
      name: 'X',
      rig: 'humanoid',
      outline: false,
      parts: {
        torso: `<rect x='60' y='150' width='80' height='130' fill='#36c'/>`,
        head: `<circle cx='100' cy='112' r='45' fill='#fc9'/><rect x='90' y='140' width='20' height='40' fill='#fc9'/>`,
      },
    });
    expect(lintCharacter(c).problems.filter((p) => /take|looking/.test(p.message))).toEqual([]);
  });

  it('finds an arm that comes off a body drawn sat elsewhere when it points', () => {
    // A verb takes the hand, so the standing arm points from its pivot (124, 170); the body
    // drawn sat has its shoulder 30 to the left of it.
    const c = CharacterSchema.parse({
      id: 'x',
      name: 'X',
      rig: 'humanoid',
      outline: false,
      parts: {
        head: `<circle cx='100' cy='110' r='40' fill='#fc9'/><rect x='90' y='140' width='20' height='30' fill='#fc9'/>`,
        torso: {
          default: `<rect x='70' y='150' width='64' height='130' fill='#36c'/>`,
          sit: `<rect x='40' y='150' width='64' height='130' fill='#36c'/>`,
        },
        armR: `<path d='M124 170 L129 274' stroke='#fc9' stroke-width='16' stroke-linecap='round' fill='none'/>`,
      },
    });
    const off = lintCharacter(c).problems.filter((p) => /comes off/.test(p.message));
    expect(off).toHaveLength(1);
    expect(off[0].level).toBe('error');
    expect(off[0].message).toMatch(
      /'armR' comes off the body in its drawn 'sit' in a 'point' \(turned \d+°\): .* a gap of \d+ units opens there/
    );
  });

  // One test per character: each rasterises its whole construction sheet, and a failure
  // names the character.
  it.each(Object.keys(LIBRARY.characters))(
    'passes library character %s and draws its construction sheet',
    (id) => {
      const c = LIBRARY.characters[id];
      expect(lintCharacter(c).problems.map((p) => p.message)).toEqual([]);
      const png = rasterize(constructionSheetSvg(c), 600);
      expect(png.subarray(1, 4).toString()).toBe('PNG');
    }
  );
});

describe('hung parts', () => {
  const kid = LIBRARY.characters.kid;

  it('places a part the rig does not know, behind the part it hangs from, as a joint', () => {
    const rig = rigOf(kid);
    expect(rig.parts.pigtailL).toEqual({ parent: 'head', pivot: [31, 103], z: 4.95 });
    expect(rig.joints).toContainEqual({ part: 'pigtailR', into: 'head', pivot: true });
    // The rig itself is left alone.
    expect(rigOf({ rig: 'humanoid' }).parts.pigtailL).toBeUndefined();
  });

  it('moves a hung part with the part it hangs from', () => {
    const pose = emptyPose();
    pose.rot.head = 20;
    const svg = characterBody(kid, pose);
    const pigtail = svg.split("class='part-pigtailL'")[1].split('>')[0];
    expect(pigtail).toContain('rotate(20 100 152)');
    // Drawn before the head, so the head and its hair cover the root.
    expect(svg.indexOf("class='part-pigtailL'")).toBeLessThan(svg.indexOf("class='part-head'"));
  });

  it('reports a part hung from nothing, or one the rig already places', () => {
    const c = CharacterSchema.parse({
      ...kid,
      hangs: {
        bow: { from: 'hat', at: [100, 20] },
        head: { from: 'torso', at: [100, 152] },
        loopA: { from: 'loopB', at: [0, 0] },
        loopB: { from: 'loopA', at: [0, 0] },
      },
    });
    const messages = validateCharacter(c).map((p) => p.message);
    expect(messages).toContainEqual(
      expect.stringMatching(/hangs 'bow' from 'hat', which is neither/)
    );
    expect(messages).toContainEqual(
      expect.stringMatching(/hangs places 'head', which the humanoid/)
    );
    expect(messages).toContainEqual(expect.stringMatching(/hangs 'loopA' from 'loopB'/));
  });
});
