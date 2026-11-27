import { describe, expect, it } from 'vitest';
import { holdPoint, poseFor } from '../src/engine/actor.js';
import { composeFrame } from '../src/engine/compose.js';
import { footPoint, toRoot } from '../src/engine/gait.js';
import { applyVerb, basePose, chewing, emptyPose } from '../src/engine/motion.js';
import { RIGS, rigOf, type Rig } from '../src/engine/rigs.js';
import { resolveFrame, type ActorState } from '../src/engine/timeline.js';
import { CharacterSchema, ShotSchema, type Project } from '../src/engine/types.js';
import { timeActions } from '../src/engine/voice.js';
import { validateShot } from '../src/project/validate.js';
import { LIBRARY } from '../src/library/index.js';

const PLATE = CharacterSchema.parse({
  id: 'plate',
  name: 'Plate',
  rig: 'simple',
  height: 16,
  parts: { body: `<ellipse cx='100' cy='180' rx='90' ry='20' fill='white'/>` },
});

const LYRE = CharacterSchema.parse({
  id: 'lyre',
  name: 'Lyre',
  rig: 'simple',
  height: 50,
  grip: [140, 90],
  strings: [100, 110],
  parts: { body: `<ellipse cx='100' cy='160' rx='40' ry='40' fill='#a60'/>` },
});

function project(cast: Record<string, unknown>, actions: unknown[]): Project {
  const shot = ShotSchema.parse({ id: 's', scene: 'park', duration: 8, cast, actions });
  const c = LIBRARY.characters;
  return {
    meta: { title: 't', width: 1280, height: 720, fps: 24, font: 'sans-serif' },
    characters: { kid: c.kid, dog: c.dog, bird: c.bird, plate: PLATE, lyre: LYRE },
    scenes: { park: LIBRARY.scenes.park },
    shots: [shot],
  };
}
const at = (p: Project, id: string, t: number): ActorState =>
  resolveFrame(p, p.shots[0], t).actors.find((a) => a.id === id)!;
const pose = (p: Project, id: string, t: number) => poseFor(at(p, id, t), t);
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);
/** One actor alone in the park, doing `actions`. */
const solo = (id: string, actions: unknown[]) =>
  project({ [id]: { at: { x: 400, y: 640 } } }, actions);
/** A verb's pose at `u` of it, on top of standing still. */
const posed = (rig: Rig, verb: Parameters<typeof applyVerb>[2], u: number, span = 1) => {
  const p = basePose(rig, 'idle', 0, 0);
  applyVerb(rig, p, verb, u, 0, undefined, span);
  return p;
};

describe('appear and disappear', () => {
  it('pops in past full size from hidden, and shrinks away to undrawn', () => {
    const p = project(
      { kid: { at: { x: 400, y: 640 } }, bird: { at: { x: 700, y: 640 }, visible: false } },
      [
        { t: 1, actor: 'bird', do: 'appear' },
        { t: 1, actor: 'kid', do: 'disappear' },
      ]
    );
    const drawn = (id: string, t: number) => composeFrame(p, p.shots[0], t).includes(`actor-${id}`);
    expect(drawn('bird', 0.5)).toBe(false);
    expect(pose(p, 'bird', 1.05).sx).toBeLessThan(0.8);
    expect(pose(p, 'bird', 1.2).sx).toBeGreaterThan(1);
    expect(at(p, 'bird', 2)).toMatchObject({ visible: true, opacity: 1 });
    expect(drawn('bird', 2)).toBe(true);

    expect(drawn('kid', 0.5)).toBe(true);
    expect(pose(p, 'kid', 1.3).sx).toBeLessThan(0.8);
    expect(at(p, 'kid', 1.3).opacity).toBeLessThan(1);
    expect(at(p, 'kid', 2).visible).toBe(false);
    expect(drawn('kid', 2)).toBe(false);
  });
});

