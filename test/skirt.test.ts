import { describe, expect, it } from 'vitest';
import { characterBody } from '../src/engine/actor.js';
import { emptyPose } from '../src/engine/motion.js';
import { RIGS } from '../src/engine/rigs.js';
import { drapeSkirt } from '../src/engine/skirt.js';
import { CharacterSchema } from '../src/engine/types.js';
import { LIBRARY } from '../src/library/index.js';
import { lintCharacter } from '../src/project/construction.js';

const rig = RIGS.humanoid;
// Front-on, so the body's turn leaves the cloth its drawn width.
const still = () => ({ ...emptyPose(), yaw: 0 });
// A sari from the waist (y 250) to the ankles (y 390), the back edge at x 60, the front at 140.
const sari = "<path d='M 60 250 L 140 250 L 140 390 L 60 390 Z' fill='#c80'/>";
const corners = (svg: string) => {
  const v = svg.match(/-?\d+(\.\d+)?/g)!.map(Number);
  return {
    waistBack: [v[0], v[1]],
    waistFront: [v[2], v[3]],
    hemFront: [v[4], v[5]],
    hemBack: [v[6], v[7]],
  };
};

describe('skirt', () => {
  it('stays as drawn standing still', () => {
    expect(corners(drapeSkirt(sari, rig, still()))).toEqual(corners(sari));
  });

  it('takes its front edge with the leg ahead and its back edge with the leg behind', () => {
    const pose = still();
    pose.rot.legR = -25; // forward
    pose.rot.legL = 25;
    const c = corners(drapeSkirt(sari, rig, pose));
    expect(c.hemFront[0]).toBeGreaterThan(140 + 20);
    expect(c.hemBack[0]).toBeLessThan(60 - 20);
    // The waist hangs from the body, not the legs.
    expect(Math.abs(c.waistFront[0] - 140)).toBeLessThan(3);
    expect(Math.abs(c.waistBack[0] - 60)).toBeLessThan(3);
    // Mid-stride the other way the edges swap legs.
    pose.rot.legR = 25;
    pose.rot.legL = -25;
    const d = corners(drapeSkirt(sari, rig, pose));
    expect(d.hemFront[0]).toBeGreaterThan(140 + 20);
    expect(d.hemBack[0]).toBeLessThan(60 - 20);
  });

  it('keeps a curved hem in one piece: its lowest pleat is not torn between the legs', () => {
    const pose = still();
    pose.rot.legR = -25;
    pose.rot.legL = 25;
    // The hem dips in the middle, so the last rows hold only this pleat.
    const pleat = "<path d='M 90 380 L 110 380 L 110 392 L 90 392 Z' fill='#c80'/>";
    const v = drapeSkirt(sari + pleat, rig, pose)
      .match(/-?\d+(\.\d+)?/g)!
      .map(Number)
      .slice(9); // past the sari: its 8 coordinates and the 80 of its fill
    // It stretches with the cloth above it, its bottom no more than its top.
    const top = v[2] - v[0];
    const bottom = v[4] - v[6];
    expect(Math.abs(bottom - top)).toBeLessThan(4);
  });

  it('hangs from a bent knee instead of wrapping the shin', () => {
    const pose = still();
    for (const leg of ['legL', 'legR']) {
      pose.rot[leg] = -40;
      pose.bend[leg] = 60;
    }
    const line = "<path d='M 114 330 L 114 390' fill='none'/>";
    const [kx, ky, hx, hy] = drapeSkirt(line, rig, pose)
      .match(/-?\d+(\.\d+)?/g)!
      .map(Number);
    const tilt = (Math.atan2(kx - hx, hy - ky) * 180) / Math.PI;
    // The shin itself turns 20 degrees (-40 + 60); the cloth below the knee about a third of it.
    expect(Math.abs(tilt)).toBeGreaterThan(2);
    expect(Math.abs(tilt)).toBeLessThan(12);
  });

  it('draws the skirt bent in place, with no transform of its own', () => {
    const kid = LIBRARY.characters.kid;
    const c = CharacterSchema.parse({ ...kid, id: 'saried', parts: { ...kid.parts, skirt: sari } });
    const pose = still();
    pose.rot.legR = -25;
    const svg = characterBody(c, pose, null);
    expect(svg).toMatch(/<g class='part-skirt'><path d='M 60 250 L 140 250 L 1[5-9]\d/);
  });

  it('lets legs under a skirt stop short of the hip, as long as the skirt covers it', () => {
    const kid = LIBRARY.characters.kid;
    const shin = (x: number) =>
      `<path d='M ${x} 320 L ${x} 396' stroke='#a63' stroke-width='14' fill='none'/>`;
    const parts = { ...kid.parts, legL: shin(86), legR: shin(114) };
    const hips = (c: object) =>
      lintCharacter(CharacterSchema.parse(c))
        .problems.map((p) => p.message)
        .filter((m) => /pivot|hip|overlaps the torso/.test(m));
    expect(hips({ ...kid, id: 'k1', parts })).not.toHaveLength(0);
    expect(hips({ ...kid, id: 'k2', parts: { ...parts, skirt: sari } })).toEqual([]);
    const short = "<path d='M 60 300 L 140 300 L 140 390 L 60 390 Z' fill='#c80'/>";
    expect(hips({ ...kid, id: 'k3', parts: { ...parts, skirt: short } })).toEqual([
      expect.stringContaining('the skirt does not cover'),
      expect.stringContaining('the skirt does not cover'),
    ]);
  });
});
