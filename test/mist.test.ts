import { describe, expect, it } from 'vitest';
import { composeFrame } from '../src/engine/compose.js';
import { effectLayer, effectsSvg } from '../src/engine/effects.js';
import { EffectSchema, SceneSchema, ShotSchema, type Project } from '../src/engine/types.js';
import { LIBRARY } from '../src/library/index.js';
import { rasterize } from '../src/render/raster.js';

/** A spirit's mist rising from the floor at (600, 600) to a roof hole at (640, 100). */
const mist = (extra: Record<string, unknown> = {}) =>
  EffectSchema.parse({
    kind: 'mist',
    points: [
      [600, 600],
      [560, 420],
      [660, 260],
      [640, 100],
    ],
    start: 1,
    duration: 4,
    width: 120,
    ...extra,
  });
const svg = (t: number, e = mist()) => effectsSvg([e], 'over', t, 0, 1280, 720);
/** The highest point any strand reaches (the smallest y). */
const top = (s: string) =>
  Math.min(
    ...[...s.matchAll(/d='M([^']*)'/g)].flatMap((m) =>
      m[1].split(' L').map((p) => Number(p.split(' ')[1]))
    )
  );
/** How much there is of it: the opacities of all its shapes added up. */
const amount = (s: string) =>
  [...s.matchAll(/fill-opacity='([\d.]+)'/g)].reduce((a, m) => a + Number(m[1]), 0);

function project(shot: Record<string, unknown>): Project {
  const park = SceneSchema.parse(LIBRARY.scenes.park);
  return {
    meta: { title: 't', width: 1280, height: 720, fps: 24, font: 'sans-serif' },
    characters: { kid: LIBRARY.characters.kid },
    scenes: {
      park: {
        ...park,
        foreground: `<rect id='beam' x='0' y='90' width='1280' height='30' fill='#222'/>`,
        effects: [mist()],
      },
    },
    shots: [
      ShotSchema.parse({
        id: 'a',
        scene: 'park',
        duration: 6,
        cast: { kid: { at: 'center' } },
        ...shot,
      }),
    ],
  };
}

describe('mist effect', () => {
  it('needs a path and nothing else to place it', () => {
    expect(EffectSchema.safeParse({ kind: 'mist' }).success).toBe(false);
    expect(effectLayer(mist())).toBe('over');
    expect(effectLayer(mist({ layer: 'stage' }))).toBe('stage');
  });
  it('rises along its path from start, then thins away once it has reached the end', () => {
    expect(svg(0.9)).toBe('');
    expect(top(svg(2))).toBeGreaterThan(top(svg(3.5)));
    expect(top(svg(4.6))).toBeLessThan(200);
    expect(amount(svg(6.6))).toBeLessThan(amount(svg(4.5)) / 2);
    expect(svg(1 + 4 * 1.6 + 0.01)).toBe('');
  });
  it('draws each frame the same every time, soft and glowing', () => {
    expect(svg(3)).toBe(svg(3));
    expect(svg(3)).toContain('feGaussianBlur');
    expect(svg(3)).not.toMatch(/ opacity=/);
  });
  it('goes over the cast and under the foreground, so roof beams cover it', () => {
    const frame = composeFrame(project({}), project({}).shots[0], 4);
    const at = (s: string) => frame.indexOf(s);
    expect(at("class='mist'")).toBeGreaterThan(at("class='actor"));
    expect(at("class='mist'")).toBeLessThan(at("class='foreground'"));
  });
  it("lets a shot add its own to the scene's, for that shot only", () => {
    const p = project({});
    p.scenes.park = { ...p.scenes.park, effects: [] };
    const own = ShotSchema.parse({ ...p.shots[0], id: 'b', effects: [mist()] });
    expect(composeFrame(p, p.shots[0], 4)).not.toContain("class='mist'");
    expect(composeFrame(p, own, 4)).toContain("class='mist'");
    expect(p.scenes.park.effects).toEqual([]);
  });
  it('renders under a close camera off to one side without resvg aborting', () => {
    const p = project({ camera: { zoom: 3.2, x: 150, y: 600 } });
    expect(rasterize(composeFrame(p, p.shots[0], 4), 640).length).toBeGreaterThan(0);
  });
});
