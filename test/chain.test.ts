import { describe, expect, it } from 'vitest';
import { characterBody, keepOffFloor } from '../src/engine/actor.js';
import { linkAngles, linkFor } from '../src/engine/chain.js';
import { footPoint, parentTurn, stride, toRoot } from '../src/engine/gait.js';
import { applyVerb, basePose, emptyPose } from '../src/engine/motion.js';
import { RIGS, rigOf } from '../src/engine/rigs.js';
import { spanAt } from '../src/engine/svg.js';
import { CharacterSchema } from '../src/engine/types.js';
import { LIBRARY } from '../src/library/index.js';

const croc = () => CharacterSchema.parse(LIBRARY.characters.crocodile);

describe('chains', () => {
  it('cuts a part into links along it, the joints on its middle', () => {
    const xs = Array.from({ length: 11 }, (_, i) => 100 - 10 * i);
    const bar = `<path d='M${xs.map((x) => `${x} 90`).join(' L')} L${[...xs]
      .reverse()
      .map((x) => `${x} 110`)
      .join(' L')} Z' fill='#000'/>`;
    const link = linkFor(bar, [100, 100], 4)!;
    expect(link.joints).toHaveLength(3);
    for (const [, y] of link.joints) expect(y).toBeCloseTo(100, 0);
    expect(link.joints.map(([x]) => Math.round(x))).toEqual([75, 50, 25]);
    expect(link.shares.reduce((s, v) => s + v, 0)).toBeCloseTo(1);
    // The root takes more of a turn than the tip.
    expect(link.shares[0]).toBeGreaterThan(link.shares[3]);
    for (const r of link.radii) expect(r).toBeGreaterThan(8);
    expect(linkFor(bar, [100, 100], 1)).toBeUndefined();
  });

  it("turns a character's part about its own pivot and cuts its chains", () => {
    const c = croc();
    const rig = rigOf(c);
    expect(rig.parts.tail.pivot).toEqual(c.pivots!.tail);
    expect(rig.links?.tail.joints).toHaveLength(3);
    expect(rig.links?.head.joints).toEqual(c.chains!.head);
    // Every quadruped's tail is a chain by default.
    expect(rigOf(CharacterSchema.parse(LIBRARY.characters.lion)).links?.tail).toBeDefined();
  });

  it('bends what lies past a joint, and carries what hangs from the last link', () => {
    const rig = rigOf(croc());
    const link = rig.links!.head;
    const pose = emptyPose();
    pose.rot.head = 30;
    const angles = linkAngles(link, pose, 'head');
    expect(angles[0] + angles[1]).toBeCloseTo(30);
    const snout: [number, number] = [255, 134];
    const nape: [number, number] = [185, 142];
    const turned = toRoot(rig, pose, 'head', snout);
    // The neck turns the nape by its share only; the snout by the whole turn.
    const stiff = emptyPose();
    stiff.rot.head = 30;
    stiff.curl = { head: [0, -angles[1]] };
    expect(toRoot(rig, pose, 'head', nape)).toEqual(toRoot(rig, stiff, 'head', nape));
    expect(turned[1]).toBeGreaterThan(toRoot(rig, stiff, 'head', snout)[1]);
    // The mouth (hung from the head) goes with the snout.
    const mouth = toRoot(rig, pose, 'mouth', snout);
    expect(mouth[0]).toBeCloseTo(turned[0]);
    expect(mouth[1]).toBeCloseTo(turned[1]);
  });

  it('draws a bent chain link by link', () => {
    const c = croc();
    const pose = emptyPose();
    pose.rot.tail = 20;
    expect(characterBody(c, pose)).toContain('tk-chain-crocodile-tail');
    expect(characterBody(c, emptyPose())).not.toContain('tk-chain-');
  });

  it('keeps a lying tail off the floor', () => {
    const c = croc();
    const rig = rigOf(c);
    const pose = basePose(rig, 'idle', 0, 0);
    applyVerb(rig, pose, 'sit', 1);
    applyVerb(rig, pose, 'lie', 1);
    const tipY = () => toRoot(rig, pose, 'tail', rig.links!.tail.tip)[1];
    expect(tipY()).toBeGreaterThan(rig.height);
    keepOffFloor(rig, pose, 'tail');
    expect(tipY()).toBeLessThanOrEqual(rig.height + 0.01);
  });

  it('nods a short head to eat, and less lying down', () => {
    const rig = rigOf(croc());
    const standing = emptyPose();
    applyVerb(rig, standing, 'eat', 0.5, 0, undefined, 3);
    expect(standing.rot.head).toBeLessThan(30);
    const lying = emptyPose();
    applyVerb(rig, lying, 'lie', 1);
    const before = lying.rot.head ?? 0;
    applyVerb(rig, lying, 'eat', 0.5, 0, undefined, 3);
    expect(lying.rot.head! - before).toBeLessThan(standing.rot.head! / 2);
  });
});

