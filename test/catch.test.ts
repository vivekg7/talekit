import { describe, expect, it } from 'vitest';
import { poseFor, renderActor, SWING_TIME, tipPoint } from '../src/engine/actor.js';
import { rigOf } from '../src/engine/rigs.js';
import { rasterizePixels } from '../src/render/raster.js';
import { applySprings } from '../src/engine/springs.js';
import { resolveFrame, type ActorState } from '../src/engine/timeline.js';
import { ActionSchema, CharacterSchema, ShotSchema, type Project } from '../src/engine/types.js';
import { shotFindings } from '../src/engine/world.js';
import { LIBRARY } from '../src/library/index.js';
import { validateShot } from '../src/project/validate.js';
import { sightFindings } from '../src/project/sight.js';
import { characterSheetSvg } from '../src/render/sheets.js';

function project(actions: unknown[], duration = 6): Project {
  const shot = ShotSchema.parse({
    id: 's',
    scene: 'park',
    duration,
    cast: { dog: { at: { x: 400, y: 650 }, facing: 'right' }, kid: { at: { x: 900, y: 640 } } },
    actions,
  });
  return {
    meta: { title: 't', width: 1280, height: 720, fps: 24, font: 'sans-serif' },
    characters: { dog: LIBRARY.characters.dog, kid: LIBRARY.characters.kid },
    scenes: { park: LIBRARY.scenes.park },
    shots: [shot],
  };
}

const at = (p: Project, id: string, t: number): ActorState =>
  resolveFrame(p, p.shots[0], t).actors.find((a) => a.id === id)!;
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);
/** The dog's tail tip as drawn at t, springs and all. */
function tip(p: Project, t: number) {
  const dog = at(p, 'dog', t);
  const pose = poseFor(dog, t);
  applySprings(p, p.shots[0], dog, pose, t);
  return tipPoint(dog, pose, 'tail')!;
}

// Where the tail tip hangs at rest, a little lower and back: a crack in the floor.
const rest = tip(project([]), 0);
const crack = { x: Math.round(rest.x - 12), y: Math.round(rest.y + 14) };

describe('a part caught at a point', () => {
  it('keeps its tip there while the body moves', () => {
    const p = project([
      { t: 0.5, actor: 'dog', catch: 'tail', to: crack },
      { t: 1, actor: 'dog', do: 'move', to: { x: 412, y: 650 }, duration: 1 },
      { t: 2.5, actor: 'dog', do: 'tremble' },
    ]);
    for (const t of [1, 1.4, 1.8, 2.2, 2.8, 3]) expect(dist(tip(p, t), crack)).toBeLessThan(1.5);
    // Before it is caught it hangs where it did.
    expect(dist(tip(p, 0.2), rest)).toBeLessThan(1.5);
  });

  it('springs stop swinging it while caught', () => {
    const p = project([
      { t: 0, actor: 'dog', catch: 'tail', to: crack },
      { t: 0.5, actor: 'dog', do: 'move', to: { x: 425, y: 650 }, duration: 0.4 },
    ]);
    const dog = at(p, 'dog', 1);
    const pose = poseFor(dog, 1);
    const before = JSON.stringify(pose.curl?.tail);
    applySprings(p, p.shots[0], dog, pose, 1);
    expect(JSON.stringify(pose.curl?.tail)).toBe(before);
  });

  it("follows an actor's mark as it moves", () => {
    const p = project([
      { t: 0, actor: 'dog', catch: 'tail', to: 'kid' },
      { t: 0, actor: 'kid', set: { at: { x: rest.x + 20, y: 640 } } },
    ]);
    const dog = at(p, 'dog', 1);
    const kid = at(p, 'kid', 1);
    expect(dog.caught?.[0].x).toBeCloseTo(kid.x, 0);
  });

  it('let go, it swings back on its spring and comes to rest', () => {
    const p = project([
      { t: 0, actor: 'dog', catch: 'tail', to: crack },
      { t: 2, actor: 'dog', catch: false },
    ]);
    // No jump at the letting go: it starts from where the catch held it.
    expect(dist(tip(p, 2.001), tip(p, 1.999))).toBeLessThan(2);
    const swing = [2.1, 2.2, 2.3, 2.4].map((t) => dist(tip(p, t), rest));
    expect(Math.max(...swing)).toBeGreaterThan(3);
    const after = 2 + SWING_TIME + 0.1;
    expect(dist(tip(p, after), tip(project([]), after))).toBeLessThan(1.5);
  });

  it('out of reach it points straight at the point, and the world check says so', () => {
    const far = { x: rest.x - 300, y: rest.y };
    const p = project([{ t: 0, actor: 'dog', catch: 'tail', to: far }]);
    const dog = at(p, 'dog', 1);
    const pose = poseFor(dog, 1);
    const end = tipPoint(dog, pose, 'tail')!;
    expect(end.x).toBeLessThan(rest.x - 5);
    // Straight from where it leaves the body toward the point, which is level with the tip.
    expect(Math.abs(end.y - far.y)).toBeLessThan(40);
    const found = shotFindings(p, p.shots[0]).filter((f) => f.code === 'contact.catch');
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('short');
    const near = project([{ t: 0, actor: 'dog', catch: 'tail', to: crack }]);
    expect(shotFindings(near, near.shots[0]).filter((f) => f.code === 'contact.catch')).toEqual([]);
  });

  it('caught right by its root, the world check says it folds up', () => {
    const knot = { x: Math.round(rest.x + 10), y: Math.round(rest.y + 30) };
    const p = project([{ t: 0, actor: 'dog', catch: 'tail', to: knot }]);
    const found = shotFindings(p, p.shots[0]).filter((f) => f.code === 'contact.catch');
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('folds up');
  });

  it('out of sight behind what is in front of it, the sight check says so', () => {
    const p = project([{ t: 0, actor: 'dog', catch: 'tail', to: crack }]);
    expect(sightFindings(p, p.shots[0]).filter((f) => f.code === 'sight.caught')).toEqual([]);
    const hedge = `<rect x='${rest.x - 60}' y='${rest.y - 60}' width='120' height='140' fill='#4a5a3a'/>`;
    p.scenes.park = { ...p.scenes.park, foreground: hedge };
    const found = sightFindings(p, p.shots[0]).filter((f) => f.code === 'sight.caught');
    expect(found.map((f) => f.actors[0])).toEqual(['dog']);
  });
});

