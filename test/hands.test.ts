import { describe, expect, it } from 'vitest';
import { backPoint, holdPoint, poseFor } from '../src/engine/actor.js';
import { gripAt, resolveFrame, wipeSpot, type ActorState } from '../src/engine/timeline.js';
import { CharacterSchema, ShotSchema, type Character, type Project } from '../src/engine/types.js';
import { gaitPhase } from '../src/engine/gait.js';
import { rigOf } from '../src/engine/rigs.js';
import { shotFindings } from '../src/engine/world.js';
import { LIBRARY } from '../src/library/index.js';
import { validateShot } from '../src/project/validate.js';

const LANTERN = CharacterSchema.parse({
  id: 'lantern',
  name: 'Lantern',
  rig: 'simple',
  height: 60,
  grip: [100, 20],
  parts: { body: `<rect x='60' y='20' width='80' height='180' fill='gold'/>` },
});

// A stick lying on its side, or stood on end (`khada`), held by its middle either way.
const STICK = CharacterSchema.parse({
  id: 'stick',
  name: 'Stick',
  rig: 'simple',
  height: 50,
  grip: [100, 182],
  grips: { khada: [182, 100] },
  parts: {
    body: {
      default: `<rect x='12' y='168' width='176' height='28' fill='peru'/>`,
      khada: `<rect x='168' y='12' width='28' height='176' fill='peru'/>`,
    },
  },
});

/** The kid with a near arm drawn raised over the head (`up`), and where that hand is. */
const RAISED: [number, number] = [176.7, 68.8];
function raisedKid(): Character {
  const kid = LIBRARY.characters.kid;
  const arm = kid.parts.armR;
  const drawn = typeof arm === 'string' ? arm : arm.default;
  return {
    ...kid,
    parts: {
      ...kid.parts,
      armR: { default: drawn, up: `<g transform='rotate(-150 124 170)'>${drawn}</g>` },
    },
    hands: { armR: { up: RAISED } },
  };
}

function project(cast: Record<string, unknown>, actions: unknown[]): Project {
  const shot = ShotSchema.parse({ id: 's', scene: 'park', duration: 8, cast, actions });
  return {
    meta: { title: 't', width: 1280, height: 720, fps: 24, font: 'sans-serif' },
    characters: {
      kid: raisedKid(),
      grownup: LIBRARY.characters.grownup,
      lantern: LANTERN,
      stick: STICK,
    },
    scenes: { park: LIBRARY.scenes.park },
    shots: [shot],
  };
}

const at = (p: Project, id: string, t: number): ActorState =>
  resolveFrame(p, p.shots[0], t).actors.find((a) => a.id === id)!;
const hand = (p: Project, id: string, t: number, far = false) => {
  const a = at(p, id, t);
  return holdPoint(a, poseFor(a, t), far);
};
const grip = (p: Project, id: string, t: number) => {
  const a = at(p, id, t);
  return gripAt(a.character, a, a.scale, a.facing, a.face);
};
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

describe('a prop in a drawn arm pose (`hands`)', () => {
  const p = project({ kid: { at: { x: 400, y: 640 } }, lantern: { at: { x: 400, y: 640 } } }, [
    { t: 0, actor: 'lantern', attach: 'kid' },
    { t: 1, actor: 'kid', face: { armR: 'up' } },
    { t: 3, actor: 'kid', do: 'walk', to: { x: 600, y: 640 }, duration: 2 },
    { t: 6, actor: 'kid', do: 'wave' },
  ]);

  it('is held where that drawing puts the hand, up over the head', () => {
    const before = hand(p, 'kid', 0.5);
    const up = hand(p, 'kid', 2);
    expect(up.y).toBeLessThan(before.y - 80);
    expect(dist(grip(p, 'lantern', 2), up)).toBeLessThan(1);
  });

  it('keeps the arm as drawn while walking, and gives it back for a wave', () => {
    const walking = poseFor(at(p, 'kid', 4), 4);
    expect(walking.face.armR).toBe('up');
    expect([walking.rot.armR, walking.bend.armR]).toEqual([0, 0]);
    expect(dist(grip(p, 'lantern', 4), hand(p, 'kid', 4))).toBeLessThan(1);
    const waving = poseFor(at(p, 'kid', 6.5), 6.5);
    expect(waving.face.armR).toBe('default');
    expect(waving.rot.armR).toBeLessThan(-30);
  });
});