describe('opacity and fade', () => {
  it('draws a ghost see-through, fades without a pop, and holds where it ends', () => {
    const p = project({ kid: { at: { x: 400, y: 640 }, opacity: 0.6 } }, [
      { t: 1, actor: 'kid', fade: 0, duration: 2 },
      { t: 4, actor: 'kid', set: { opacity: 1 } },
      { t: 5, actor: 'kid', fade: 0.5 },
    ]);
    expect(at(p, 'kid', 0.5).opacity).toBeCloseTo(0.6);
    expect(composeFrame(p, p.shots[0], 0.5)).toMatch(/opacity='0\.6'/);
    const mid = at(p, 'kid', 2).opacity;
    expect(mid).toBeGreaterThan(0.1);
    expect(mid).toBeLessThan(0.5);
    expect(pose(p, 'kid', 2).sx).toBeCloseTo(1);
    expect(at(p, 'kid', 3.5).opacity).toBe(0);
    expect(composeFrame(p, p.shots[0], 3.5)).not.toContain('actor-kid');
    expect(at(p, 'kid', 4.5).opacity).toBe(1);
    expect(at(p, 'kid', 7).opacity).toBeCloseTo(0.5);
  });

  it('fades what is carried with its carrier', () => {
    const p = project({ kid: { at: { x: 400, y: 640 } }, plate: { at: { x: 500, y: 640 } } }, [
      { t: 0, actor: 'plate', attach: 'kid' },
      { t: 1, actor: 'kid', fade: 0, duration: 2 },
    ]);
    expect(at(p, 'plate', 0.5).opacity).toBe(1);
    expect(at(p, 'plate', 2).opacity).toBeCloseTo(at(p, 'kid', 2).opacity);
    expect(at(p, 'plate', 3.5).opacity).toBe(0);
  });
});

describe('move', () => {
  it('glides to `to` with the legs still', () => {
    const p = solo('kid', [
      { t: 1, actor: 'kid', do: 'move', to: { x: 800, y: 640 }, duration: 2 },
    ]);
    for (const t of [1.5, 2, 2.5]) {
      const legs = pose(p, 'kid', t).rot;
      expect(at(p, 'kid', t).locomotion).toBe('move');
      expect(Math.abs((legs.legL ?? 0) - (legs.legR ?? 0))).toBeLessThan(1);
    }
    expect(at(p, 'kid', 2).x).toBeCloseTo(600, 0);
    expect(at(p, 'kid', 3).x).toBe(800);
  });
});

describe('simple-rig verbs', () => {
  it('bounces up and lands where it was, squashed as it touches down', () => {
    const p = solo('bird', [{ t: 1, actor: 'bird', do: 'bounce' }]);
    const lift = Math.min(...[1.1, 1.2, 1.25, 1.3].map((t) => pose(p, 'bird', t).dy));
    expect(lift).toBeLessThan(-30);
    expect(pose(p, 'bird', 1.01).sy).toBeLessThan(0.95);
    expect(pose(p, 'bird', 2.5).dy).toBe(0);
    expect([at(p, 'bird', 2.5).x, at(p, 'bird', 2.5).y]).toEqual([400, 640]);
  });

  it('spins a full turn and ends facing the way it started', () => {
    const p = solo('bird', [{ t: 1, actor: 'bird', do: 'spin' }]);
    const turns = [1.3, 1.4, 1.5].map((t) => pose(p, 'bird', t).spin);
    expect(Math.max(...turns)).toBeGreaterThan(180);
    expect(pose(p, 'bird', 2).spin).toBe(0);
    expect(at(p, 'bird', 2).facing).toBe('right');
  });

  it('leans to point and shivers to tremble, settling after', () => {
    const rig = RIGS.simple;
    const still = basePose(rig, 'idle', 0, 0);
    const lean = posed(rig, 'point', 0.5);
    expect(lean.rot.body).toBeLessThan(-15);
    expect(lean.dx).toBeGreaterThan(still.dx);
    expect(posed(rig, 'tremble', 0.27).dx).not.toBe(still.dx);
    expect(Math.abs(posed(rig, 'tremble', 1).dx - still.dx)).toBeLessThan(0.01);
  });
});

