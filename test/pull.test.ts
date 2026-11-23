import { describe, expect, it } from 'vitest';
import { holdPoint, poseFor } from '../src/engine/actor.js';
import { applyVerb, emptyPose, pullBeats, pullFree } from '../src/engine/motion.js';
import { rigOf } from '../src/engine/rigs.js';
import { attachTime, holderAt, resolveFrame, type ActorState } from '../src/engine/timeline.js';
import { ActionSchema, CharacterSchema, ShotSchema, type Project } from '../src/engine/types.js';
import { shotFindings } from '../src/engine/world.js';
import { LIBRARY } from '../src/library/index.js';
import { validateShot } from '../src/project/validate.js';
import { characterSheetSvg } from '../src/render/sheets.js';

const WEDGE = CharacterSchema.parse({
  id: 'wedge',
  name: 'Wedge',
  rig: 'simple',
  height: 60,
  grip: [100, 70],
  parts: { body: `<path d='M82 50 L118 50 L104 200 L96 200 Z' fill='peru'/>` },
});

function project(cast: Record<string, unknown>, actions: unknown[]): Project {
  const shot = ShotSchema.parse({ id: 's', scene: 'park', duration: 6, cast, actions });
  return {
    meta: { title: 't', width: 1280, height: 720, fps: 24, font: 'sans-serif' },
    characters: {
      kid: LIBRARY.characters.kid,
      grownup: LIBRARY.characters.grownup,
      dog: LIBRARY.characters.dog,
      wedge: WEDGE,
    },
    scenes: { park: LIBRARY.scenes.park },
    shots: [shot],
  };
}

const at = (p: Project, id: string, t: number): ActorState =>
  resolveFrame(p, p.shots[0], t).actors.find((a) => a.id === id)!;
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

/** The moment of hardest haul in the pull's `j`th jerk (0-based), seconds into it. */
function peak(span: number, count: number, j: number): number {
  let best = 0;
  let most = -1;
  for (let u = 0; u <= 1; u += 0.001) {
    const into = Math.floor(count * u);
    const { haul } = pullBeats(u, span, count);
    if (haul > most && Math.abs(into - j) <= 1) {
      // Only within the jerk asked for: between the neighbouring troughs.
      const lo = (j - 0.5) / count;
      if (u >= lo) [best, most] = [u, haul];
    }
  }
  return best * span;
}

describe('pull: the jerks', () => {
  it('jerks count times, starting and ending at rest', () => {
    for (const count of [1, 3, 5]) {
      let peaks = 0;
      let last = 0;
      let rising = false;
      for (let u = 0; u <= 1; u += 0.002) {
        const { haul } = pullBeats(u, 3, count);
        if (haul < last && rising) peaks++;
        rising = haul > last;
        last = haul;
      }
      expect(peaks).toBe(count);
      expect(pullBeats(0, 3, count).k).toBe(0);
      expect(pullBeats(1, 3, count).k).toBeCloseTo(0, 5);
    }
  });

  it('a freed thing comes loose at the top of the last jerk, then the stagger runs to the end', () => {
    const free = pullFree(3, 3);
    expect(pullBeats(free - 0.01, 3, 3, true).haul).toBeGreaterThan(0.9);
    expect(pullBeats(free + 0.01, 3, 3, true).stagger).toBeGreaterThan(0);
    expect(pullBeats(1, 3, 3, true).k).toBeCloseTo(0, 5);
  });
});

