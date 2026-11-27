import { describe, expect, it } from 'vitest';
import { characterBody } from '../src/engine/actor.js';
import { emptyPose } from '../src/engine/motion.js';
import { RIGS, rigOf } from '../src/engine/rigs.js';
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

  it('trails a walk: its back edge leans back from the waist, its front stays near the leg', () => {
    const pose = still();
    pose.rot.skirt = 10;
    const c = corners(drapeSkirt(sari, rig, pose));
    expect(Math.abs(c.waistBack[0] - 60) + Math.abs(c.waistFront[0] - 140)).toBeLessThan(0.5);
    // The back of the hem flares back; the front stays over the thigh ahead. The hem stays
    // level: swung about the waist's middle, its back corner rose and the thigh behind showed.
    expect(c.hemBack[0]).toBeLessThan(60 - 15);
    expect(c.hemFront[0]).toBeGreaterThan(140 - 10);
    expect(c.hemFront[0]).toBeLessThan(140 - 3);
    expect(Math.abs(c.hemBack[1] - c.hemFront[1])).toBeLessThan(1.5);
  });

  it('swung forward (a walk stopping), flares its front and keeps its back on the thighs', () => {
    const pose = still();
    pose.rot.skirt = -10;
    const c = corners(drapeSkirt(sari, rig, pose));
    expect(c.hemFront[0]).toBeGreaterThan(140 + 15);
    expect(c.hemBack[0]).toBeGreaterThan(60);
    expect(c.hemBack[0]).toBeLessThan(60 + 8);
    expect(Math.abs(c.hemBack[1] - c.hemFront[1])).toBeLessThan(1.5);
  });

  it('hangs from both thighs raised (sitting down), not flattened up onto them', () => {
    const pose = still();
    pose.rot.legL = -80;
    pose.rot.legR = -80;
    const c = corners(drapeSkirt(sari, rig, pose));
    // Forward over the lap with the thighs, and still most of its drawn length below the
    // waist: lifted with them, it rose to a plank 85 units deep over a bare lap.
    expect(c.hemFront[0]).toBeGreaterThan(140 + 60);
    expect(c.hemFront[1] - c.waistFront[1]).toBeGreaterThan(110);
  });

  it('with an inside drawn, gives a stride only part of the way: the legs come out of it', () => {
    const pose = still();
    pose.rot.legR = -25;
    pose.rot.legL = 25;
    const sheet = corners(drapeSkirt(sari, rig, pose));
    const outside = corners(drapeSkirt(sari, rig, pose, 'outside'));
    const inside = corners(drapeSkirt(sari, rig, pose, 'inside'));
    // A sheet stretches between the legs; a lined skirt keeps nearer its drawn width, its
    // inside showing just past its back edge but never past its front.
    expect(sheet.hemBack[0]).toBeLessThan(60 - 20);
    expect(outside.hemBack[0]).toBeGreaterThan(sheet.hemBack[0] + 15);
    // The leg behind comes out from under the hem, which stays near the calf as a gown's does
    // in Gemini's walking pictures: taken a third of the way back it flared past the heel.
    expect(outside.hemBack[0]).toBeGreaterThan(60 - 8);
    expect(outside.hemFront[0]).toBeLessThan(sheet.hemFront[0] - 4);
    expect(inside.hemBack[0]).toBeLessThan(outside.hemBack[0]);
    expect(inside.hemBack[0]).toBeGreaterThan(sheet.hemBack[0]);
    expect(inside.hemFront[0]).toBeCloseTo(outside.hemFront[0], 5);
    // Sitting down it goes all the way with the raised thighs, or the knees poke out.
    pose.rot.legL = -80;
    pose.rot.legR = -80;
    const lap = corners(drapeSkirt(sari, rig, pose, 'outside'));
    expect(lap.hemFront[0]).toBeCloseTo(corners(drapeSkirt(sari, rig, pose)).hemFront[0], 0);
  });

  it('draws the inside behind both legs, and cloth down the back behind that', () => {
    const kid = LIBRARY.characters.kid;
    const c = CharacterSchema.parse({
      ...kid,
      id: 'lined',
      parts: { ...kid.parts, skirt: sari, skirtBack: sari.replace('#c80', '#a60') },
    });
    const svg = characterBody(c, still(), null);
    expect(svg.indexOf("part-skirtBack'")).toBeGreaterThan(-1);
    expect(svg.indexOf("part-skirtBack'")).toBeLessThan(svg.indexOf("part-legL'"));
    const caped = rigOf(
      CharacterSchema.parse({
        ...c,
        id: 'caped',
        parts: { ...c.parts, cape: sari },
        hangs: { cape: { from: 'torso', at: [100, 160], cloth: true } },
      })
    );
    expect(caped.parts.cape.z).toBeLessThan(caped.parts.skirtBack.z);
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

  it('keeps a level hem level in a stride, and a border along it whole', () => {
    const pose = still();
    pose.rot.legR = -25;
    pose.rot.legL = 25;
    // A knee-length tunic, hem on y 320, and a border of small squares along it.
    const tunic = "<path d='M 64 250 L 136 250 L 140 320 L 60 320 Z' fill='#eee'/>";
    const cells = [64, 76, 88, 100, 112, 124]
      .map((x) => `<path d='M ${x} 306 L ${x + 8} 306 L ${x + 8} 314 L ${x} 314 Z' fill='#abc'/>`)
      .join('');
    const v = drapeSkirt(tunic + cells, rig, pose)
      .match(/-?\d+(\.\d+)?/g)!
      .map(Number);
    // Carried along by the legs, not tipped with the thighs: each corner lifts only as far as
    // the leg itself rises at that height (turned about the hip, they rose 15 units).
    expect(Math.abs(v[5] - 320)).toBeLessThan(6);
    expect(Math.abs(v[7] - 320)).toBeLessThan(6);
    // The cloth spreads as the legs part, but each square stays a square spread with it, its
    // top as wide as its bottom: not torn into a wedge between rows of the cloth.
    for (let i = 0; i < 6; i++) {
      const c = v.slice(8 + 8 * i, 16 + 8 * i);
      expect(Math.abs(c[2] - c[0] - (c[4] - c[6]))).toBeLessThan(2.5);
      expect(Math.abs(c[6] - c[0])).toBeLessThan(6);
    }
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

  it('rides up on a shin kicked up behind (a run), the hem rising from the leg ahead', () => {
    const stride = still();
    stride.rot.legR = -25;
    stride.rot.legL = 20;
    const kicked = { ...stride, bend: { legL: 70 } }; // the shin about level behind
    for (const layer of ['sheet', 'outside', 'inside'] as const) {
      const plain = corners(drapeSkirt(sari, rig, stride, layer));
      const c = corners(drapeSkirt(sari, rig, kicked, layer));
      // Its back lifts with the shin and goes back with it, lined or not: held at the ankles,
      // the shin came out through the cloth at the knee.
      expect(c.hemBack[1]).toBeLessThan(plain.hemBack[1] - 40);
      expect(c.hemBack[0]).toBeLessThan(60 - 40);
      // The front stays down over the leg ahead, so the hem slants up to the back.
      expect(c.hemFront[1] - c.hemBack[1]).toBeGreaterThan(40);
      expect(Math.abs(c.hemFront[0] - plain.hemFront[0])).toBeLessThan(1);
    }
    // A walk's back knee, bent a little, keeps the hem as it was.
    const walk = { ...stride, bend: { legL: 15 } };
    const w = corners(drapeSkirt(sari, rig, walk, 'outside'));
    const plain = corners(drapeSkirt(sari, rig, stride, 'outside'));
    expect(Math.abs(w.hemBack[0] - plain.hemBack[0])).toBeLessThan(8);
    expect(Math.abs(w.hemBack[1] - plain.hemBack[1])).toBeLessThan(5);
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
