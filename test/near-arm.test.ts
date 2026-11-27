import { describe, expect, it } from 'vitest';
import { characterBody } from '../src/engine/actor.js';
import { emptyPose } from '../src/engine/motion.js';
import { rigOf } from '../src/engine/rigs.js';
import { CharacterSchema } from '../src/engine/types.js';
import { LIBRARY } from '../src/library/index.js';

const kid = LIBRARY.characters.kid;
const order = (svg: string) =>
  [...svg.matchAll(/class='part-(armL|armR|torso)'/g)].map((m) => m[1]);

describe('nearArm', () => {
  it('draws the arm on the left of the picture in front of a body drawn three-quarters', () => {
    expect(order(characterBody(kid, emptyPose(), null))).toEqual(['armL', 'torso', 'armR']);
    const turned = CharacterSchema.parse({ ...kid, id: 'turned', nearArm: 'armL' });
    expect(order(characterBody(turned, emptyPose(), null))).toEqual(['armR', 'torso', 'armL']);
    // Seen from behind, the far shoulder is on the left again.
    const back = { ...emptyPose(), back: true };
    expect(order(characterBody(turned, back, null))).toEqual(['armL', 'torso', 'armR']);
  });

  it('holds things in the hand of an arm hung from a shoulder of its own', () => {
    // An arm that can't be read cheaply (a moved group) keeps the rig's hand, moved with the
    // shoulder.
    const grouped = (svg: string) => `<g transform='translate(0 0)'>${svg}</g>`;
    const wide = CharacterSchema.parse({
      ...kid,
      id: 'wide',
      pivots: { armR: [140, 160], armL: [60, 170] },
      parts: {
        ...kid.parts,
        armR: grouped(kid.parts.armR as string),
        armL: grouped(kid.parts.armL as string),
      },
    });
    expect(rigOf(wide).hold.point).toEqual([145, 274]);
    expect(rigOf(wide).farHold!.point).toEqual([55, 284]);
  });

  it('holds things in the fist as drawn, and knows how far the fingers reach past it', () => {
    // The library's arms are the rig's: their fists are where the rig holds.
    const [x, y] = rigOf(kid).hold.point;
    expect(Math.abs(x - 129)).toBeLessThan(3);
    expect(Math.abs(y - 284)).toBeLessThan(3);
    expect(rigOf(kid).fingers!.armR).toBeCloseTo(15.2, 0);
    // An arm drawn longer (a Gemini figure's) holds lower down, not at its wrist.
    const long = CharacterSchema.parse({
      ...kid,
      id: 'long',
      pivots: { armR: [129, 165] },
      parts: {
        ...kid.parts,
        armR: "<rect x='120' y='160' width='18' height='170' fill='{skin}'/>",
      },
    });
    expect(rigOf(long).hold.point).toEqual([129, 310.2]);
    expect(rigOf(long).fingers!.armR).toBeCloseTo(19.8);
  });
});