describe('a tail drawn looping back on itself', () => {
  // Down behind the legs, up the back and curled over at the top, its joints listed along it.
  const line: [number, number][] = [
    [86, 266],
    [67, 316],
    [36, 346],
    [14, 300],
    [11, 230],
    [17, 173],
    [30, 145],
    [45, 138],
    [52, 146],
  ];
  const side = (k: number) =>
    line.map(([x, y], i) => {
      const [ax, ay] = line[Math.max(0, i - 1)];
      const [bx, by] = line[Math.min(line.length - 1, i + 1)];
      const len = Math.hypot(bx - ax, by - ay);
      return `${(x + (k * (ay - by)) / len).toFixed(1)} ${(y + (k * (bx - ax)) / len).toFixed(1)}`;
    });
  const tail = `<path d='M${side(5).join(' L')} L${side(-5).reverse().join(' L')} Z' fill='saddlebrown'/>`;
  const monkey = CharacterSchema.parse({
    ...LIBRARY.characters.kid,
    id: 'monkey',
    parts: { ...LIBRARY.characters.kid.parts, tail },
    hangs: { tail: { from: 'torso', at: [88, 266] } },
    springs: ['tail'],
    chains: {
      tail: [
        [66.8, 316.4],
        [24.2, 340.8],
        [9.9, 285.6],
        [11.5, 227.5],
        [17.1, 173.1],
      ],
    },
  });
  const shot = (actions: unknown[]): Project => ({
    meta: { title: 't', width: 1280, height: 720, fps: 24, font: 'sans-serif' },
    characters: { monkey },
    scenes: { park: LIBRARY.scenes.park },
    shots: [
      ShotSchema.parse({
        id: 's',
        scene: 'park',
        duration: 3,
        cast: { monkey: { at: { x: 600, y: 650 }, facing: 'right' } },
        actions,
      }),
    ],
  });
  /** How much of the drawn monkey covers a 9 px square at p, 0..1. */
  const drawnAt = (p: Project, t: number, spot: { x: number; y: number }) => {
    const m = at(p, 'monkey', t);
    const pose = poseFor(m, t);
    applySprings(p, p.shots[0], m, pose, t);
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='1280' height='720'>${renderActor(m, t, pose)}</svg>`;
    const { pixels, width } = rasterizePixels(svg);
    let hit = 0;
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++)
        if (pixels[((Math.round(spot.y) + dy) * width + Math.round(spot.x) + dx) * 4 + 3] > 128)
          hit++;
    return hit / 81;
  };

  it('is cut by which stretch each point is nearest, not by cuts that cross the loop', () => {
    expect(rigOf(monkey).links?.tail?.loop).toBeDefined();
    expect(rigOf(LIBRARY.characters.dog).links?.tail?.loop).toBeUndefined();
  });

  it('is drawn with its tip where the catch holds it', () => {
    const rest = at(shot([]), 'monkey', 1);
    const tipAt = tipPoint(rest, poseFor(rest, 1), 'tail')!;
    for (const to of [
      { x: Math.round(tipAt.x - 30), y: Math.round(tipAt.y + 70) },
      { x: Math.round(tipAt.x - 60), y: Math.round(tipAt.y + 20) },
    ]) {
      const p = shot([{ t: 0, actor: 'monkey', catch: 'tail', to }]);
      const m = at(p, 'monkey', 1);
      expect(dist(tipPoint(m, poseFor(m, 1), 'tail')!, to)).toBeLessThan(2);
      expect(drawnAt(shot([]), 1, to)).toBe(0);
      expect(drawnAt(p, 1, to)).toBeGreaterThan(0.3);
    }
  });
});

describe('catch: format and checks', () => {
  it('needs to, and no do in the same action', () => {
    expect(ActionSchema.safeParse({ t: 0, actor: 'dog', catch: 'tail' }).success).toBe(false);
    expect(
      ActionSchema.safeParse({ t: 0, actor: 'dog', catch: 'tail', to: crack, do: 'nod' }).success
    ).toBe(false);
    expect(ActionSchema.safeParse({ t: 0, actor: 'dog', catch: false }).success).toBe(true);
  });

  it('names a part with a pivot, and a let-go follows a catch', () => {
    const p = project([
      { t: 0, actor: 'dog', catch: 'wing', to: crack },
      { t: 0, actor: 'kid', catch: false },
      { t: 0, actor: 'dog', catch: 'tail', to: 'kid' },
    ]);
    const msgs = validateShot(p.shots[0], p).map((m) => `${m.level}: ${m.message}`);
    expect(msgs.some((m) => m.startsWith("error: catch: 'dog' has no part 'wing'"))).toBe(true);
    expect(msgs.some((m) => m.startsWith('warning: catch false'))).toBe(true);
    expect(msgs.some((m) => m.includes("unknown position 'kid'"))).toBe(false);
  });

  it('shows on the pose sheet', () => {
    expect(characterSheetSvg(LIBRARY.characters.dog)).toContain('>tail: caught<');
  });
});