describe('gestures', () => {
  it('waves with the near arm and lowers it, points and holds it out', () => {
    const p = solo('kid', [
      { t: 1, actor: 'kid', do: 'wave' },
      { t: 4, actor: 'kid', do: 'point', duration: 2 },
    ]);
    const arm = (t: number) => pose(p, 'kid', t).rot.armR;
    expect(arm(1.75)).toBeLessThan(-60);
    expect(Math.abs(pose(p, 'kid', 1.75).rot.armL)).toBeLessThan(10);
    expect(arm(2.6)).toBeGreaterThan(-10);
    for (const t of [4.5, 5.5]) expect(arm(t)).toBeLessThan(-80);
    expect(arm(6.5)).toBeGreaterThan(-10);
  });

  it('jumps with the holding arm thrown up first and the other after it, lower and bent', () => {
    const rig = RIGS.humanoid;
    const at = (u: number) => {
      const p = basePose(rig, 'idle', 0, 0);
      applyVerb(rig, p, 'jump', u);
      return p;
    };
    // Never the same pose: turned or bent apart all the way through.
    for (const u of [0.05, 0.1, 0.2, 0.3, 0.5, 0.7, 0.8]) {
      const p = at(u);
      const apart = Math.abs(p.rot.armR! - p.rot.armL!) + Math.abs(p.bend.armR! - p.bend.armL!);
      expect(apart).toBeGreaterThan(10);
    }
    // Up at the top, the near arm high over the head; the same every time.
    expect(at(0.5).rot.armR!).toBeLessThan(-140);
    expect(at(0.5).rot.armL!).toBeGreaterThan(at(0.5).rot.armR! + 30);
    expect(at(0.5)).toEqual(at(0.5));
  });

  it('nods the head up and down, and shakes it side to side', () => {
    const p = solo('kid', [
      { t: 1, actor: 'kid', do: 'nod' },
      { t: 3, actor: 'kid', do: 'shake' },
    ]);
    const span = (t0: number, f: (t: number) => number) => {
      const vs = Array.from({ length: 16 }, (_, i) => f(t0 + (i * 0.8) / 16));
      return Math.max(...vs) - Math.min(...vs);
    };
    const tilt = (t: number) => pose(p, 'kid', t).rot.head ?? 0;
    const sideways = (t: number) => pose(p, 'kid', t).off.head[0];
    expect(span(1, tilt)).toBeGreaterThan(8);
    expect(span(1, sideways)).toBeLessThan(0.5);
    expect(span(3, sideways)).toBeGreaterThan(12);
  });
});

describe('kick', () => {
  it('swings the near leg forward and up, then home; lying, up off the bed', () => {
    const rig = RIGS.humanoid;
    const still = basePose(rig, 'idle', 0, 0);
    const peak = posed(rig, 'kick', 0.55);
    expect(peak.rot.legR).toBeLessThan((still.rot.legR ?? 0) - 60);
    expect(peak.bend.legR ?? 0).toBeCloseTo(0);
    const lying = basePose(rig, 'idle', 0, 0);
    applyVerb(rig, lying, 'lie', 1);
    const before = lying.rot.legR ?? 0;
    applyVerb(rig, lying, 'kick', 0.55);
    expect(lying.rot.legR).toBeLessThan(before - 60);
    expect(Math.abs((posed(rig, 'kick', 1).rot.legR ?? 0) - (still.rot.legR ?? 0))).toBeLessThan(
      0.01
    );
  });

  it('bucks four legs: both hind legs lash out behind, the front ones stay', () => {
    const p = solo('dog', [{ t: 1, actor: 'dog', do: 'kick' }]);
    const buck = pose(p, 'dog', 1.5);
    expect(buck.rot.legBR).toBeGreaterThan(40);
    expect(buck.rot.legBL).toBeGreaterThan(40);
    expect(buck.rot.legFR ?? 0).toBe(0);
    expect(pose(p, 'dog', 2).rot.legBR ?? 0).toBe(0);
  });
});

