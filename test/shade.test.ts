import { describe, expect, it } from 'vitest';
import { characterBody } from '../src/engine/actor.js';
import { emptyPose } from '../src/engine/motion.js';
import { DAYLIGHT } from '../src/engine/shade.js';
import { rasterizePixels } from '../src/render/raster.js';
import { CharacterSchema } from '../src/engine/types.js';
import { LIBRARY } from '../src/library/index.js';

const blob = CharacterSchema.parse({
  id: 'x',
  name: 'X',
  rig: 'simple',
  parts: {
    body: `<circle cx='100' cy='120' r='60' fill='#c84'/><path d='M70 110 L90 112' stroke='#2e2633' stroke-width='3' fill='none'/>`,
    eyes: `<circle cx='120' cy='100' r='8' fill='#fff'/>`,
  },
});

/** The nudge of each shade mask's lit copy, in the part's frame (a limb's as well). */
const nudges = (svg: string) =>
  [
    ...svg.matchAll(
      /<mask id='tk-shade-[^'-]+'[^>]*><rect[^>]*\/>(?:<mask id='[^']+-x'.*?<\/mask><g mask='[^']+'>)?<g transform='translate\(([-\d.]+) ([-\d.]+)\)'>/g
    ),
  ].map((m) => [Number(m[1]), Number(m[2])]);