describe('a grip per look (`grips`)', () => {
  it('holds the prop by the grip of the look it has on', () => {
    const p = project({ kid: { at: { x: 400, y: 640 } }, stick: { at: { x: 400, y: 640 } } }, [
      { t: 0, actor: 'stick', attach: 'kid' },
      { t: 1, actor: 'stick', face: { body: 'khada' } },
    ]);
    for (const t of [0.5, 2]) expect(dist(grip(p, 'stick', t), hand(p, 'kid', t))).toBeLessThan(1);
    // Stood on end, the box hangs off the grip at its side, not below its foot.
    expect(at(p, 'stick', 2).x - at(p, 'stick', 0.5).x).toBeLessThan(-15);
  });
});

describe('the far hand (`hand: far`)', () => {
  const two = project(
    {
      kid: { at: { x: 400, y: 640 } },
      lantern: { at: { x: 400, y: 640 } },
      stick: { at: { x: 400, y: 640 } },
    },
    [
      { t: 0, actor: 'lantern', attach: 'kid' },
      { t: 0, actor: 'stick', attach: 'kid', hand: 'far' },
    ]
  );

  it('carries a second prop, in the far hand, drawn behind the holder', () => {
    expect(dist(grip(two, 'lantern', 1), hand(two, 'kid', 1))).toBeLessThan(1);
    expect(dist(grip(two, 'stick', 1), hand(two, 'kid', 1, true))).toBeLessThan(1);
    const ids = resolveFrame(two, two.shots[0], 1).actors.map((a) => a.id);
    expect(ids.indexOf('stick')).toBeLessThan(ids.indexOf('kid'));
    expect(ids.indexOf('lantern')).toBeGreaterThan(ids.indexOf('kid'));
    expect(at(two, 'kid', 1).hands).toEqual({ near: true, far: true });
    // The far arm hangs forward under the weight, as the near one does.
    expect(poseFor(at(two, 'kid', 1), 1).rot.armL).toBeLessThan(-8);
  });

  it('takes a give in the far hand, the hands meeting', () => {
    const p = project(
      {
        grownup: { at: { x: 400, y: 640 }, facing: 'right' },
        kid: { at: { x: 520, y: 640 }, facing: 'left' },
        lantern: { at: { x: 400, y: 640 } },
      },
      [
        { t: 0, actor: 'lantern', attach: 'grownup' },
        { t: 1, actor: 'lantern', attach: 'kid', do: 'give', hand: 'far' },
      ]
    );
    expect(dist(hand(p, 'grownup', 1.7), hand(p, 'kid', 1.7, true))).toBeLessThan(8);
    expect(dist(grip(p, 'lantern', 3), hand(p, 'kid', 3, true))).toBeLessThan(1);
    expect(shotFindings(p, p.shots[0]).filter((f) => f.code === 'give.reach')).toEqual([]);
  });

  it('warns when a hand that holds something takes another', () => {
    const p = project(
      {
        kid: { at: { x: 400, y: 640 } },
        lantern: { at: { x: 400, y: 640 } },
        stick: { at: { x: 400, y: 640 } },
      },
      [
        { t: 0, actor: 'lantern', attach: 'kid' },
        { t: 1, actor: 'stick', attach: 'kid' },
      ]
    );
    const warned = validateShot(p.shots[0], p).map((w) => w.message);
    expect(warned.some((m) => /near hand already holds 'lantern'/.test(m))).toBe(true);
    expect(validateShot(two.shots[0], two).some((w) => /already holds/.test(w.message))).toBe(
      false
    );
  });
});

