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
    expect(rigOf(kid).hold.point).toEqual([129, 284]);
    const wide = CharacterSchema.parse({
      ...kid,
      id: 'wide',
      pivots: { armR: [140, 160], armL: [60, 170] },
    });
    expect(rigOf(wide).hold.point).toEqual([145, 274]);
    expect(rigOf(wide).farHold!.point).toEqual([55, 284]);
  });
});