describe('sprawl', () => {
  const legs = ['legFL', 'legFR', 'legBL', 'legBR'];
  // The foot's own turn on screen: 0 when it lies as drawn, flat on the floor.
  const footTurn = (
    rig: ReturnType<typeof rigOf>,
    pose: ReturnType<typeof emptyPose>,
    leg: string
  ) => parentTurn(rig, pose, leg) + (pose.rot[leg] ?? 0) + (pose.bend[leg] ?? 0);

  it("takes the character's knees, and bends the hind knee forward and the elbow back", () => {
    const c = croc();
    const rig = rigOf(c);
    expect(rig.sprawl).toBe(true);
    expect(rig.bends.legBR).toEqual(c.bends!.legBR);
    expect(rig.parts.legBR.pivot).toEqual(c.pivots!.legBR);
    expect(rig.hocks).toEqual(['legFL', 'legFR']);
    // Other animals keep the rig's.
    const lion = rigOf(CharacterSchema.parse(LIBRARY.characters.lion));
    expect(lion.sprawl).toBeUndefined();
    expect(lion.hocks).toEqual(['legBL', 'legBR']);
  });

  it('lies down by letting the belly down level, the feet flat where they stand', () => {
    const rig = rigOf(croc());
    const pose = basePose(rig, 'idle', 0, 0);
    applyVerb(rig, pose, 'sit', 1);
    applyVerb(rig, pose, 'lie', 1);
    expect(pose.rot.body ?? 0).toBe(0);
    expect(pose.off.body[1]).toBeCloseTo(rig.height - rig.belly!);
    for (const leg of legs) {
      expect(footPoint(rig, pose, leg)[1]).toBeCloseTo(rig.height, 1);
      expect(footTurn(rig, pose, leg)).toBeCloseTo(0, 5);
    }
  });

  it('walks with the feet flat, the planted ones on the floor', () => {
    const rig = rigOf(croc());
    for (const t of [0.05, 0.2, 0.35, 0.5]) {
      const pose = emptyPose();
      stride(rig, pose, 'walk', t);
      for (const leg of legs) expect(footTurn(rig, pose, leg)).toBeCloseTo(0, 5);
      const lowest = Math.max(...legs.map((leg) => footPoint(rig, pose, leg)[1]));
      expect(lowest).toBeCloseTo(rig.height, 1);
    }
  });
});

describe('elbows', () => {
  // A filled arm from the shoulder (sx, 170) to the hand (hx, 288), w wide.
  const arm = (sx: number, hx: number, w: number) => {
    const dx = hx - sx;
    const len = Math.hypot(dx, 118);
    const [nx, ny] = [(-118 / len) * (w / 2), (dx / len) * (w / 2)];
    const p = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
    return (
      `<path d='M${p(sx + nx, 170 + ny)} L${p(hx + nx, 288 + ny)} ` +
      `L${p(hx - nx, 288 - ny)} L${p(sx - nx, 170 - ny)} Z' fill='{skin}'/>`
    );
  };
  const withArms = (armL: string, armR: string) => {
    const kid = structuredClone(LIBRARY.characters.kid) as any;
    kid.parts = { ...kid.parts, armL, armR };
    return CharacterSchema.parse(kid);
  };

  it("finds a drawing's span across a line", () => {
    expect(spanAt(arm(100, 100, 30), 226, 100)).toEqual([85, 115]);
    expect(spanAt(`<circle cx='50' cy='50' r='10' fill='#000'/>`, 50, 0)).toEqual([40, 60]);
    // A corner on the line counts once, not as an edge paired with itself.
    expect(spanAt(`<path d='M0 0 L20 0 L20 40 L0 40 L-4 20 Z' fill='#000'/>`, 20, 10)).toEqual([
      -4, 20,
    ]);
    expect(spanAt(`<path d='M0 0 L10 0' stroke='#000' stroke-width='4' fill='none'/>`, 50, 0)).toBe(
      undefined
    );
  });

  it('bends a wide arm about the middle of it as drawn', () => {
    // A strongman's arms reach out past the rig's elbows (73 and 127 at y 226).
    const rig = rigOf(withArms(arm(76, 56, 30), arm(124, 144, 30)));
    expect(rig.bends.armL[0]).toBeCloseTo(76 - (20 * 56) / 118, 0);
    expect(rig.bends.armR[0]).toBeCloseTo(124 + (20 * 56) / 118, 0);
    expect(rig.bends.armL[1]).toBe(226);
    // The knees stay where the rig has them: the walk measures the leg from there.
    expect(rig.bends.legL).toEqual(RIGS.humanoid.bends.legL);
  });

  it('leaves an elbow a character places itself', () => {
    const c = withArms(arm(76, 56, 30), arm(124, 144, 30));
    const rig = rigOf({ ...c, bends: { armL: [70, 230] } });
    expect(rig.bends.armL).toEqual([70, 230]);
  });
});