describe('on the back (`hand: back`)', () => {
  const p = project(
    {
      grownup: { at: { x: 400, y: 640 }, facing: 'right' },
      stick: { at: { x: 400, y: 640 } },
      lantern: { at: { x: 400, y: 640 } },
    },
    [
      { t: 0, actor: 'stick', attach: 'grownup', hand: 'back' },
      { t: 0, actor: 'lantern', attach: 'grownup' },
      { t: 0.5, actor: 'grownup', do: 'walk', to: { x: 700, y: 640 }, duration: 2 },
      { t: 3, actor: 'grownup', do: 'bow', amount: 1, duration: 1.5 },
      { t: 5, actor: 'grownup', do: 'walk', to: { x: 400, y: 640 }, duration: 2 },
    ]
  );
  const back = (t: number) => {
    const a = at(p, 'grownup', t);
    return backPoint(a, poseFor(a, t));
  };

  it('hangs by its grip from high on the back, behind the body, leaving the hands', () => {
    const a = at(p, 'grownup', 0.2);
    for (const t of [0.2, 1.3, 1.5, 3.7, 6, 6.2])
      expect(dist(grip(p, 'stick', t), back(t))).toBeLessThan(1);
    // Behind the body (facing right, on its left), at the shoulder blades, not the hip.
    expect(back(0.2).x).toBeLessThan(a.x);
    expect(back(0.2).y).toBeLessThan(a.y - 0.5 * a.character.height * a.scale);
    const ids = resolveFrame(p, p.shots[0], 1).actors.map((x) => x.id);
    expect(ids.indexOf('stick')).toBeLessThan(ids.indexOf('grownup'));
    expect(at(p, 'stick', 1).behind).toBe(1);
    // The lantern is still in the near hand; nothing is in the far one.
    expect(dist(grip(p, 'lantern', 1), hand(p, 'grownup', 1))).toBeLessThan(1);
    expect(at(p, 'grownup', 1).hands).toBeUndefined();
  });

  it('bobs with the walk, leans with the torso and faces with its carrier', () => {
    const ys = [1, 1.1, 1.2, 1.3, 1.4].map((t) => back(t).y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.5);
    expect(at(p, 'stick', 3.7).tilt?.deg).toBeGreaterThan(20);
    expect(at(p, 'stick', 6).facing).toBe('left');
    expect(back(6).x).toBeGreaterThan(at(p, 'grownup', 6).x);
  });

  it('fades out while its carrier lies down', () => {
    const q = project({ grownup: { at: { x: 400, y: 640 } }, stick: { at: { x: 400, y: 640 } } }, [
      { t: 0, actor: 'stick', attach: 'grownup', hand: 'back' },
      { t: 1, actor: 'grownup', do: 'lie', duration: 3 },
    ]);
    expect(at(q, 'stick', 0.5).opacity).toBe(1);
    expect(at(q, 'stick', 7).opacity).toBeLessThan(0.01);
  });

  it('carries one thing on the back', () => {
    const q = project(
      {
        grownup: { at: { x: 400, y: 640 } },
        stick: { at: { x: 400, y: 640 } },
        lantern: { at: { x: 400, y: 640 } },
      },
      [
        { t: 0, actor: 'stick', attach: 'grownup', hand: 'back' },
        { t: 1, actor: 'lantern', attach: 'grownup', hand: 'back' },
      ]
    );
    const warned = validateShot(q.shots[0], q).map((w) => w.message);
    expect(warned.some((m) => /already carries 'stick' on the back/.test(m))).toBe(true);
  });
});

describe('a hand on a shoulder', () => {
  const shoulder = (p: Project, holder: string, id: string, t: number) =>
    wipeSpot(p, p.scenes.park, p.shots[0], id, t, 0, 'hold', at(p, holder, t));

  it('puts an arm round the back of someone beside it, standing up straight', () => {
    const p = project(
      {
        kid: { at: { x: 300, y: 644 }, facing: 'right' },
        grownup: { at: { x: 345, y: 640 }, facing: 'right' },
      },
      [{ t: 0.5, actor: 'kid', do: 'hold', to: 'grownup', duration: 4 }]
    );
    const g = at(p, 'grownup', 2);
    const s = shoulder(p, 'kid', 'grownup', 2);
    // The shoulder nearer the kid: the grown-up's back one.
    expect(s.x).toBeLessThan(g.x);
    expect(dist(hand(p, 'kid', 2), s)).toBeLessThan(4);
    const kid = poseFor(at(p, 'kid', 2), 2);
    expect(Math.abs(kid.rot.torso ?? 0)).toBeLessThan(1);
    expect(Math.abs(kid.bend.legL ?? 0)).toBeLessThan(1);
  });

  it('reaches from a normal distance without a lunge; too far, it says to come closer', () => {
    const reach = (gap: number) =>
      project(
        {
          grownup: { at: { x: 400, y: 640 }, facing: 'right' },
          kid: { at: { x: 400 + gap, y: 640 }, facing: 'left' },
        },
        [{ t: 0.5, actor: 'grownup', do: 'hold', to: 'kid', duration: 3 }]
      );
    const near = reach(100);
    const g = poseFor(at(near, 'grownup', 2), 2);
    expect(dist(hand(near, 'grownup', 2), shoulder(near, 'grownup', 'kid', 2))).toBeLessThan(4);
    // A short lean from the waist at most: no crouch, the knees straight.
    expect(g.rot.torso ?? 0).toBeLessThanOrEqual(15.01);
    expect(Math.abs(g.bend.legL ?? 0)).toBeLessThan(1);
    // The hand on the shoulder, below the face.
    const kid = at(near, 'kid', 2);
    const chin = kid.y - kid.character.height * kid.scale * 0.62;
    expect(hand(near, 'grownup', 2).y).toBeGreaterThan(chin);
    const far = reach(200);
    const f = poseFor(at(far, 'grownup', 2), 2);
    expect(f.rot.torso ?? 0).toBeLessThanOrEqual(15.01);
    expect(shotFindings(far, far.shots[0]).some((x) => x.code === 'contact.reach')).toBe(true);
  });
});