describe('shading', () => {
  it('shades each solid part away from the light, and leaves the face and line work alone', () => {
    const svg = characterBody(blob, emptyPose());
    const [[x, y]] = nudges(svg);
    // The lit copy moves toward the light (up and left by day), so the shade is down and right.
    expect(x).toBeLessThan(0);
    expect(y).toBeLessThan(0);
    // One mask: the body. The eyes are face, the stroke is line work.
    expect(nudges(svg)).toHaveLength(1);
    expect(svg.match(/<mask id='tk-shade-[^']+'.*?<\/mask>/)![0]).not.toContain('M70 110');
  });

  it('keeps the light in the world when the actor is mirrored or a part turns', () => {
    const [[right]] = nudges(characterBody(blob, emptyPose(), DAYLIGHT, 1));
    const [[left]] = nudges(characterBody(blob, emptyPose(), DAYLIGHT, -1));
    expect(left).toBeCloseTo(-right);
    // A body turned upside down (a spin) has its light from below in its own frame.
    const spun = { ...emptyPose(), spin: 180 };
    const [[, y]] = nudges(characterBody(blob, spun));
    expect(y).toBeGreaterThan(0);
  });

  it('lights no bump on a limb from the wide shoe at its end', () => {
    const leg = CharacterSchema.parse({
      id: 'l',
      name: 'L',
      parts: {
        torso: `<rect x='0' y='0' width='1' height='1' fill='#fff' opacity='0'/>`,
        legR: `<path d='M114 274 L114 380' stroke='#c84' stroke-width='18' stroke-linecap='round' fill='none'/><rect x='94' y='378' width='60' height='22' fill='#c84'/>`,
      },
      outline: false,
    });
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='800' height='1600' viewBox='0 0 200 400'><rect width='200' height='400' fill='#fff'/>${characterBody(leg, emptyPose())}</svg>`;
    const { pixels, width } = rasterizePixels(svg);
    const at = (x: number, y: number) => pixels[(y * 4 * width + x * 4) * 4];
    // Down the far side of the shin, just above the shoe, as dark as up by the hip: the
    // shoe, nudged toward the light, would otherwise lay its lit copy over the shin.
    expect(at(120, 368)).toBe(at(120, 300));
    expect(at(120, 300)).toBeLessThan(at(108, 300));
  });

  it("carries a limb's own ink round the outside of a bent knee", () => {
    // Inked in the art, not by the engine; a corner of the drawing on the knee's line.
    const shape = `d='M104 274 L124 274 L124 330 L124 390 L104 390 L104 330 Z'`;
    const leg = CharacterSchema.parse({
      id: 'l',
      name: 'L',
      parts: {
        torso: `<rect x='0' y='0' width='1' height='1' fill='#fff' opacity='0'/>`,
        legR: `<path ${shape} fill='#222' stroke='#222' stroke-width='4'/><path ${shape} fill='#c84'/>`,
      },
      bends: { legR: [114, 330] },
      outline: false,
      shade: false,
    });
    const pose = emptyPose();
    pose.bend.legR = 90;
    const body = characterBody(leg, pose);
    // The bent leg is drawn across a little at the hip.
    const dx = Number(body.match(/part-legR' transform='translate\(([-\d.]+) 0\)'/)?.[1] ?? 0);
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='800' height='1600' viewBox='0 0 200 400'><rect width='200' height='400' fill='#fff'/>${body}</svg>`;
    const { pixels, width } = rasterizePixels(svg);
    // Red, `r` units from the knee toward `deg` (as `rotate` turns): the shin turns to the
    // left, so the outside of the knee is down and to the right.
    const red = (deg: number, r: number) => {
      const x = Math.round(4 * (114 + dx + r * Math.cos((deg * Math.PI) / 180)));
      const y = Math.round(4 * (330 + r * Math.sin((deg * Math.PI) / 180)));
      return pixels[(y * width + x) * 4];
    };
    for (const deg of [15, 45, 75]) {
      expect(red(deg, 7)).toBe(0xcc);
      expect(red(deg, 11)).toBeLessThan(0x40);
      expect(red(deg, 14)).toBe(0xff);
    }
  });

  it('can be turned off, and draws nothing with no light', () => {
    expect(characterBody({ ...blob, shade: false }, emptyPose())).not.toContain('tk-shade-');
    expect(characterBody(blob, emptyPose(), null)).not.toContain('tk-shade-');
  });

  it("shades a quadruped's head and body as one shape", () => {
    const cat = LIBRARY.characters.cat;
    const svg = characterBody(cat, emptyPose());
    const head = svg.split("class='part-head'")[1];
    const mask = head.match(/<mask id='tk-shade-[^']+'.*?<\/mask>/)![0];
    // The body's silhouette, carried into the head's frame, is in the head's mask.
    expect(mask).toContain("<g transform='rotate(");
  });
});

describe('bent limbs', () => {
  const cat = LIBRARY.characters.cat;
  const bent = (deg: number) => {
    const pose = emptyPose();
    pose.bend.legFR = deg;
    return characterBody(cat, pose).split("class='part-legFR'")[1].split("class='part-")[0];
  };
  /** The content of one clipped half, by its clip id suffix. */
  const half = (svg: string, key: string) =>
    svg.split(`clip-path='url(#tk-bend-cat-legFR-${key})'>`)[1].split('</g>')[0];
  const whole = (deg: number) => {
    const pose = emptyPose();
    pose.bend.legFR = deg;
    return characterBody(cat, pose);
  };

  it('keeps the paw out of the upper half, so no sliver of it shows by the knee', () => {
    const svg = whole(50);
    expect(half(svg, 'uf')).not.toContain('<ellipse');
    expect(half(svg, 'lf')).toContain('<ellipse');
    // Nor the paw's outline in the upper outline half.
    expect(half(svg, 'ul')).not.toContain('<ellipse');
  });

  it("bends a near leg's outline with it, drawn under the body it grows out of", () => {
    const svg = whole(50);
    const line = svg.indexOf("class='part-legFR-line'");
    expect(line).toBeGreaterThan(-1);
    expect(line).toBeLessThan(svg.indexOf("class='part-body'"));
    // The outline halves sit in the line group, the fills in the leg's own.
    expect(svg.slice(line, svg.indexOf("class='part-body'"))).toContain('tk-bend-cat-legFR-ll');
    expect(bent(50)).not.toContain('tk-bend-cat-legFR-ul');
  });

  it('shades the lower half as it lies, turned by the bend', () => {
    // One shade mask per copy; the lower half's light is turned 60° round from the upper's.
    const all = nudges(bent(60));
    const [[ux, uy], [lx, ly]] = [all[0], all[all.length - 1]];
    const angle = (x: number, y: number) => (Math.atan2(y, x) * 180) / Math.PI;
    expect(Math.abs(angle(ux, uy) - angle(lx, ly) - 60)).toBeLessThan(0.5);
  });
});
