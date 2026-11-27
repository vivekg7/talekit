import { describe, expect, it } from 'vitest';
import { characterBody } from '../src/engine/actor.js';
import { toRoot } from '../src/engine/gait.js';
import { grippingArm, poseFor } from '../src/engine/actor.js';
import { applyVerb, basePose, emptyPose, farReaches } from '../src/engine/motion.js';
import { resolveFrame } from '../src/engine/timeline.js';
import { otherHand, rigOf } from '../src/engine/rigs.js';
import { CharacterSchema, ShotSchema, type Project } from '../src/engine/types.js';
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

  it('gestures and carries with the front shoulder, the arm drawn in front on `near`', () => {
    const turned = CharacterSchema.parse({ ...kid, id: 'turned', nearArm: 'armL' });
    const rig = rigOf(turned);
    // The arm on the side it faces holds unless told: on a three-quarter body the far one,
    // reaching out in front as Gemini draws it; `near` names the one drawn in front.
    expect(rig.hold.part).toBe('armR');
    expect(rig.near).toBe('armL');
    expect([otherHand(turned), otherHand(turned, 'far'), otherHand(turned, 'near')]).toEqual([
      false,
      false,
      true,
    ]);
    expect([otherHand(kid), otherHand(kid, 'near'), otherHand(kid, 'far')]).toEqual([
      false,
      false,
      true,
    ]);
    const doing = (verb: 'point' | 'wave' | 'strike', far = false) => {
      const p = basePose(rig, 'idle', 0, 0);
      const before = { ...p.rot };
      applyVerb(rig, p, verb, 0.3, 0, undefined, 2, undefined, false, 0, { far });
      return (arm: string) => Math.abs((p.rot[arm] ?? 0) - (before[arm] ?? 0));
    };
    for (const verb of ['point', 'wave', 'strike'] as const) {
      expect(doing(verb)('armR')).toBeGreaterThan(40);
      expect(doing(verb)('armL')).toBe(0);
      expect(doing(verb, true)('armL')).toBeGreaterThan(40);
      expect(doing(verb, true)('armR')).toBe(0);
    }
  });

  it('carries in the arm drawn in front on `near`, in front of the body, its fist round it', () => {
    const fist = "<rect x='68' y='170' width='16' height='130' fill='#cc9966'/>";
    const turned = CharacterSchema.parse({
      ...kid,
      id: 'kid',
      nearArm: 'armL',
      parts: {
        ...kid.parts,
        armL: `${fist}<g class='fingers'><rect x='66' y='276' width='20' height='12' fill='#cc9966'/></g>`,
      },
    });
    const stick = CharacterSchema.parse({
      id: 'stick',
      name: 'Stick',
      rig: 'simple',
      height: 120,
      parts: { body: "<rect x='96' y='0' width='8' height='200' fill='brown'/>" },
    });
    const held = (hand?: 'near' | 'far') => {
      const shot = ShotSchema.parse({
        id: 's',
        scene: 'park',
        duration: 4,
        cast: { kid: { at: { x: 400, y: 640 } }, stick: { at: { x: 400, y: 640 } } },
        actions: [{ t: 0, actor: 'stick', attach: 'kid', ...(hand ? { hand } : {}) }],
      });
      const p: Project = {
        meta: { title: 't', width: 1280, height: 720, fps: 24, font: 'sans-serif' },
        characters: { kid: turned, stick },
        scenes: { park: LIBRARY.scenes.park },
        shots: [shot],
      };
      const f = resolveFrame(p, shot, 1);
      const k = f.actors.find((o) => o.id === 'kid')!;
      return { stick: f.actors.find((o) => o.id === 'stick')!, kid: k, pose: poseFor(k, 1) };
    };
    const near = held('near');
    expect(near.stick.heldFar).toBe(true);
    expect(near.stick.behind).toBeUndefined();
    expect(grippingArm(near.kid.character, near.pose, !!near.stick.heldFar)).toBe('armL');
    const def = held();
    expect(def.stick.heldFar).toBeUndefined();
    expect(def.stick.behind).toBeUndefined();
    expect(held('far').stick.heldFar).toBeUndefined();
  });

  it('leaves a reach to the other hand when only it gets there without stooping', () => {
    const turned = CharacterSchema.parse({ ...kid, id: 'kid', nearArm: 'armL' });
    // The kid's box is 0.55 of the scene; standing at (400, 640) facing right.
    const reach = (x: number, y: number) => {
      const shot = ShotSchema.parse({
        id: 's',
        scene: 'park',
        duration: 4,
        cast: { kid: { at: { x: 400, y: 640 } } },
        actions: [{ t: 0.5, actor: 'kid', do: 'hold', to: { x, y }, duration: 3 }],
      });
      const p: Project = {
        meta: { title: 't', width: 1280, height: 720, fps: 24, font: 'sans-serif' },
        characters: { kid: turned },
        scenes: { park: LIBRARY.scenes.park },
        shots: [shot],
      };
      const a = resolveFrame(p, shot, 2).actors.find((o) => o.id === 'kid')!;
      return poseFor(a, 2);
    };
    const box = (bx: number, by: number) => [400 + (bx - 100) * 0.55, 640 + (by - 400) * 0.55];
    // Out behind, beyond the front shoulder's reach and within the back one's.
    const rig = rigOf(turned);
    expect(farReaches(rig, [-20, 200])).toBe(true);
    expect(farReaches(rig, [215, 130])).toBe(false);
    // Down by the feet neither reaches standing: the holding hand goes, stooping.
    const low = reach(...(box(160, 390) as [number, number]));
    expect(low.rot.armR!).toBeLessThan(-20);
  });

  it('holds things in the middle of the fingers that close round them', () => {
    // A fist ends a few units past the grip, not an open hand's length: 0.88 of the way
    // down this arm (y 272) is the wrist.
    const fist = CharacterSchema.parse({
      ...kid,
      id: 'fist',
      parts: {
        ...kid.parts,
        armR:
          "<rect x='120' y='160' width='18' height='122' fill='{skin}'/>" +
          "<g class='fingers'><rect x='118' y='276' width='22' height='10' fill='{skin}'/></g>",
      },
    });
    expect(rigOf(fist).hold.point).toEqual([129, 281]);
    expect(rigOf(fist).fingers!.armR).toBeCloseTo(5);
    // A hand traced as one shape, its fist redrawn inside a clip: the middle of the clip.
    const arm = "<rect x='120' y='160' width='18' height='126' fill='{skin}'/>";
    const clipped = CharacterSchema.parse({
      ...kid,
      id: 'clipped',
      parts: {
        ...kid.parts,
        armR:
          arm +
          `<g class='fingers'><defs><clipPath id='clipped-fist'><rect x='110' y='274' width='40' height='12'/></clipPath></defs><g clip-path='url(#clipped-fist)'>${arm}</g></g>`,
      },
    });
    expect(rigOf(clipped).hold.point).toEqual([129, 280]);
  });
});
