import { describe, expect, it } from 'vitest';
import { spanAt, verticalExtent } from '../src/engine/svg.js';

describe('measuring a drawing through its groups', () => {
  // A see-through shade: the whole limb inside one opacity group.
  const faded = (inner: string) => `<g opacity='0.55'>${inner}</g>`;

  it('finds the span of shapes inside an opacity group', () => {
    const arm = `<rect x='85' y='170' width='30' height='120' fill='#000'/>`;
    expect(spanAt(faded(arm), 226, 100)).toEqual([85, 115]);
    expect(spanAt(faded(faded(arm)), 226, 100)).toEqual([85, 115]);
  });

  it('gives a group the paint its shapes inherit from it', () => {
    const line = `<g stroke='#000' stroke-width='10' fill='none'><path d='M100 170 L100 290'/></g>`;
    expect(spanAt(line, 226, 100)).toEqual([95, 105]);
  });

  it('reaches as low as the lowest shape in a group', () => {
    const legs = faded(
      `<rect x='80' y='272' width='16' height='100' fill='#000'/><circle cx='100' cy='390' r='10' fill='#000'/>`
    );
    expect(verticalExtent(legs)).toEqual([272, 400]);
  });

  it('measures a clipped group by what is in it, leaving its definitions out', () => {
    const fist =
      `<g><defs><clipPath id='k-fist'><rect x='120' y='270' width='30' height='30'/></clipPath></defs>` +
      `<g clip-path='url(#k-fist)'><rect x='85' y='170' width='30' height='120' fill='#000'/></g></g>`;
    expect(verticalExtent(fist)).toEqual([170, 290]);
    expect(spanAt(fist, 226, 100)).toEqual([85, 115]);
  });

  it('still cannot measure a group it cannot read cheaply', () => {
    const rect = `<rect x='0' y='0' width='10' height='10' fill='#000'/>`;
    expect(verticalExtent(`<g transform='translate(0 50)'>${rect}</g>`)).toBe(undefined);
    expect(verticalExtent(faded(`${rect}<path d='m0 0 l10 10'/>`))).toBe(undefined);
    expect(spanAt(`<g transform='translate(0 50)'>${rect}</g>`, 55, 5)).toBe(undefined);
  });
});