describe('swim', () => {
  it('churns the legs under a body that does not bob', () => {
    const rig = RIGS.quadruped;
    const at = (u: number) => posed(rig, 'swim', u, 3);
    const still = basePose(rig, 'idle', 0, 0);
    // Under way, the forelegs reach out in front and work in turn, stroke after stroke.
    const legs = [0.3, 0.33, 0.36, 0.39, 0.42].map((u) => at(u).rot.legFR ?? 0);
    expect(Math.max(...legs) - Math.min(...legs)).toBeGreaterThan(30);
    expect(Math.min(...legs)).toBeLessThan(-40);
    const mid = at(0.4);
    expect(Math.sign(mid.rot.legFR! + 40)).toBe(-Math.sign(mid.rot.legFL! + 40));
    // Held nose up, and the body stays where it is: the current is a move's to give.
    for (const u of [0.3, 0.35, 0.4, 0.45]) {
      const p = at(u);
      expect(p.rot.body).toBeCloseTo(at(0.3).rot.body ?? 0);
      expect(p.rot.body).toBeLessThan(-8);
      expect([p.dx, p.dy]).toEqual([still.dx, still.dy]);
    }
    expect(at(0).rot.legFR ?? 0).toBeCloseTo(still.rot.legFR ?? 0);
    expect(at(1).rot.legFR ?? 0).toBeCloseTo(still.rot.legFR ?? 0);
    // A person treads water, the arms up by the head.
    const person = posed(RIGS.humanoid, 'swim', 0.5, 3);
    expect(person.rot.armR).toBeLessThan(-80);
    expect(person.rot.armL).toBeLessThan(-80);
  });
});

describe('eat', () => {
  it('brings the near hand to the mouth, chews, and puts it back', () => {
    const rig = RIGS.humanoid;
    const hand = (u: number) => {
      const p = posed(rig, 'eat', u, 1.6);
      const [x, y] = toRoot(rig, p, rig.hold.part, rig.hold.point);
      return [x + p.dx, y + p.dy];
    };
    const still = hand(0);
    // At the mouth (the turned face's, about (124, 128)): just in front of and under it.
    const [x, y] = hand(0.5);
    expect(Math.hypot(x - 124, y - 128)).toBeLessThan(20);
    expect(Math.hypot(...hand(1).map((v, i) => v - still[i]))).toBeLessThan(0.01);
    const chews = (u: number) => chewing([{ verb: 'eat', u, span: 1.6 }]);
    expect(chews(0.1)).toBeUndefined();
    expect(new Set([0.3, 0.34, 0.38, 0.42, 0.46].map(chews))).toEqual(new Set([true, false]));
  });

  it('takes the bite off the plate `to` names first, then eats it at the mouth', () => {
    const cast = { kid: { at: { x: 400, y: 640 } }, plate: { at: { x: 470, y: 640 } } };
    const fromPlate = project(cast, [{ t: 1, actor: 'kid', do: 'eat', to: 'plate' }]);
    const plain = project(cast, [{ t: 1, actor: 'kid', do: 'eat' }]);
    const hand = (p: Project, t: number) => {
      const kid = at(p, 'kid', t);
      return holdPoint(kid, poseFor(kid, t));
    };
    // Eat lasts 1.6 s: on the plate at 0.2 of it, at the mouth by 0.4.
    const plate = at(fromPlate, 'plate', 1);
    expect(dist(hand(fromPlate, 1.32), { x: plate.x, y: plate.y - 8 })).toBeLessThan(12);
    for (const t of [1.7, 2]) expect(dist(hand(fromPlate, t), hand(plain, t))).toBeLessThan(8);
    const chews = (t: number) => chewing(at(fromPlate, 'kid', t).verbs);
    expect(chews(1.5)).toBeUndefined();
    expect(new Set([1.7, 1.76, 1.82, 1.88, 1.94].map(chews))).toEqual(new Set([true, false]));
  });

  it('dips a four-legged head to the floor and pecks on the simple rig', () => {
    expect(posed(RIGS.quadruped, 'eat', 0.5).rot.head).toBeGreaterThan(35);
    expect(posed(RIGS.simple, 'eat', 1 / 12).rot.body).toBeGreaterThan(5);
  });

  it("brings a mouth up a long neck (a camel's `muzzle`) down to the floor", () => {
    const eating = (muzzle?: [number, number]) => {
      const rig = rigOf({ rig: 'quadruped', muzzle });
      const pose = emptyPose();
      applyVerb(rig, pose, 'eat', 0.22, 0, undefined, 1.6);
      return { bow: pose.rot.head, mouth: toRoot(rig, pose, 'head', rig.hold.point)[1] };
    };
    expect(eating().bow).toBeCloseTo(44);
    expect(eating([240, 100]).bow).toBeCloseTo(44);
    const camel = eating([248, 47]);
    expect(camel.bow).toBeGreaterThan(70);
    expect(camel.mouth).toBeGreaterThan(178);
    expect(camel.mouth).toBeLessThan(195);
  });
});

