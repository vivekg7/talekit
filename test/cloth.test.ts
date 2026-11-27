import { describe, expect, it } from 'vitest';
import { poseFor } from '../src/engine/actor.js';
import { bendCloth } from '../src/engine/cloth.js';
import { toRoot } from '../src/engine/gait.js';
import { emptyPose } from '../src/engine/motion.js';
import { rigOf } from '../src/engine/rigs.js';
import { applySprings, springParts } from '../src/engine/springs.js';
import { resolveFrame } from '../src/engine/timeline.js';
import { CharacterSchema, ShotSchema, type Project } from '../src/engine/types.js';
import { LIBRARY } from '../src/library/index.js';

const WOMAN = LIBRARY.characters.woman;
// The end of a dupatta down her back, tied on at the shoulder.
const KNOT: [number, number] = [70, 165];
const dupatta = CharacterSchema.parse({
  ...WOMAN,
  hangs: { ...WOMAN.hangs, dupatta: { from: 'torso', at: KNOT, cloth: true } },
  chains: { dupatta: 3 },
  parts: { ...WOMAN.parts, dupatta: "<path d='M60 158 L80 158 L86 330 L54 330 Z' fill='#c33'/>" },
});

function film(actions: unknown[], more: Record<string, unknown> = {}): Project {
  const shot = ShotSchema.parse({
    id: 's',
    scene: 'park',
    duration: 10,
    cast: { woman: { at: { x: 200, y: 640 }, facing: 'right' } },
    actions,
    ...more,
  });
  return {
    meta: { title: 't', width: 1280, height: 720, fps: 24, font: 'sans-serif' },
    characters: { woman: dupatta },
    scenes: { park: LIBRARY.scenes.park },
    shots: [shot],
  };
}

/** How far the dupatta (its links summed) and the plait are turned at t. */
function swing(p: Project, t: number) {
  const actor = resolveFrame(p, p.shots[0], t).actors[0];
  const pose = poseFor(actor, t);
  applySprings(p, p.shots[0], actor, pose, t);
  const links = pose.curl?.dupatta ?? [];
  return { cloth: links.reduce((s, v) => s + v, 0), plait: pose.rot.plait ?? 0 };
}

