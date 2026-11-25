import { describe, expect, it } from 'vitest';
import { characterBody } from '../src/engine/actor.js';
import { rotate, type Pt } from '../src/engine/chain.js';
import { toRoot } from '../src/engine/gait.js';
import { emptyPose } from '../src/engine/motion.js';
import { RIGS, rigOf } from '../src/engine/rigs.js';
import { bendArm, bendTorso, mapPoints, spineTurn } from '../src/engine/skin.js';
import { drapeSkirt } from '../src/engine/skirt.js';
import { CharacterSchema } from '../src/engine/types.js';
import { LIBRARY } from '../src/library/index.js';

const rig = RIGS.humanoid;
const still = () => ({ ...emptyPose(), yaw: 0 });
/** The points of the first path's `d`. */
const pts = (svg: string): Pt[] => {
  const v = svg
    .match(/d='([^']*)'/)![1]
    .match(/-?\d+(\.\d+)?/g)!
    .map(Number);
  return Array.from({ length: v.length / 2 }, (_, i) => [v[2 * i], v[2 * i + 1]] as Pt);
};
const near = (a: Pt, b: Pt, by = 0.2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < by;

describe('arms bent point by point', () => {
  // The library kid's arm: a stroke from the shoulder to the wrist, the elbow at y 226.
  const stroke = "<path d='M 124 178 L 129 274' stroke='#a63' stroke-width='16' fill='none'/>";

  it('leaves the upper arm, turns the hand with the forearm and curves between', () => {
    const pose = still();
    pose.bend.armR = -70;
    const out = pts(bendArm(stroke, rig, pose, 'armR'));
    // The stroke is cut into short pieces so the elbow can curve.
    expect(out.length).toBeGreaterThan(10);
    expect(near(out[0], [124, 178])).toBe(true);
    // The wrist lands where a hold point there is carried (`toRoot`), so a prop stays in hand.
    expect(near(out[out.length - 1], toRoot(rig, pose, 'armR', [129, 274]))).toBe(true);
    // No fold at the elbow: no piece turns by half the bend from the one before it.
    const turns = out.slice(1).map(([x, y], i) => Math.atan2(y - out[i][1], x - out[i][0]));
    const steps = turns.slice(1).map((t, i) => Math.abs(t - turns[i]) * (180 / Math.PI));
    expect(Math.max(...steps)).toBeLessThan(35);
  });

  it('stays as drawn unbent', () => {
    expect(bendArm(stroke, rig, still(), 'armR')).toBe(stroke);
  });

  it('draws a bent arm whole, not cut at a disc', () => {
    const pose = still();
    pose.bend.armR = -70;
    const svg = characterBody(LIBRARY.characters.kid, pose, null);
    expect(svg).not.toContain('tk-bend-kid-armR');
    expect(svg).toMatch(/class='part-armR'/);
  });
});

describe('the torso bent along its spine', () => {
  const box = "<path d='M 70 150 L 130 150 L 130 272 L 70 272 Z' fill='#36c'/>";

  it('keeps the chest on the turned shoulders and the hips under it', () => {
    const pose = still();
    pose.rot.torso = 60;
    const [pivot] = [rig.parts.torso.pivot];
    const [top] = pts(bendTorso(box, rig, pose));
    // The chest is drawn turned whole by the torso's transform: unchanged in its own frame.
    expect(near(top, [70, 150])).toBe(true);
    expect(spineTurn(rig, pose, 150)).toBeCloseTo(60);
    // The hips turn only by the pelvis's share, so the back curves between.
    const hip = spineTurn(rig, pose, pivot[1]);
    expect(hip).toBeGreaterThan(10);
    expect(hip).toBeLessThan(50);
    expect(spineTurn(rig, pose, 230)).toBeGreaterThan(hip);
    expect(spineTurn(rig, pose, 230)).toBeLessThan(60);
  });

  it('lets what hangs below the hips hang in a bow', () => {
    const pose = still();
    pose.rot.torso = 80;
    pose.bend.torso = -68;
    expect(spineTurn(rig, pose, 300)).toBeCloseTo(12);
  });

  it('keeps a skirt on the torso where they meet', () => {
    const pose = still();
    pose.rot.torso = 70;
    // A point on the waist, in the skirt and in the torso, lands in one place.
    const waist: Pt = [130, 262];
    const skirt = pts(drapeSkirt(`<path d='M ${waist[0]} ${waist[1]} L 130 390'/>`, rig, pose))[0];
    const drawn = pts(bendTorso(`<path d='M ${waist[0]} ${waist[1]} L 130 150'/>`, rig, pose))[0];
    const torso = rotate(drawn, 70, rig.parts.torso.pivot);
    expect(near(skirt, torso, 0.5)).toBe(true);
  });

  it('turns about hips drawn higher than the rig has them', () => {
    const kid = LIBRARY.characters.kid;
    const own = rigOf(
      CharacterSchema.parse({
        ...kid,
        id: 'high',
        pivots: { legL: [80, 240], legR: [120, 240] },
      })
    );
    expect(own.parts.torso.pivot).toEqual([100, 240]);
    expect(own.waist).toEqual([100, 240]);
    const set = rigOf(
      CharacterSchema.parse({
        ...kid,
        id: 'set',
        pivots: { legL: [80, 240], legR: [120, 240], torso: [100, 250] },
      })
    );
    expect(set.parts.torso.pivot).toEqual([100, 250]);
  });
});

describe('mapPoints on a rect', () => {
  it('turns it into a path and keeps its stroke-width', () => {
    const rect = `<rect x='0' y='0' width='10' height='20' fill='red' stroke='black' stroke-width='2'/>`;
    const out = mapPoints(rect, (p) => p, 4);
    expect(out).toMatch(/^<path /);
    expect(out).toContain(`stroke-width='2'`);
    expect(out).not.toMatch(/(?<![\w-])(width|height|x|y)='/);
  });
});
