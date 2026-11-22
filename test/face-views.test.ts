import { describe, expect, it } from 'vitest';
import { characterBody } from '../src/engine/actor.js';
import { emptyPose, faceView, inView, pickVariant } from '../src/engine/motion.js';
import { CharacterSchema } from '../src/engine/types.js';
import { LIBRARY } from '../src/library/index.js';

const kid = LIBRARY.characters.kid;
const dot = (x: number) => `<circle cx='${x}' cy='90' r='4' fill='#000'/>`;
// A head drawn at three angles, its eyes drawn where each drawing has them.
const parts = {
  ...kid.parts,
  head: { default: dot(0), front: dot(1), side: dot(2) },
  eyes: {
    open: dot(110),
    closed: dot(111),
    happy: dot(112),
    'open.front': dot(100),
    'closed.front': dot(101),
    'open.side': dot(130),
  },
};
const drawn = CharacterSchema.parse({ ...kid, id: 'drawn', parts });

describe('a head drawn at each angle', () => {
  it('shows front-on mid-turn and side-on turning away, three-quarters otherwise', () => {
    expect(faceView(drawn.parts, 1)).toBeUndefined();
    expect(faceView(drawn.parts, 0.2)).toBe('front');
    expect(faceView(drawn.parts, 1.8)).toBe('side');
    expect(faceView(kid.parts, 0.2)).toBeUndefined();
  });

  it('swaps every part to its drawing at that angle, or that angle’s first', () => {
    const face = { head: 'default', eyes: 'closed' };
    inView(drawn.parts, face, 'front');
    expect(face).toEqual({ head: 'front', eyes: 'closed.front' });
    const happy = { head: 'default', eyes: 'happy' };
    inView(drawn.parts, happy, 'side');
    expect(happy).toEqual({ head: 'side', eyes: 'open.side' });
    // Facing the way it stands, no angle's drawing is a fallback.
    expect(pickVariant({ 'open.front': 'x', open: 'y' }, 'eyes', ['sad'])).toBe('open');
  });

  it('draws the face where the drawing has it, not slid with the turn', () => {
    const pose = { ...emptyPose(), face: { head: 'default', eyes: 'open' } };
    const eyes = (c: typeof drawn) =>
      characterBody(c, pose, null).match(/<g class='part-eyes'[^>]*>/)![0];
    expect(eyes(drawn)).not.toMatch(/scale/);
    const slid = CharacterSchema.parse({
      ...drawn,
      id: 'slid',
      parts: { ...parts, head: dot(0) },
    });
    expect(eyes(slid)).toMatch(/scale/);
  });
});