describe('cloth', () => {
  it('swings without being listed in springs, and hangs behind the legs and the skirt', () => {
    expect(springParts(dupatta)).toEqual(['plait', 'dupatta']);
    const rig = rigOf(dupatta);
    expect(rig.parts.dupatta.z).toBeLessThan(rig.parts.legL.z);
    // Hung in front, it lies over the torso as any hung part does.
    const front = CharacterSchema.parse({
      ...dupatta,
      hangs: { dupatta: { from: 'torso', at: KNOT, cloth: true, front: true } },
    });
    expect(rigOf(front).parts.dupatta.z).toBeGreaterThan(rigOf(front).parts.torso.z);
  });

  it('trails behind a steady walk, where a plait hangs, and settles after the stop', () => {
    const p = film([{ t: 1, actor: 'woman', do: 'walk', to: { x: 1000, y: 640 } }]);
    expect(Math.abs(swing(p, 0.8).cloth)).toBeLessThan(0.5);
    // Mid-walk, at a steady pace: facing right, the free end is turned back (positive).
    const mid = [2.4, 2.6, 2.8, 3.0].map((t) => swing(p, t));
    for (const s of mid) expect(s.cloth).toBeGreaterThan(8);
    expect(Math.max(...mid.map((s) => Math.abs(s.plait)))).toBeLessThan(6);
    // The walk ends at about 4.6 s: past the stop it swings forward, then hangs again.
    const after = [4.8, 5.0, 5.2, 5.4, 5.6].map((t) => swing(p, t).cloth);
    expect(Math.min(...after)).toBeLessThan(0);
    expect(Math.abs(swing(p, 8.5).cloth)).toBeLessThan(1.5);
  });

  it('trails a skirt behind a walk too, though it is no spring part', () => {
    const sari = "<path d='M60 250 L140 250 L140 390 L60 390 Z' fill='#c80'/>";
    const skirted = (verb: string) => {
      const p = film([{ t: 1, actor: 'woman', do: verb, to: { x: 1200, y: 640 } }]);
      p.characters.woman = CharacterSchema.parse({
        ...dupatta,
        parts: { ...dupatta.parts, skirt: sari },
      });
      return (t: number) => {
        const actor = resolveFrame(p, p.shots[0], t).actors[0];
        const pose = poseFor(actor, t);
        applySprings(p, p.shots[0], actor, pose, t);
        return {
          skirt: pose.rot.skirt ?? 0,
          cape: (pose.curl?.dupatta ?? []).reduce((s, v) => s + v, 0),
        };
      };
    };
    const walk = skirted('walk');
    expect(springParts(dupatta)).not.toContain('skirt');
    expect(Math.abs(walk(0.8).skirt)).toBeLessThan(0.5);
    // Held round the legs, it leans a little behind a walk, far less than cloth hung free.
    const walking = [2.4, 2.6, 2.8, 3.0].map(walk);
    for (const s of walking) {
      expect(s.skirt).toBeGreaterThan(2);
      expect(s.skirt).toBeLessThan(7);
      expect(s.skirt).toBeLessThan(s.cape / 2);
    }
    expect(Math.abs(walk(8.5).skirt)).toBeLessThan(1.5);
    // Drag goes with the square of the speed: a run, about twice as fast, trails it about
    // four times as far, still short of the legs stopping it.
    const run = skirted('run');
    const running = [1.8, 2.0, 2.2].map((t) => run(t).skirt);
    const lean = walking.reduce((s, w) => s + w.skirt, 0) / walking.length;
    for (const r of running) {
      expect(r).toBeGreaterThan(2.5 * lean);
      expect(r).toBeLessThan(20);
    }
  });

  it('is flung out by a turn, and settles', () => {
    const p = film([{ t: 1, actor: 'woman', set: { facing: 'left' } }]);
    expect(Math.abs(swing(p, 0.9).cloth)).toBeLessThan(0.5);
    const flung = [1.1, 1.2, 1.3, 1.4, 1.6].map((t) => Math.abs(swing(p, t).cloth));
    expect(Math.max(...flung)).toBeGreaterThan(5);
    expect(Math.abs(swing(p, 6).cloth)).toBeLessThan(1);
  });

  it('blows further in the wind than a plait', () => {
    const p = film([], { weather: { wind: 1 } });
    const s = swing(p, 0);
    // A wind to the right throws both forward (turned back on the clock), the cloth further.
    expect(s.plait).toBeLessThan(-6);
    expect(s.cloth).toBeLessThan(s.plait - 4);
  });

  it('narrows with the torso as the body turns', () => {
    const rig = rigOf(dupatta);
    const pose = { ...emptyPose(), yaw: 1 };
    const [x] = toRoot(rig, pose, 'dupatta', KNOT);
    expect(x).toBeCloseTo(100 + (KNOT[0] - 100) * 0.88, 5);
  });

  it('bends smoothly along its links, the knot staying put', () => {
    const link = rigOf(dupatta).links!.dupatta;
    const svg = "<path d='M70 160 L70 200 L70 240 L70 280 L70 328'/>";
    const bent = bendCloth(svg, link, [0, 10, 20], KNOT);
    const pts = bent.match(/-?\d+(\.\d+)?/g)!.map(Number);
    expect([pts[0], pts[1]]).toEqual([70, 160]);
    // Each step down turns further back than the one above it: one curve, no kink.
    const xs = [0, 2, 4, 6, 8].map((i) => pts[i]);
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeLessThanOrEqual(xs[i - 1] + 1e-9);
    expect(xs[4]).toBeLessThan(70 - 20);
    expect(bendCloth(svg, link, [5, 0, 0], KNOT)).toBe(svg);
  });
});