describe('pull at someone: a chain of pullers', () => {
  // The grown-up hauls the kid from behind by the waist; both face right.
  const chain = () =>
    project(
      {
        kid: { at: { x: 640, y: 640 }, facing: 'right' },
        grownup: { at: { x: 560, y: 642 }, facing: 'right' },
      },
      [{ t: 1, actor: 'grownup', do: 'pull', to: 'kid', duration: 3, count: 3 }]
    );

  it("both hands are on the other's waist through the jerks", () => {
    const p = chain();
    for (const t of [2, 2.5, 3]) {
      const g = at(p, 'grownup', t);
      const k = at(p, 'kid', t);
      const pose = poseFor(g, t);
      const near = holdPoint(g, pose);
      const far = holdPoint(g, pose, true);
      const tall = k.character.height * k.scale;
      // Waist height: a little under halfway up the kid.
      expect(k.y - near.y).toBeGreaterThan(0.3 * tall);
      expect(k.y - near.y).toBeLessThan(0.55 * tall);
      expect(Math.abs(near.x - k.x)).toBeLessThan(0.2 * tall);
      expect(dist(near, far)).toBeLessThan(0.15 * tall);
    }
  });

  it('leans back from the hips and is pulled toward on each jerk', () => {
    const p = chain();
    const t = 1 + peak(3, 3, 1);
    const g = at(p, 'grownup', t);
    expect(poseFor(g, t).rot.torso).toBeLessThan(-10);
    const k = at(p, 'kid', t);
    expect(k.tug?.k).toBeGreaterThan(0.3);
    // Toward the puller, who is behind (on the left).
    expect(k.tug!.x).toBeLessThan(0);
    expect(poseFor(k, t).rot.torso).toBeLessThan(0);
    expect(at(p, 'kid', 0.5).tug).toBeUndefined();
  });

  it('is deterministic', () => {
    const a = poseFor(at(chain(), 'grownup', 2.3), 2.3);
    const b = poseFor(at(chain(), 'grownup', 2.3), 2.3);
    expect(a).toEqual(b);
  });
});

describe('pull a prop free', () => {
  const free = (sat = false) =>
    project(
      {
        kid: { at: { x: 615, y: 640 }, facing: 'right' },
        wedge: { at: { x: 660, y: 640 } },
      },
      [
        ...(sat ? [{ t: 0, actor: 'kid', do: 'sit', duration: 0.05 }] : []),
        { t: 1, actor: 'wedge', attach: 'kid', do: 'pull', duration: 3, count: 3 },
      ]
    );

  it('comes into the hand on the last jerk, and the puller staggers back', () => {
    const p = free();
    const a = p.shots[0].actions.find((x) => x.do === 'pull')!;
    const loose = attachTime(a);
    expect(loose).toBeCloseTo(1 + 3 * pullFree(3, 3), 5);
    expect(holderAt(p.shots[0], 'wedge', loose - 0.01)).toBeUndefined();
    expect(holderAt(p.shots[0], 'wedge', loose + 0.01)).toBe('kid');
    const before = at(p, 'kid', loose - 0.01);
    const after = at(p, 'kid', 4.5);
    expect(after.x).toBeLessThan(before.x - 15);
    // In the hand, not left on the floor.
    const w = at(p, 'wedge', 4.5);
    expect(w.heldBy).toBe('kid');
  });

  it('the hands are on the grip until it comes loose', () => {
    const p = free();
    const t = 1 + peak(3, 3, 1);
    const kid = at(p, 'kid', t);
    const hand = holdPoint(kid, poseFor(kid, t));
    const w = at(p, 'wedge', t);
    const grip = { x: w.x, y: w.y - (130 / 200) * 60 };
    expect(dist(hand, grip)).toBeLessThan(10);
    expect(shotFindings(p, p.shots[0]).filter((f) => f.code === 'contact.reach')).toEqual([]);
  });

  it('sat, it rocks back on the seat instead of stepping', () => {
    const p = free(true);
    expect(at(p, 'kid', 4.5).x).toBeCloseTo(at(p, 'kid', 0.5).x, 5);
  });

  it('the world check sees the puller stood out of reach', () => {
    const p = project(
      { kid: { at: { x: 400, y: 640 }, facing: 'right' }, wedge: { at: { x: 660, y: 640 } } },
      [{ t: 1, actor: 'wedge', attach: 'kid', do: 'pull', duration: 3 }]
    );
    const found = shotFindings(p, p.shots[0]).filter((f) => f.code === 'contact.reach');
    expect(found.map((f) => f.actors)).toEqual([['kid']]);
  });
});