describe('play', () => {
  const cast = { kid: { at: { x: 400, y: 640 } }, lyre: { at: { x: 400, y: 640 } } };
  const playing = project(cast, [
    { t: 0, actor: 'lyre', attach: 'kid' },
    { t: 1, actor: 'kid', do: 'play', duration: 4 },
  ]);
  /** The lyre's strings in the scene, as it is drawn now. */
  const strings = (t: number) => {
    const l = at(playing, 'lyre', t);
    const k = (LYRE.height / 200) * l.scale;
    return { x: l.x + k * (110 - 100), y: l.y - k * (200 - 110) };
  };
  const hands = (t: number) => {
    const kid = at(playing, 'kid', t);
    const p = poseFor(kid, t);
    return { near: holdPoint(kid, p), far: holdPoint(kid, p, true), kid, pose: p };
  };

  it('holds the instrument up before the chest in the far hand and plays it with the near one', () => {
    const { near, far, kid, pose } = hands(3);
    const h = kid.character.height;
    const s = strings(3);
    // The fingertips on the strings, the palm before them (`Rig.fingers`).
    const tips = (rigOf(kid.character).fingers!.armR * h) / 400;
    expect(s.x - near.x).toBeGreaterThan(0.5 * tips);
    expect(dist(near, s)).toBeLessThan(tips + 10);
    // Taken from the near hand that carried it into the far one.
    const l = at(playing, 'lyre', 3);
    const k = (LYRE.height / 200) * l.scale;
    const grip = { x: l.x + k * (140 - 100), y: l.y - k * (200 - 90) };
    expect(dist(far, grip)).toBeLessThan(1);
    // Between the hips and the shoulders, in front of the body.
    expect(kid.y - s.y).toBeGreaterThan(0.4 * h);
    expect(kid.y - s.y).toBeLessThan(0.72 * h);
    expect(s.x).toBeGreaterThan(kid.x);
    expect(pose.pluck).toBe('armR');
    // Before it, the instrument hangs at the side.
    expect(kid.y - strings(0.5).y).toBeLessThan(kid.y - s.y - 0.1 * h);
  });

  it('rests the instrument lower, on the lap, played sat', () => {
    const sat = project(cast, [
      { t: 0, actor: 'kid', do: 'sit', duration: 0.05 },
      { t: 0, actor: 'lyre', attach: 'kid' },
      { t: 1, actor: 'kid', do: 'play', duration: 4 },
    ]);
    // Strings over the hips, as a share of the hip-to-shoulder length (the body's own frame).
    const height = (q: Project) => {
      const kid = at(q, 'kid', 3);
      const rig = rigOf(kid.character);
      const p = poseFor(kid, 3);
      const len = rig.parts.torso.pivot[1] - rig.parts.armR.pivot[1];
      const hip = toRoot(rig, p, 'torso', rig.parts.torso.pivot)[1];
      const far = toRoot(rig, p, rig.farHold!.part, rig.farHold!.point)[1];
      return (hip - far) / len;
    };
    expect(height(playing) - height(sat)).toBeCloseTo(0.72 - 0.55, 1);
  });

  it('strokes across the strings, and lets go of them when it ends', () => {
    const xs = [3, 3.15, 3.3, 3.45].map((t) => hands(t).near.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(3);
    expect(hands(5.5).pose.pluck).toBeUndefined();
  });

  it('draws the instrument over the player and the hand on the strings over it', () => {
    // The near arm marked with a colour of its own, to find where it is drawn.
    const arm = LIBRARY.characters.kid.parts.armR;
    const mark = (v: string) => v + `<rect width='3' height='3' fill='#123457'/>`;
    const kid = {
      ...LIBRARY.characters.kid,
      parts: {
        ...LIBRARY.characters.kid.parts,
        armR:
          typeof arm === 'string'
            ? mark(arm)
            : Object.fromEntries(Object.entries(arm).map(([k, v]) => [k, mark(v)])),
      },
    };
    const p = { ...playing, characters: { ...playing.characters, kid } };
    const order = (t: number) => {
      const svg = composeFrame(p, p.shots[0], t);
      return Math.sign(svg.lastIndexOf('#123457') - svg.lastIndexOf('#a60'));
    };
    expect(order(0.5)).toBe(-1);
    expect(order(3)).toBe(1);
  });

  it('warns of a play with no instrument in hand', () => {
    const warns = (p: Project) =>
      validateShot(p.shots[0], p)
        .map((m) => m.message)
        .join();
    expect(warns(playing)).not.toMatch(/instrument/);
    expect(warns(project(cast, [{ t: 1, actor: 'kid', do: 'play' }]))).toMatch(
      /holds no instrument/
    );
  });
});

describe('riding `on` someone', () => {
  it('keeps its spot on the back as the mount turns and walks, and its own facing', () => {
    const p = project(
      { dog: { at: { x: 600, y: 660 } }, bird: { at: { x: 590, y: 600 }, on: 'dog' } },
      [{ t: 1, actor: 'dog', do: 'walk', to: { x: 300, y: 660 }, duration: 3 }]
    );
    for (const t of [2, 4.5]) {
      const [dog, bird] = [at(p, 'dog', t), at(p, 'bird', t)];
      expect(dog.facing).toBe('left');
      expect(bird.x - dog.x).toBeCloseTo(10, 0);
      expect(Math.abs(bird.y - 600)).toBeLessThan(4);
      expect(bird.facing).toBe('right');
    }
  });
});

describe('`after`', () => {
  it('times any action from when the line or caption before it ends', () => {
    const p = solo('kid', [
      { after: 0.5, actor: 'kid', do: 'nod' },
      { t: 1, actor: 'kid', say: 'Look at that!' },
      { after: 0.5, actor: 'kid', do: 'jump' },
      { after: 0.2, caption: 'Later' },
      { after: 0.3, actor: 'kid', do: 'wave' },
    ]);
    timeActions(p, p.shots[0]);
    // Unvoiced, three words show 2.2 s; a caption, 3 s.
    expect(p.shots[0].actions.map((a) => a.t)).toEqual([0.5, 1, 3.7, 3.4, 6.7]);
  });
});

describe('bow, duck, kneel, laugh', () => {
  const rig = RIGS.humanoid;
  type How = Parameters<typeof applyVerb>[10];
  const how = (verb: Parameters<typeof applyVerb>[2], u: number, extra: How = {}, span = 2) => {
    const p = basePose(rig, 'idle', 0, 0);
    applyVerb(rig, p, verb, u, 0, undefined, span, undefined, false, 0, extra);
    return p;
  };
  type P = ReturnType<typeof how>;
  const floor = (p: P, leg: string) => footPoint(rig, p, leg)[1];
  const at = (p: P, part: string, point: [number, number]) => {
    const [x, y] = toRoot(rig, p, part, point);
    return [x + p.dx, y + p.dy];
  };

  it('bows from the waist, the back and the legs straight, as deep as `amount`', () => {
    const small = how('bow', 0.5, { amount: 0.25 });
    const deep = how('bow', 0.5, { amount: 1 });
    expect(small.rot.torso).toBeGreaterThan(15);
    expect(deep.rot.torso).toBeGreaterThan(75);
    for (const p of [small, deep]) {
      expect(Math.abs(p.bend.legL ?? 0)).toBeLessThan(1);
      for (const leg of ['legL', 'legR']) expect(floor(p, leg)).toBeCloseTo(400, 0);
    }
    // What hangs below the waist (a kurta's skirt) hangs on; and the bow comes back up.
    expect(deep.bend.torso).toBeLessThan(-60);
    expect(how('bow', 1, { amount: 1 }).rot.torso ?? 0).toBeCloseTo(0, 3);
  });

  it('ducks down fast, head tucked, and comes up again', () => {
    const down = how('duck', 0.15, {}, 0.9);
    expect(down.dy).toBeGreaterThan(40);
    expect(down.rot.head).toBeGreaterThan(5);
    for (const leg of ['legL', 'legR']) expect(floor(down, leg)).toBeCloseTo(400, 0);
    expect(how('duck', 0.15, { amount: 1 }, 0.9).dy).toBeGreaterThan(down.dy);
    expect(how('duck', 1, {}, 0.9).dy).toBeCloseTo(0, 3);
  });

  it('kneels on the back knee with the front foot planted ahead, or on both', () => {
    const one = how('kneel', 0.5);
    expect(at(one, 'legL', rig.bends.legL)[1]).toBeGreaterThan(385);
    expect(floor(one, 'legR')).toBeCloseTo(400, 0);
    expect(footPoint(rig, one, 'legR')[0]).toBeGreaterThan(160);
    // The shin on the floor lies back along it.
    expect(floor(one, 'legL')).toBeGreaterThan(365);
    expect(footPoint(rig, one, 'legL')[0]).toBeLessThan(40);
    // The near hand rests on the raised knee.
    const [kx, ky] = at(one, 'legR', rig.bends.legR);
    const [hx, hy] = at(one, 'armR', rig.hold.point);
    expect(Math.hypot(hx - kx - 4, hy - ky + 16)).toBeLessThan(3);
    // A body drawn three-quarters (its near hip, legR, on the left of the box) kneels on that
    // leg and steps out with the other, so the legs don't cross.
    const turned: Rig = {
      ...rig,
      parts: {
        ...rig.parts,
        legL: { ...rig.parts.legL, pivot: [114, 272] },
        legR: { ...rig.parts.legR, pivot: [86, 272] },
      },
      bends: { ...rig.bends, legL: [114, 330], legR: [86, 330] },
    };
    const p3 = basePose(turned, 'idle', 0, 0);
    applyVerb(turned, p3, 'kneel', 0.5, 0, undefined, 2);
    const [, kneeR] = toRoot(turned, p3, 'legR', turned.bends.legR);
    expect(kneeR + p3.dy).toBeGreaterThan(385);
    expect(footPoint(turned, p3, 'legL')[0]).toBeGreaterThan(160);
    expect(footPoint(turned, p3, 'legR')[0]).toBeLessThan(footPoint(turned, p3, 'legL')[0]);
    // It kneels toward the way it faces, partly out of the screen: the front thigh and the
    // back shin show shorter than drawn, and the front foot is planted nearer the viewer,
    // lower than the floor under the knee. Front-on, nothing is foreshortened.
    const [hx3, hy3] = toRoot(turned, p3, 'legL', turned.parts.legL.pivot);
    const [kx3, ky3] = toRoot(turned, p3, 'legL', turned.bends.legL);
    expect(Math.hypot(kx3 - hx3, ky3 - hy3)).toBeCloseTo(0.7 * 58, 0);
    expect(footPoint(turned, p3, 'legL')[1]).toBeCloseTo(412, 0);
    const knee3 = toRoot(turned, p3, 'legR', turned.bends.legR);
    const sole = toRoot(turned, p3, 'legR', [86, 400]);
    expect(Math.hypot(sole[0] - knee3[0], sole[1] - knee3[1])).toBeCloseTo(0.7 * 70, 0);
    expect(one.fore).toBeUndefined();
    const hand = toRoot(turned, p3, 'armR', turned.hold.point);
    expect(Math.hypot(hand[0] - kx3 + 8, hand[1] - ky3 + 16)).toBeLessThan(3);
    const both = how('kneel', 0.5, { knees: 2 });
    for (const leg of ['legL', 'legR'])
      expect(at(both, leg, rig.bends[leg])[1]).toBeGreaterThan(385);
  });

  it('laughs with the head thrown back, a chuckle less, the face laughing', () => {
    const big = how('laugh', 0.5, { amount: 1 });
    const chuckle = how('laugh', 0.5, { amount: 0.3 });
    expect(big.rot.head).toBeLessThan(-25);
    expect(chuckle.rot.head).toBeLessThan(0);
    expect(chuckle.rot.head).toBeGreaterThan(big.rot.head);
    // The shoulders shake with each "ha".
    const ys = [0.4, 0.45, 0.5, 0.55].map(
      (u) => at(how('laugh', u, { amount: 1 }), 'armR', rig.parts.armR.pivot)[1]
    );
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(1.5);
    const p = solo('kid', [{ t: 1, actor: 'kid', do: 'laugh', duration: 2 }]);
    expect(pose(p, 'kid', 2).face.eyes).toBe('happy');
  });

  it('dips other rigs, which have no arms or knees to do it with, feet left down', () => {
    const quad = rigOf(LIBRARY.characters.dog);
    for (const verb of ['bow', 'duck', 'kneel', 'laugh'] as const) {
      const p = basePose(quad, 'idle', 0, 0);
      applyVerb(quad, p, verb, 0.55, 0, undefined, 2);
      for (const leg of ['legFL', 'legBR']) expect(footPoint(quad, p, leg)[1]).toBeCloseTo(200, 0);
      expect(() => posed(RIGS.simple, verb, 0.5)).not.toThrow();
    }
  });
});

describe('project text: titles', () => {
  it('draws title cards but no bubbles or narration strips', () => {
    const shot = ShotSchema.parse({
      id: 's',
      scene: 'park',
      duration: 8,
      cast: { kid: { at: { x: 400, y: 640 } } },
      actions: [
        { t: 0, caption: 'The Title', captionStyle: 'title', duration: 2 },
        { t: 3, caption: 'Once upon a time.', duration: 2 },
        { t: 6, actor: 'kid', say: 'Hello there.' },
      ],
    });
    const base = {
      meta: { title: 't', width: 1280, height: 720, fps: 24, font: 'sans-serif' },
      characters: { kid: LIBRARY.characters.kid },
      scenes: { park: LIBRARY.scenes.park },
      shots: [shot],
    };
    const all: Project = base;
    const titles: Project = { ...base, meta: { ...base.meta, text: 'titles' } };
    for (const t of [1, 4, 6.5])
      expect(composeFrame(titles, shot, t).length).toBeLessThanOrEqual(
        composeFrame(all, shot, t).length
      );
    expect(composeFrame(titles, shot, 1)).toContain('The Title');
    expect(composeFrame(all, shot, 4)).toContain('Once upon a time.');
    expect(composeFrame(titles, shot, 4)).not.toContain('Once upon a time.');
    expect(composeFrame(all, shot, 6.5)).toContain('Hello there.');
    expect(composeFrame(titles, shot, 6.5)).not.toContain('Hello there.');
  });
});