describe('a stoop from the waist (`stoop: waist`)', () => {
  it('picks a prop off the floor bent over with the legs straight', () => {
    const p = project({ kid: { at: { x: 400, y: 640 } }, lantern: { at: { x: 470, y: 640 } } }, [
      { t: 1, actor: 'lantern', attach: 'kid', do: 'pickup', stoop: 'waist' },
    ]);
    const grab = 1.6;
    const kid = poseFor(at(p, 'kid', grab), grab);
    expect(kid.rot.torso).toBeGreaterThan(30);
    expect(Math.abs(kid.bend.legL ?? 0)).toBeLessThan(1);
    expect(dist(hand(p, 'kid', grab), grip(p, 'lantern', grab - 0.01))).toBeLessThan(10);
    expect(validateShot(p.shots[0], p).filter((w) => /reaches/.test(w.message))).toEqual([]);
  });

  it('lets the other arm hang toward the floor rather than lie along the bent back', () => {
    const p = project({ kid: { at: { x: 400, y: 640 } }, lantern: { at: { x: 470, y: 640 } } }, [
      { t: 1, actor: 'lantern', attach: 'kid', do: 'pickup', stoop: 'waist' },
    ]);
    for (const t of [1.3, 1.6]) {
      const kid = poseFor(at(p, 'kid', t), t);
      expect(kid.rot.torso).toBeGreaterThan(30);
      // Turned with the body, it would point back past the hips, a right angle and more.
      expect(Math.abs((kid.rot.torso ?? 0) + (kid.rot.armL ?? 0))).toBeLessThan(15);
    }
  });
});

describe('walking bowed forward (`lean`)', () => {
  const walk = (lean?: number) =>
    project(
      {
        grownup: { at: { x: 300, y: 640 }, facing: 'right' },
        stick: { at: { x: 300, y: 640 } },
        lantern: { at: { x: 300, y: 640 } },
      },
      [
        { t: 0, actor: 'stick', attach: 'grownup', hand: 'back' },
        { t: 0, actor: 'lantern', attach: 'grownup' },
        { t: 0.5, actor: 'grownup', do: 'walk', to: { x: 800, y: 640 }, duration: 3, lean },
        { t: 4, actor: 'grownup', do: 'walk', to: { x: 300, y: 640 }, duration: 3, lean },
        { t: 7.5, actor: 'grownup', do: 'nod', lean },
      ]
    );
  const p = walk(0.5);
  const plain = walk();

  it('tips the torso over as it sets off, holds it, and straightens as it stops', () => {
    expect(at(p, 'grownup', 0.3).lean).toBeUndefined();
    expect(at(p, 'grownup', 0.6).lean).toBeLessThan(0.1);
    expect(at(p, 'grownup', 2).lean).toBeCloseTo(0.5);
    expect(at(p, 'grownup', 3.6).lean).toBeUndefined();
    for (const t of [2, 5.5]) {
      const leant = poseFor(at(p, 'grownup', t), t);
      const upright = poseFor(at(plain, 'grownup', t), t);
      expect((leant.rot.torso ?? 0) - (upright.rot.torso ?? 0)).toBeGreaterThan(20);
      // The arms hang from the leaned shoulders, swinging about the vertical.
      for (const arm of ['armL', 'armR'])
        expect(Math.abs((leant.rot.torso ?? 0) + (leant.rot[arm] ?? 0))).toBeLessThan(30);
    }
  });

  it('takes shorter steps, more of them', () => {
    const steps = (q: Project) => {
      const a = at(q, 'grownup', 3.49);
      return gaitPhase(rigOf(a.character), 'walk', a.travel!)!;
    };
    expect(at(p, 'grownup', 2).travel?.step).toBeCloseTo(1 - 0.35 * 0.5);
    expect(steps(p)).toBeGreaterThan(steps(plain) + 0.5);
  });

  it('keeps the back load on the leaned back and the prop in the hand, facing either way', () => {
    for (const t of [2, 5.5]) {
      const a = at(p, 'grownup', t);
      expect(dist(grip(p, 'stick', t), backPoint(a, poseFor(a, t)))).toBeLessThan(1);
      expect(dist(grip(p, 'lantern', t), hand(p, 'grownup', t))).toBeLessThan(1);
      const tilt = (q: Project) => Math.abs(at(q, 'stick', t).tilt?.deg ?? 0);
      expect(tilt(p)).toBeGreaterThan(tilt(plain) + 20);
    }
    expect(at(p, 'grownup', 5.5).facing).toBe('left');
  });

  it('is read only on a walk or a run', () => {
    const warned = validateShot(p.shots[0], p).map((w) => w.message);
    expect(warned.filter((m) => /'lean' is only read/.test(m))).toHaveLength(1);
  });
});