describe('sat on a seat, reaching down in front', () => {
  // The kid sat on the park bench (seat 619, floor 661), the wedge stuck low in front of it.
  const bench = (actions: unknown[]) =>
    project(
      {
        kid: { at: 'bench-seat', facing: 'right' },
        wedge: { at: { x: 1045, y: 660 } },
      },
      [{ t: 0, actor: 'kid', do: 'sit', to: 'bench-seat', duration: 0.05 }, ...actions]
    );
  const grip = (p: Project, t: number) => {
    const w = at(p, 'wedge', t);
    return { x: w.x, y: w.y - (130 / 200) * 60 };
  };

  it('a pull leans forward from the hips to get both hands on, the hips on the seat', () => {
    const p = bench([{ t: 1, actor: 'wedge', attach: 'kid', do: 'pull', duration: 3 }]);
    const t = 1 + peak(3, 3, 1);
    const kid = at(p, 'kid', t);
    const pose = poseFor(kid, t);
    expect(dist(holdPoint(kid, pose), grip(p, t))).toBeLessThan(10);
    expect(pose.rot.torso).toBeGreaterThan(5);
    expect(kid.x).toBeCloseTo(at(p, 'kid', 0.5).x, 5);
    expect(shotFindings(p, p.shots[0]).filter((f) => f.code === 'contact.reach')).toEqual([]);
    // Freed, it is in the hand and the kid still on the bench.
    expect(at(p, 'wedge', 4.5).heldBy).toBe('kid');
    expect(at(p, 'kid', 4.5).sit).toBe(1);
  });

  it('a hold leans forward the same way, without getting off the seat', () => {
    const p = bench([{ t: 1, actor: 'kid', do: 'hold', to: { x: 1045, y: 640 }, duration: 2 }]);
    const kid = at(p, 'kid', 2);
    expect(dist(holdPoint(kid, poseFor(kid, 2)), { x: 1045, y: 640 })).toBeLessThan(10);
    expect(shotFindings(p, p.shots[0]).filter((f) => f.code === 'contact.reach')).toEqual([]);
  });
});

describe('pull: format and checks', () => {
  it('count is only read on a pull, amount is read on one', () => {
    const p = project({ kid: { at: { x: 600, y: 640 } } }, [
      { t: 1, actor: 'kid', do: 'wave', count: 2 },
      { t: 2, actor: 'kid', do: 'pull', amount: 0.9, count: 4 },
    ]);
    const msgs = validateShot(p.shots[0], p).map((m) => m.message);
    expect(msgs.filter((m) => m.includes("'count'"))).toHaveLength(1);
    expect(msgs.some((m) => m.includes("'amount'"))).toBe(false);
  });

  it('a pull may name a cast member as its to', () => {
    const p = project({ kid: { at: { x: 640, y: 640 } }, grownup: { at: { x: 560, y: 642 } } }, [
      { t: 1, actor: 'grownup', do: 'pull', to: 'kid' },
    ]);
    expect(validateShot(p.shots[0], p).filter((m) => m.level === 'error')).toEqual([]);
  });

  it('hauls at its own waist and braces the foot drawn ahead, whatever its name', () => {
    // A figure traced facing three-quarters right: hips drawn 30 units higher than a
    // built-in's, and `legR` on the left of the picture.
    const kid = LIBRARY.characters.kid;
    const traced = { ...kid, pivots: { ...kid.pivots, legL: [114, 242], legR: [86, 242] } };
    const haul = (c: typeof kid) => {
      const pose = { ...emptyPose(), yaw: 0 };
      applyVerb(rigOf(c), pose, 'pull', 0.5, 0, undefined, 3);
      return pose;
    };
    const built = haul(kid);
    const own = haul(CharacterSchema.parse(traced));
    // A target at a built-in's waist sat below these hips and dropped it into a squat.
    expect(own.dy).toBeCloseTo(built.dy, 0);
    // The leg ahead swings forward (negative), the one behind stays back.
    expect(built.rot.legR).toBeLessThan(built.rot.legL);
    expect(own.rot.legL).toBeLessThan(own.rot.legR);
  });

  it('shows on the pose sheets', () => {
    expect(characterSheetSvg(LIBRARY.characters.kid)).toContain('>pull: sat<');
    expect(characterSheetSvg(LIBRARY.characters.dog)).toContain('>pull<');
    expect(ActionSchema.safeParse({ t: 0, actor: 'kid', do: 'pull', count: 0 }).success).toBe(
      false
    );
  });
});
