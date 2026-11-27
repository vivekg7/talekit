import { describe, expect, it } from 'vitest';
import { actorHeadTop, characterBody, poseFor, sideOf, takePosture } from '../src/engine/actor.js';
import { bubblePop } from '../src/engine/bubble.js';
import { composeFrame } from '../src/engine/compose.js';
import { footPoint, stride, toRoot } from '../src/engine/gait.js';
import { applyVerb, basePose, emptyPose, resolveFace } from '../src/engine/motion.js';
import { RIGS, rigOf } from '../src/engine/rigs.js';
import { applySprings } from '../src/engine/springs.js';
import { resolveFrame, type ActorState } from '../src/engine/timeline.js';
import { CharacterSchema, SceneSchema, ShotSchema, type Project } from '../src/engine/types.js';
import { LIBRARY } from '../src/library/index.js';

function project(actions: unknown[], cast: Record<string, unknown> = {}): Project {
  const shot = ShotSchema.parse({
    id: 's',
    scene: 'park',
    duration: 8,
    cast: {
      kid: { at: { x: 200, y: 640 } },
      dog: { at: { x: 200, y: 660 } },
      ...cast,
    },
    actions,
  });
  return {
    meta: { title: 't', width: 1280, height: 720, fps: 24, font: 'sans-serif' },
    characters: { kid: LIBRARY.characters.kid, dog: LIBRARY.characters.dog },
    scenes: { park: LIBRARY.scenes.park },
    shots: [shot],
  };
}

const actorAt = (p: Project, id: string, t: number): ActorState =>
  resolveFrame(p, p.shots[0], t).actors.find((a) => a.id === id)!;

/** Each foot's position in the scene, as the composer would draw it. */
function worldFeet(a: ActorState, t: number): Record<string, [number, number]> {
  const rig = RIGS[a.character.rig];
  const pose = poseFor(a, t);
  const s = (a.character.height / rig.height) * a.scale;
  const out: Record<string, [number, number]> = {};
  for (const leg of rig.feet) {
    const [x, y] = footPoint(rig, pose, leg);
    out[leg] = [a.x + s * sideOf(a) * (x - rig.width / 2), a.y + s * (y - rig.height)];
  }
  return out;
}

describe('planted feet', () => {
  const cases = [
    ['kid', 'walk'],
    ['kid', 'run'],
    ['dog', 'walk'],
    ['dog', 'run'],
  ] as const;
  for (const [id, verb] of cases) {
    it(`${id} ${verb}: a foot on the ground does not slide`, () => {
      const p = project([{ t: 0.5, actor: id, do: verb, to: { x: 1000, y: 650 }, duration: 3 }], {
        [id]: { at: { x: 200, y: 650 } },
      });
      const ground = 650;
      let planted = 0;
      let prev = worldFeet(actorAt(p, id, 0.5), 0.5);
      for (let t = 0.5; t <= 3.5; t += 1 / 96) {
        const feet = worldFeet(actorAt(p, id, t), t);
        for (const [leg, [x, y]] of Object.entries(feet)) {
          // Never through the floor, and still while down.
          expect(y).toBeLessThanOrEqual(ground + 0.01);
          const [px, py] = prev[leg];
          if (Math.abs(y - ground) < 0.01 && Math.abs(py - ground) < 0.01) {
            planted++;
            // At the very start and end the stride is settling in: a swinging foot may
            // skim the ground for a frame while the body is barely moving.
            const settling = t < 0.65 || t > 3.35;
            expect(Math.abs(x - px)).toBeLessThan(settling ? 0.5 : 0.005);
          }
        }
        prev = feet;
      }
      expect(planted).toBeGreaterThan(100);
    });
  }

  it('starts and stops with the legs together, easing in and out', () => {
    const p = project([{ t: 1, actor: 'kid', do: 'walk', to: { x: 900, y: 640 }, duration: 3 }]);
    for (const t of [1.001, 3.999]) {
      const pose = poseFor(actorAt(p, 'kid', t), t);
      expect(Math.abs(pose.rot.legL! - pose.rot.legR!)).toBeLessThan(1);
    }
    const x = (t: number) => actorAt(p, 'kid', t).x;
    const average = (900 - 200) / 3;
    expect((x(1.05) - x(1)) / 0.05).toBeLessThan(average / 2);
    expect((x(2.55) - x(2.5)) / 0.05).toBeGreaterThan(average);
    expect((x(4) - x(3.95)) / 0.05).toBeLessThan(average / 2);
  });

  it('swings long legs as far as short ones at the same speed, stepping slower', () => {
    const kid = LIBRARY.characters.kid;
    const tall = CharacterSchema.parse({
      ...kid,
      id: 'tall',
      pivots: { legL: [86, 205], legR: [114, 205] },
      bends: { legL: [86, 300], legR: [114, 300] },
    });
    // Steps over 2000 units at 333 units a second, and each step's length in leg lengths.
    const steps = (rig: ReturnType<typeof rigOf>) => {
      let landings = 0;
      let down = false;
      for (let dist = 0; dist <= 2000; dist += 2) {
        const pose = emptyPose();
        stride(rig, pose, 'walk', 0, { dist, total: 2000, time: 6 });
        const now = footPoint(rig, pose, 'legR')[1] >= rig.height - 0.01;
        if (now && !down) landings++;
        down = now;
      }
      return { landings, reach: 2000 / landings / (rig.height - rig.parts.legR.pivot[1]) };
    };
    const short = steps(rigOf(kid));
    const long = steps(rigOf(tall));
    expect(Math.abs(long.reach - short.reach)).toBeLessThan(0.15);
    // Legs half as long again take about two thirds as many steps over the same ground.
    expect(long.landings).toBeLessThan(short.landings * 0.8);
  });

  it('crouches in place on bent knees before a jump, and lands where it was sent', () => {
    const p = project([{ t: 1, actor: 'kid', do: 'jump', to: { x: 400, y: 640 } }]);
    const crouch = actorAt(p, 'kid', 1.1);
    expect(crouch.x).toBe(200);
    expect(poseFor(crouch, 1.1).dy).toBeGreaterThan(10);
    expect(poseFor(crouch, 1.1).bend.legR).toBeGreaterThan(30);
    for (const [, y] of Object.values(worldFeet(crouch, 1.1)))
      expect(Math.abs(y - 640)).toBeLessThan(0.5);
    expect(actorAt(p, 'kid', 2).x).toBe(400);
  });
});

describe('the run', () => {
  const rig = rigOf(LIBRARY.characters.kid);
  // Two cycles of a steady run, as a sheet draws it.
  const cycle = Array.from({ length: 96 }, (_, i) => basePose(rig, 'run', i / 96, 0));
  const legs = ['legL', 'legR'];
  // The shin's slant from straight down, positive back: the thigh's turn and the knee's.
  const shin = (p: ReturnType<typeof basePose>, leg: string) => p.rot[leg]! + (p.bend[leg] ?? 0);

  it('kicks the heel up behind: the thigh back and the shin near level', () => {
    const kicked = cycle.some((p) => legs.some((l) => p.rot[l]! > 5 && shin(p, l) > 70));
    expect(kicked).toBe(true);
  });

  it('drives the knee up in front, further forward than the foot lands', () => {
    // A foot lands with its leg as far forward as a stride swings it (0.8 of the gait's 40°).
    const forward = Math.min(...cycle.flatMap((p) => legs.map((l) => p.rot[l]!)));
    expect(forward).toBeLessThan(-32 - 5);
    // With the knee high the shin hangs from it, folded under, not reaching out flat.
    const high = cycle.flatMap((p) => legs.filter((l) => p.rot[l]! < -32).map((l) => shin(p, l)));
    expect(Math.min(...high)).toBeGreaterThan(-45);
  });

  it('pumps the arms widest as a foot lands: its own side back, the other forward', () => {
    let landings = 0;
    const down = (p: ReturnType<typeof basePose>) =>
      footPoint(rig, p, 'legR')[1] > rig.height - 0.01;
    cycle.forEach((p, i) => {
      // The first moment the right foot is down.
      if (!down(p) || down(cycle[(i + cycle.length - 1) % cycle.length])) return;
      landings++;
      expect(p.rot.armR).toBeGreaterThan(30);
      expect(p.rot.armL).toBeLessThan(-5);
    });
    expect(landings).toBeGreaterThan(0);
    // Not thrown back further as the knee on its side drives up in front, mid-flight.
    expect(Math.max(...cycle.map((p) => p.rot.armR!))).toBeLessThan(50);
  });

  it('leaves both feet off the ground between steps', () => {
    let flying = 0;
    for (const p of cycle) {
      const ys = legs.map((l) => footPoint(rig, p, l)[1]);
      if (Math.max(...ys) < rig.height - 2) flying++;
    }
    expect(flying).toBeGreaterThan(10);
  });
});

describe('weight and follow-through', () => {
  it('turns through a squash instead of mirroring in one frame', () => {
    const p = project([
      { t: 1, actor: 'kid', do: 'walk', to: { x: 600, y: 640 }, duration: 2 },
      { t: 4, actor: 'kid', do: 'walk', to: { x: 300, y: 640 }, duration: 2 },
    ]);
    const sides = [4, 4.05, 4.1, 4.15, 4.25].map((t) => sideOf(actorAt(p, 'kid', t)));
    expect(sides[0]).toBeGreaterThan(0.9);
    expect(Math.abs(sides[2])).toBeLessThan(0.8);
    expect(sides[4]).toBe(-1);
  });

  it('brings an animal round slowly, never thinner than it is seen end-on', () => {
    const p = project([
      { t: 1, actor: 'dog', do: 'walk', to: { x: 600, y: 660 }, duration: 2 },
      { t: 4, actor: 'dog', do: 'walk', to: { x: 300, y: 660 }, duration: 2 },
    ]);
    const side = (t: number) => sideOf(actorAt(p, 'dog', t));
    expect(side(4.1)).toBeGreaterThan(0.75);
    const widths = [4.2, 4.3, 4.35, 4.4, 4.5].map((t) => Math.abs(side(t)));
    expect(Math.min(...widths)).toBeCloseTo(0.45, 2);
    expect(side(4.3)).toBeGreaterThan(0);
    expect(side(4.4)).toBeLessThan(0);
    expect(side(4.75)).toBe(-1);
  });

  it('turns a standing animal on its feet, head first', () => {
    const p = project([{ t: 1, actor: 'dog', set: { facing: 'left' } }]);
    const pose = (t: number) => poseFor(actorAt(p, 'dog', t), t);
    // Early on the head has lifted round toward the way it is going, the body barely so.
    expect(pose(1.2).rot.head).toBeLessThan(-8);
    expect(Math.abs(sideOf(actorAt(p, 'dog', 1.2)))).toBeGreaterThan(0.6);
    // One diagonal pair steps, then the other.
    const lifted = (t: number) =>
      RIGS.quadruped.feet.filter((leg) => footPoint(RIGS.quadruped, pose(t), leg)[1] < 196);
    expect(lifted(1.2).sort()).toEqual(['legBL', 'legFR']);
    expect(lifted(1.5).sort()).toEqual(['legBR', 'legFL']);
    expect(lifted(1.8)).toEqual([]);
  });

  it('turns a person round with the face, coming through front-on', () => {
    const p = project([
      { t: 1, actor: 'kid', do: 'walk', to: { x: 600, y: 640 }, duration: 2 },
      { t: 4, actor: 'kid', do: 'walk', to: { x: 300, y: 640 }, duration: 2 },
    ]);
    const at = (t: number) => actorAt(p, 'kid', t);
    // Walking, a person turns past three-quarters toward the way they go.
    expect(poseFor(at(2), 2).yaw).toBeGreaterThan(1.2);
    expect(poseFor(at(3.5), 3.5).yaw).toBe(1);
    // Mid-turn the body only narrows; the face looks out of the screen.
    expect(Math.abs(sideOf(at(4.1)))).toBeGreaterThan(0.7);
    expect(poseFor(at(4.1), 4.1).yaw).toBeLessThan(0.2);
    expect(poseFor(at(4.25), 4.25).yaw).toBeGreaterThan(1);
  });

  it('pops a bubble in past full size and out again', () => {
    expect(bubblePop(0.03).scale).toBeLessThan(0.7);
    expect(bubblePop(0.2).scale).toBeGreaterThan(1);
    expect(bubblePop(1, 0.05).scale).toBeLessThan(1);
    expect(bubblePop(1, 5)).toEqual({ scale: 1, opacity: 1 });
  });

  it('swings a tail behind a start, and renders the same frame in any order', () => {
    const actions = [{ t: 1, actor: 'dog', do: 'walk', to: { x: 900, y: 660 }, duration: 3 }];
    const p = project(actions);
    const shot = p.shots[0];
    const tail = (t: number) => {
      const a = actorAt(p, 'dog', t);
      const pose = poseFor(a, t);
      const before = pose.rot.tail ?? 0;
      applySprings(p, shot, a, pose, t);
      // A quadruped's tail is a chain: the swing goes on its links (`curl`), not its root.
      const curl = (pose.curl?.tail ?? []).reduce((sum, v) => sum + v, 0);
      return (pose.rot.tail ?? 0) - before + curl;
    };
    expect(Math.abs(tail(0.9))).toBeLessThan(0.5); // standing still: at rest
    const swing = Math.max(...[1.1, 1.2, 1.3, 1.4].map((t) => Math.abs(tail(t))));
    expect(swing).toBeGreaterThan(2);

    // In order, frame by frame, versus one frame of a fresh copy.
    for (let t = 0; t < 3; t += 1 / 24) composeFrame(p, shot, t);
    const fresh = structuredClone(project(actions));
    expect(composeFrame(fresh, fresh.shots[0], 3)).toBe(composeFrame(p, shot, 3));
  });

  it("swings a kid's hung pigtails about their ties as she sets off", () => {
    const p = project([{ t: 1, actor: 'kid', do: 'walk', to: { x: 900, y: 660 }, duration: 3 }]);
    const shot = p.shots[0];
    const pigtail = (t: number) => {
      const a = actorAt(p, 'kid', t);
      const pose = poseFor(a, t);
      applySprings(p, shot, a, pose, t);
      // Turned, as a part the rig places, rather than swayed in place.
      expect(pose.off.pigtailR).toBeUndefined();
      return pose.rot.pigtailR ?? 0;
    };
    expect(Math.abs(pigtail(0.9))).toBeLessThan(0.5);
    const swing = Math.max(...[1.1, 1.2, 1.3, 1.4, 1.5].map((t) => Math.abs(pigtail(t))));
    expect(swing).toBeGreaterThan(2);
  });

  it('breathes a body in full and barely moves a prop the size of the frame', () => {
    // A quarter of the 3.6 s breath in: the chest at its highest.
    const heave = (height: number) =>
      (basePose(RIGS.simple, 'idle', 0.9, 0, undefined, height).sy - 1) * height;
    expect(heave(200)).toBeCloseTo(3, 1);
    expect(heave(400)).toBeCloseTo(6, 1);
    expect(Math.abs(heave(2040))).toBeLessThan(1.5);
  });

  it('blinks twice now and then', () => {
    const parts = { eyes: { open: 'o', closed: 'c' } };
    let runs = 0;
    let doubles = 0;
    let last = -10;
    let wasClosed = false;
    for (let t = 0; t < 120; t += 0.01) {
      const closed =
        resolveFace(parts, { emotion: 'neutral', overrides: {}, talking: false, t, phase: 0.4 })
          .eyes === 'closed';
      if (closed && !wasClosed) {
        if (t - last < 0.5) doubles++;
        else runs++;
        last = t;
      }
      wasClosed = closed;
    }
    expect(doubles).toBeGreaterThan(2);
    expect(doubles).toBeLessThan(runs);
  });
});

describe('knees', () => {
  const seated = (actions: unknown[], cast: Record<string, unknown>) => {
    const p = project(actions, cast);
    const park = SceneSchema.parse(LIBRARY.scenes.park);
    // A low stool: a kid's feet reach the floor from it.
    park.anchors.stool = { x: 600, y: 610, scale: 1, floor: 640 };
    return { ...p, scenes: { park } };
  };
  const feetY = (a: ActorState, t: number) => Object.values(worldFeet(a, t)).map(([, y]) => y);

  it('sits on the ground over a moment, knees bent, the feet on it all the way down', () => {
    const p = project([{ t: 1, actor: 'kid', do: 'sit' }]);
    expect(actorAt(p, 'kid', 1.2).sit).toBeGreaterThan(0.2);
    expect(actorAt(p, 'kid', 1.2).sit).toBeLessThan(0.8);
    for (const t of [1.05, 1.15, 1.25, 1.35, 2])
      for (const y of feetY(actorAt(p, 'kid', t), t)) expect(Math.abs(y - 640)).toBeLessThan(1.5);
    const sat = actorAt(p, 'kid', 2);
    expect(sat).toMatchObject({ sit: 1, seat: 0 });
    expect(poseFor(sat, 2).bend.legR).toBeGreaterThan(20);
  });

  it("puts the feet on the floor under a seat: the anchor's floor, else where it stood", () => {
    const p = seated([{ t: 0, actor: 'kid', do: 'sit', to: 'stool' }], { kid: { at: 'stool' } });
    const a = actorAt(p, 'kid', 1);
    expect(a.seat).toBe(30);
    for (const y of feetY(a, 1)) expect(Math.abs(y - 640)).toBeLessThan(1.5);
    // Sat down onto a seat with no floor given: the floor is where the kid stood.
    const box = project([{ t: 0, actor: 'kid', do: 'sit', to: { x: 300, y: 600 } }], {
      kid: { at: { x: 280, y: 640 } },
    });
    expect(actorAt(box, 'kid', 1).seat).toBe(40);
  });

  it('opens a shot sat on a seat far above its floor without climbing down to it first', () => {
    const p = seated([{ t: 0, actor: 'kid', do: 'sit', to: 'branch', duration: 0.05 }], {
      kid: { at: 'branch' },
    });
    // A branch high in a tree: well over the distance a sit walks across to its seat.
    p.scenes.park.anchors.branch = { x: 600, y: 300, scale: 1, floor: 640 };
    for (const t of [0.1, 0.8, 1.5, 3])
      expect(actorAt(p, 'kid', t)).toMatchObject({ x: 600, y: 300, seat: 340, sit: 1 });
  });

  it('opens asleep on a cot and gets up onto the floor in front, never onto its top', () => {
    const onCot = (actions: unknown[]) => {
      const p = seated([{ t: 0, actor: 'kid', do: 'lie', to: 'cot', duration: 0.05 }, ...actions], {
        kid: { at: { x: 600, y: 640 } },
      });
      p.scenes.park.anchors.cot = { x: 600, y: 600, scale: 1, floor: 640 };
      return p;
    };
    const feet = (p: Project, t: number) => Math.max(...feetY(actorAt(p, 'kid', t), t));
    // Straight up, or sat up first: either way the legs swing down to the floor.
    const up = onCot([{ t: 2, actor: 'kid', do: 'stand' }]);
    const sitUp = onCot([
      { t: 2, actor: 'kid', do: 'sit' },
      { t: 3, actor: 'kid', do: 'stand' },
    ]);
    // Lying on it from the first frame: no walk up onto its top, no frame stood at the cut.
    expect(actorAt(up, 'kid', 0)).toMatchObject({ x: 600, y: 600, lie: 1 });
    for (const t of [3.35, 3.5, 3.65, 4]) expect(feet(up, t)).toBeGreaterThan(630);
    expect(Math.abs(feet(sitUp, 5) - 640)).toBeLessThan(1.5);
  });

  it('gets up off furniture it was cast on onto the floor in front, never onto its top', () => {
    const feet = (p: Project, t: number) => Math.max(...feetY(actorAt(p, 'kid', t), t));
    const onStool = seated(
      [
        { t: 0, actor: 'kid', do: 'sit', to: 'stool', duration: 0.05 },
        { t: 2, actor: 'kid', do: 'stand' },
        { t: 3, actor: 'kid', do: 'walk', to: { x: 300, y: 640 } },
      ],
      { kid: { at: 'stool' } }
    );
    expect(actorAt(onStool, 'kid', 1)).toMatchObject({ x: 600, y: 610, seat: 30, sit: 1 });
    for (const t of [1, 2.6, 3.5]) expect(Math.abs(feet(onStool, t) - 640)).toBeLessThan(1.5);
    expect(actorAt(onStool, 'kid', 2.6)).toMatchObject({ y: 640, seat: 0 });
    // Asleep on a cot it was cast on, with or without `to`: up onto the floor.
    for (const to of [{ to: 'cot' }, {}]) {
      const p = seated(
        [
          { t: 0, actor: 'kid', do: 'lie', duration: 0.05, ...to },
          { t: 2, actor: 'kid', do: 'stand' },
        ],
        { kid: { at: 'cot' } }
      );
      p.scenes.park.anchors.cot = { x: 600, y: 600, scale: 1, floor: 640 };
      expect(Math.abs(feet(p, 4) - 640)).toBeLessThan(1.5);
    }
  });

  it('sits down on a raised seat it jumped up onto, and gets up on it again', () => {
    const p = seated(
      [
        { t: 0, actor: 'kid', do: 'jump', to: 'branch' },
        { t: 1, actor: 'kid', do: 'sit', to: 'branch' },
        { t: 3, actor: 'kid', do: 'stand' },
        { t: 4, actor: 'kid', do: 'jump', to: { x: 600, y: 640 } },
      ],
      { kid: { at: { x: 600, y: 640 } } }
    );
    p.scenes.park.anchors.branch = { x: 600, y: 300, scale: 1, floor: 640 };
    // Standing on the branch it landed on, and again once up: never on the floor under it,
    // where a person climbing onto a seat from the floor has their feet.
    const feet = (t: number) => Math.max(...feetY(actorAt(p, 'kid', t), t));
    for (const t of [1, 3.6]) expect(Math.abs(feet(t) - 300)).toBeLessThan(1.5);
    for (const t of [1.05, 1.15, 1.3, 2, 3.05, 3.2, 3.5]) expect(feet(t)).toBeLessThan(400);
    expect(actorAt(p, 'kid', 3.6)).toMatchObject({ x: 600, y: 300, seat: 0 });
    // The jump down sets off from the branch.
    expect(actorAt(p, 'kid', 4.1).y).toBeLessThan(400);
  });

  it('sits onto a raised seat from the floor, and gets up onto the floor again', () => {
    const p = seated(
      [
        { t: 0, actor: 'kid', do: 'sit', to: 'stool' },
        { t: 2, actor: 'kid', do: 'stand' },
        { t: 3, actor: 'kid', do: 'walk', to: { x: 300, y: 640 } },
      ],
      { kid: { at: { x: 600, y: 640 } } }
    );
    // A foot on the floor and none through it (walking, the other one swings).
    const onFloor = (t: number, q = p) => {
      const feet = feetY(actorAt(q, 'kid', t), t);
      expect(Math.abs(Math.max(...feet) - 640)).toBeLessThan(1.5);
    };
    // Never standing on the stool: from the first frame of the sit, and all through it.
    for (const t of [0, 0.1, 0.2, 0.3, 1]) onFloor(t);
    // Up again, it stands on the floor in front of the stool and walks off from there.
    for (const t of [2.1, 2.3, 2.6, 3.5]) onFloor(t);
    expect(actorAt(p, 'kid', 2.6)).toMatchObject({ y: 640, seat: 0 });
    // Setting off straight from the stool, it gets up first, then walks along the floor.
    const off = seated(
      [
        { t: 0, actor: 'kid', do: 'sit', to: 'stool' },
        { t: 2, actor: 'kid', do: 'walk', to: { x: 300, y: 640 } },
      ],
      { kid: { at: { x: 600, y: 640 } } }
    );
    for (const t of [2.1, 2.3, 2.6, 3]) onFloor(t, off);
  });

  /**
   * The biggest jump from one frame to the next, over [t0, t1], of where it stands: a
   * person's feet are `seat` below the seat until sat on it, an animal stands on it.
   */
  const biggestStep = (p: Project, id: string, t0: number, t1: number) => {
    const stand = (a: ActorState) =>
      [a.x, a.y + (a.character.rig === 'humanoid' ? a.seat * (1 - a.sit) : 0)] as const;
    let most = 0;
    for (let t = t0; t < t1; t += 1 / 24) {
      const [a, b] = [stand(actorAt(p, id, t)), stand(actorAt(p, id, t + 1 / 24))];
      most = Math.max(most, Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    }
    return most;
  };

  it('walks across to a seat before sitting on it, rather than jumping there', () => {
    const p = seated([{ t: 0, actor: 'kid', do: 'sit', to: 'stool' }], {
      kid: { at: { x: 200, y: 640 } },
    });
    const going = actorAt(p, 'kid', 1);
    expect(going).toMatchObject({ locomotion: 'walk', sit: 0, seat: 0 });
    expect(going.x).toBeGreaterThan(200);
    expect(going.x).toBeLessThan(600);
    expect(actorAt(p, 'kid', 3)).toMatchObject({ x: 600, y: 610, seat: 30, sit: 1 });
    expect(biggestStep(p, 'kid', 0, 3)).toBeLessThan(15);
    // Its feet stay on the floor as it gets there and sits.
    for (const t of [1.8, 1.9, 2.1, 3])
      for (const y of feetY(actorAt(p, 'kid', t), t)) expect(Math.abs(y - 640)).toBeLessThan(1.5);
  });

  it('has an animal hop up onto a raised seat and down off it again', () => {
    const p = seated(
      [
        { t: 0, actor: 'dog', do: 'sit', to: 'sofa' },
        { t: 5, actor: 'dog', do: 'stand' },
        { t: 6.5, actor: 'dog', do: 'walk', to: { x: 200, y: 660 } },
      ],
      {}
    );
    p.scenes.park.anchors.sofa = { x: 600, y: 570, scale: 1, floor: 660 };
    const hopping = (t: number) => actorAt(p, 'dog', t).verbs.some((v) => v.verb === 'jump');
    // Across the floor, then up: walking at first, hopping before it sits.
    expect(actorAt(p, 'dog', 1)).toMatchObject({ locomotion: 'walk', y: expect.closeTo(660, 0) });
    const up = [...Array(80).keys()].map((i) => i / 20).filter(hopping);
    expect(up.length).toBeGreaterThan(0);
    expect(actorAt(p, 'dog', up[0]).sit).toBe(0);
    expect(actorAt(p, 'dog', 4.5)).toMatchObject({ x: 600, y: 570, sit: 1 });
    // Up on its feet on the seat, then down onto the floor before it walks off.
    expect(hopping(5.8)).toBe(true);
    expect(actorAt(p, 'dog', 6.5)).toMatchObject({ x: 600, y: 660, seat: 0 });
    expect(biggestStep(p, 'dog', 0, 8)).toBeLessThan(20);
  });

  it("sits a long kurta's hem on the ground rather than through it", () => {
    // The kid's dress ends 28 under the hips: on the ground she sits on it.
    const p = project([{ t: 0, actor: 'kid', do: 'sit' }]);
    const pose = poseFor(actorAt(p, 'kid', 1), 1);
    const hem = RIGS.humanoid.height + pose.sy * (300 - RIGS.humanoid.height) + pose.dy;
    expect(Math.abs(hem - RIGS.humanoid.height)).toBeLessThan(2);
    // On the stool it sits on the hips, as everyone does, and the dress hangs over the edge.
    const stool = seated([{ t: 0, actor: 'kid', do: 'sit', to: 'stool' }], {
      kid: { at: 'stool' },
    });
    const up = poseFor(actorAt(stool, 'kid', 1), 1);
    const hips = RIGS.humanoid.parts.legR.pivot[1];
    const seatY = RIGS.humanoid.height + up.sy * (hips + 12 - RIGS.humanoid.height) + up.dy;
    expect(Math.abs(seatY - RIGS.humanoid.height)).toBeLessThan(2);
  });

  it('draws a bent leg as one shape: both outlines before either fill', () => {
    const p = project([{ t: 1, actor: 'kid', do: 'sit' }]);
    expect(composeFrame(p, p.shots[0], 0.5)).not.toContain('tk-bend-kid-legR');
    const svg = composeFrame(p, p.shots[0], 2);
    const leg = svg.slice(svg.indexOf("class='part-legR'"));
    const at = (k: string) => leg.indexOf(`url(#tk-bend-kid-legR-${k})`);
    expect(at('ul')).toBeGreaterThan(-1);
    expect(at('ul')).toBeLessThan(at('ll'));
    expect(at('ll')).toBeLessThan(at('uf'));
    expect(at('uf')).toBeLessThan(at('lf'));
  });

  it('lifts a swinging foot by bending the knee; only a person gives on a planted leg', () => {
    const p = project(
      [
        { t: 0.5, actor: 'kid', do: 'walk', to: { x: 1000, y: 640 }, duration: 3 },
        { t: 0.5, actor: 'dog', do: 'walk', to: { x: 1000, y: 660 }, duration: 3 },
      ],
      { kid: { at: { x: 200, y: 640 } } }
    );
    const most = (id: string, legs: string[]) => {
      let m = 0;
      for (let t = 0.6; t < 3.4; t += 0.05) {
        const pose = poseFor(actorAt(p, id, t), t);
        for (const leg of legs) m = Math.max(m, pose.bend[leg] ?? 0);
      }
      return m;
    };
    expect(most('kid', ['legL', 'legR'])).toBeGreaterThan(30);
    expect(most('dog', ['legFL', 'legFR', 'legBL', 'legBR'])).toBeGreaterThan(15);
    // A dog's planted legs stay straight: at mid-stance every foot on the line is unbent.
    for (let t = 0.6; t < 3.4; t += 0.05) {
      const a = actorAt(p, 'dog', t);
      const pose = poseFor(a, t);
      const feet = worldFeet(a, t);
      for (const [leg, [, y]] of Object.entries(feet))
        if (Math.abs(y - 660) < 0.01) expect(pose.bend[leg] ?? 0).toBe(0);
    }
  });
});

describe('lying down', () => {
  it('sits first, then lies back; standing up sits up first', () => {
    const p = project([
      { t: 1, actor: 'kid', do: 'lie' },
      { t: 4, actor: 'kid', do: 'stand' },
    ]);
    const at = (t: number) => actorAt(p, 'kid', t);
    expect(at(1.3).lie).toBe(0);
    expect(at(1.3).sit).toBeGreaterThan(0.5);
    expect(at(2.5).lie).toBe(1);
    expect(poseFor(at(2.5), 2.5).rot.torso).toBeCloseTo(-90);
    // Getting up: lies less first, still sat, then stands.
    expect(at(4.5).lie).toBeLessThan(1);
    expect(at(4.5).sit).toBe(1);
    expect(at(5.6).lie).toBe(0);
    expect(at(5.6).sit).toBe(0);
  });

  it('takes its duration, so a shot can open with someone already lying or sat', () => {
    const p = project([
      { t: 0, actor: 'kid', do: 'lie', duration: 0.05 },
      { t: 0, actor: 'dog', do: 'sit', duration: 0.05 },
      { t: 2, actor: 'kid', do: 'stand', duration: 2.6 },
    ]);
    expect(actorAt(p, 'kid', 0.06).lie).toBe(1);
    expect(actorAt(p, 'dog', 0.06).sit).toBe(1);
    // Getting up over twice the default time: still lying a little after the default.
    expect(actorAt(p, 'kid', 3.3).lie).toBeGreaterThan(0);
    expect(actorAt(p, 'kid', 4.7).sit).toBe(0);
  });

  it('gets up before walking off, rather than sliding up off the floor', () => {
    const p = project([
      { t: 0, actor: 'kid', do: 'lie', duration: 0.05 },
      { t: 1, actor: 'kid', do: 'walk', to: { x: 900, y: 640 } },
    ]);
    const at = (t: number) => actorAt(p, 'kid', t);
    const x0 = at(1).x;
    // Sitting up, then standing, on the spot: 0.9 s and 0.4 s.
    expect(at(1.5).lie).toBeGreaterThan(0);
    expect(at(2).sit).toBeGreaterThan(0);
    expect(at(2.25).x).toBe(x0);
    expect(at(2.25).locomotion).toBe('idle');
    // Up, it sets off, and arrives as late as it got up.
    expect(at(2.6).sit).toBe(0);
    expect(at(2.6).locomotion).toBe('walk');
    expect(at(2.6).x).toBeGreaterThan(x0);
  });

  it('puts the bubble at the head and stretches the shadow along the body', () => {
    const p = project([{ t: 0, actor: 'kid', do: 'lie' }]);
    const standing = actorAt(p, 'kid', 0);
    const lying = actorAt(p, 'kid', 2);
    const up = actorHeadTop(standing, poseFor(standing, 0));
    const down = actorHeadTop(lying, poseFor(lying, 2));
    // Facing right, the head lies behind the hips, near the ground.
    expect(down.x).toBeLessThan(up.x - 80);
    expect(down.y).toBeGreaterThan(up.y + 120);
    expect(poseFor(lying, 2).shadow?.scale).toBeGreaterThan(2);
  });

  it('lays a four-legged animal on its belly with its head down', () => {
    const p = project([{ t: 0, actor: 'dog', do: 'lie' }]);
    const a = actorAt(p, 'dog', 2);
    const pose = poseFor(a, 2);
    expect(pose.rot.body ?? 0).toBeCloseTo(0);
    expect(pose.off.body[1]).toBeGreaterThan(40);
    for (const [, y] of Object.values(worldFeet(a, 2))) expect(y).toBeLessThan(662);
    // The head comes down on its neck rather than tipping onto its face, and the chin
    // stays up off the front paws, which reach out in front on the floor where they show.
    expect(pose.off.head[1]).toBeGreaterThan(5);
    expect(pose.rot.head).toBeLessThan(40);
    const feet = worldFeet(a, 2);
    const shoulder = toRoot(RIGS.quadruped, pose, 'body', RIGS.quadruped.parts.legFR.pivot);
    const k = (a.character.height / RIGS.quadruped.height) * a.scale;
    const ahead = (x: number) => (x - a.x) / k + RIGS.quadruped.width / 2 - shoulder[0];
    expect(ahead(feet.legFR[0])).toBeGreaterThan(20);
    expect(Math.abs(feet.legFR[1] - 660)).toBeLessThan(1.5);
    // The near hind leg folds on the flank with its paw on the floor, drawn whole, since a
    // line only where it leaves the body would leave none.
    expect(Math.abs(feet.legBR[1] - 660)).toBeLessThan(1.5);
    expect(pose.loose).toEqual(['legBR']);
    // Hooves fold back under the chest instead.
    const tucked = emptyPose();
    const deer = rigOf({ rig: 'quadruped', belly: 140, hooves: true });
    applyVerb(deer, tucked, 'sit', 1);
    applyVerb(deer, tucked, 'lie', 1);
    const hoof = footPoint(deer, tucked, 'legFR');
    expect(hoof[0]).toBeLessThan(toRoot(deer, tucked, 'body', deer.parts.legFR.pivot)[0] + 10);
    expect(hoof[1]).toBeLessThan(deer.height);
    expect(tucked.loose).toBeUndefined();
    // A belly drawn higher (a deer's) comes down further, onto the floor.
    const drop = (belly?: number) => {
      const lying = emptyPose();
      applyVerb(rigOf({ rig: 'quadruped', belly }), lying, 'sit', 1);
      applyVerb(rigOf({ rig: 'quadruped', belly }), lying, 'lie', 1);
      return lying.off.body[1];
    };
    expect(drop(140) - drop()).toBeCloseTo(12);
  });
});

describe('people', () => {
  it('stands three-quarters on: face and body narrowed toward the facing, flat at yaw 0', () => {
    const a = actorAt(project([]), 'kid', 1);
    const pose = poseFor(a, 1);
    const turn = (svg: string, part: string) => {
      const tf = svg.match(new RegExp(`class='part-${part}' transform='([^']*)'`))?.[1] ?? '';
      const [, dx = '0'] = tf.match(/translate\(([-\d.]+) 0\) scale/) ?? [];
      const [, sx = '1'] = tf.match(/scale\(([\d.]+) 1\)/) ?? [];
      return { dx: Number(dx), sx: Number(sx) };
    };
    const svg = characterBody(a.character, pose);
    // Nose, eyes and mouth go round together, toward the way it faces.
    const face = turn(svg, 'face');
    expect(face.dx).toBeGreaterThan(20);
    expect(face.sx).toBeLessThan(0.95);
    for (const part of ['eyes', 'mouth']) expect(turn(svg, part)).toEqual(face);
    expect(turn(svg, 'head').sx).toBe(1);
    expect(turn(svg, 'torso').sx).toBeLessThan(0.95);
    // The far shoulder and the near hip tuck in.
    const rig = RIGS.humanoid;
    expect(toRoot(rig, pose, 'armL', rig.parts.armL.pivot)[0]).toBeGreaterThan(
      rig.parts.armL.pivot[0]
    );
    expect(toRoot(rig, pose, 'legR', rig.parts.legR.pivot)[0]).toBeLessThan(
      rig.parts.legR.pivot[0]
    );
    pose.yaw = 0;
    expect(turn(characterBody(a.character, pose), 'face').sx).toBe(1);
  });

  it('bends the elbows: more as an arm swings forward, held bent to run', () => {
    const p = project(
      [
        { t: 0.5, actor: 'kid', do: 'walk', to: { x: 900, y: 640 }, duration: 3 },
        { t: 4, actor: 'kid', do: 'run', to: { x: 300, y: 640 }, duration: 1.5 },
      ],
      { kid: { at: { x: 200, y: 640 } } }
    );
    let forward = 0;
    let back = 0;
    for (let t = 1; t < 3; t += 0.05) {
      const pose = poseFor(actorAt(p, 'kid', t), t);
      for (const arm of ['armL', 'armR']) {
        if (pose.rot[arm] < -10) forward = Math.min(forward, pose.bend[arm]);
        if (pose.rot[arm] > 10) back = Math.min(back, pose.bend[arm]);
      }
    }
    expect(forward).toBeLessThan(back - 5);
    expect(back).toBeGreaterThan(-15);
    const run = poseFor(actorAt(p, 'kid', 4.75), 4.75);
    expect(run.bend.armL).toBeLessThan(-60);
    expect(run.bend.armR).toBeLessThan(-60);
    // Standing still the arms hang, all but straight.
    expect(poseFor(actorAt(p, 'kid', 0.2), 0.2).bend.armR).toBeGreaterThan(-10);
  });

  it('swings each arm against the leg drawn on its side, whatever the legs are named', () => {
    // Drawn three-quarters, the near arm and the near leg are on the left: armL and legR.
    const kid = LIBRARY.characters.kid;
    const p = project([{ t: 0.5, actor: 'kid', do: 'walk', to: { x: 900, y: 640 }, duration: 3 }], {
      kid: { at: { x: 200, y: 640 } },
    });
    p.characters.kid = CharacterSchema.parse({
      ...kid,
      nearArm: 'armL',
      pivots: { legL: [114, 272], legR: [86, 272] },
      bends: { legL: [114, 330], legR: [86, 330] },
    });
    let swung = 0;
    for (let t = 1; t < 3; t += 0.05) {
      const pose = poseFor(actorAt(p, 'kid', t), t);
      if (Math.abs(pose.rot.legR) < 5) continue;
      swung++;
      expect(Math.sign(pose.rot.armL)).toBe(-Math.sign(pose.rot.legR));
      expect(Math.sign(pose.rot.armR)).toBe(-Math.sign(pose.rot.legL));
    }
    expect(swung).toBeGreaterThan(10);
  });

  it('turns the body with the face: narrower, the far shoulder and hip tucked in', () => {
    const p = project([]);
    const a = actorAt(p, 'kid', 1);
    const pose = poseFor(a, 1);
    const rig = RIGS.humanoid;
    expect(toRoot(rig, pose, 'armL', rig.parts.armL.pivot)[0]).toBeGreaterThan(77);
    expect(toRoot(rig, pose, 'legR', rig.parts.legR.pivot)[0]).toBeLessThan(113);
    expect(characterBody(a.character, pose)).toMatch(
      /class='part-torso' transform='[^']*scale\(0\.88 1\)/
    );
  });

  it('is seen from behind walking into the screen, and face on walking out of it', () => {
    const p = project(
      [
        { t: 0.5, actor: 'kid', do: 'walk', to: { x: 420, y: 440 }, duration: 2 },
        { t: 3, actor: 'kid', do: 'walk', to: { x: 400, y: 640 }, duration: 2 },
        { t: 5.5, actor: 'kid', do: 'walk', to: { x: 900, y: 640 }, duration: 2 },
      ],
      { kid: { at: { x: 400, y: 640 } } }
    );
    const away = actorAt(p, 'kid', 1.5);
    expect(away.view).toBe(-1);
    const back = poseFor(away, 1.5);
    expect(back.back).toBe(true);
    expect(back.face.head).toBe('back');
    const svg = characterBody(away.character, back);
    expect(svg).not.toContain("class='part-eyes'");
    expect(svg).not.toContain("class='part-mouth'");
    // Turned round at the start of the move, and back again at the end.
    expect(actorAt(p, 'kid', 0.6).view).toBeGreaterThan(-0.6);
    expect(actorAt(p, 'kid', 2.9).view).toBe(0);
    const toward = actorAt(p, 'kid', 4);
    expect(toward.view).toBe(1);
    expect(poseFor(toward, 4).yaw).toBe(0);
    expect(poseFor(toward, 4).face.head).toBe('default');
    // Face on, what hangs behind the head goes behind the body; across, it lies over it.
    const order = (a: ActorState, t: number) => {
      const svg = characterBody(a.character, poseFor(a, t));
      return svg.indexOf("class='part-pigtailL'") < svg.indexOf("class='part-torso'");
    };
    expect(order(toward, 4)).toBe(true);
    // Half way round, it is behind the body and fading out where it was, not swapped over.
    const half = { ...toward, view: 0.5 };
    const mid = characterBody(half.character, poseFor(half, 4));
    const tails = mid.match(/<g class='part-pigtailL'[^>]*>/g) ?? [];
    expect(tails).toHaveLength(2);
    expect(mid.indexOf("class='part-pigtailL'")).toBeLessThan(mid.indexOf("class='part-torso'"));
    expect(tails[0]).not.toContain('opacity');
    expect(Number(tails[1].match(/opacity='([\d.]+)'/)?.[1])).toBeCloseTo(0.5, 1);
    expect(
      characterBody(toward.character, poseFor(toward, 4)).match(/part-pigtailL/g)
    ).toHaveLength(1);
    expect(order(actorAt(p, 'kid', 7), 7)).toBe(false);
    expect(actorAt(p, 'kid', 6.5).view).toBe(0);
  });

  it('steps under itself walking into the screen, feet still on the ground', () => {
    const p = project([{ t: 0.5, actor: 'kid', do: 'walk', to: { x: 420, y: 440 }, duration: 3 }], {
      kid: { at: { x: 400, y: 640 } },
    });
    for (let t = 1; t < 3; t += 0.05) {
      const a = actorAt(p, 'kid', t);
      const feet = Object.values(worldFeet(a, t));
      const s = (a.character.height / RIGS.humanoid.height) * a.scale;
      // The lower foot is on the line, and the stride is half what it is side-on (about 150).
      expect(Math.max(...feet.map(([, y]) => y))).toBeCloseTo(a.y, 0);
      expect(Math.abs(feet[0][0] - feet[1][0]) / s).toBeLessThan(75);
    }
  });
});

describe('the resting elbow', () => {
  /** An arm 16 wide from the shoulder to the elbow (y 226), its forearm turned `fold` degrees
   * toward the way the engine bends one (the hand to the right). */
  const arm = (sx: number, ex: number, fold: number) => {
    const a = (fold * Math.PI) / 180;
    const [hx, hy] = [ex + 60 * Math.sin(a), 226 + 60 * Math.cos(a)];
    const p = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
    return (
      `<path d='M${p(sx - 8, 170)} L${p(ex - 8, 226)} L${p(hx - 8 * Math.cos(a), hy + 8 * Math.sin(a))} ` +
      `L${p(hx + 8 * Math.cos(a), hy - 8 * Math.sin(a))} L${p(ex + 8, 226)} L${p(sx + 8, 170)} Z' fill='{skin}'/>`
    );
  };
  const kid = (parts: Record<string, string>, extra: Record<string, unknown> = {}) => {
    const c = structuredClone(LIBRARY.characters.kid) as any;
    return CharacterSchema.parse({ ...c, parts: { ...c.parts, ...parts }, ...extra });
  };
  const standing = (c: ReturnType<typeof kid>) => basePose(rigOf(c), 'idle', 0, 0);

  it('bends a straight-drawn hanging arm, as the library draws them', () => {
    for (const c of Object.values(LIBRARY.characters).filter((c) => c.rig === 'humanoid')) {
      const pose = standing(c);
      expect([c.id, pose.bend.armL, pose.bend.armR]).toEqual([c.id, -8, -8]);
    }
    const pose = standing(kid({ armL: arm(76, 73, 0), armR: arm(124, 127, 3) }));
    expect([pose.bend.armL, pose.bend.armR]).toEqual([-8, -8]);
  });

  it('holds an arm drawn bent at least that far as drawn', () => {
    const pose = standing(kid({ armL: arm(76, 73, 0), armR: arm(124, 127, 16) }));
    expect([pose.bend.armL, pose.bend.armR]).toEqual([-8, 0]);
  });

  it('holds the arms a character says are drawn relaxed as drawn, moving as others do', () => {
    const relaxed = kid({}, { relaxed: ['armL', 'armR'] });
    expect(standing(relaxed).bend).toMatchObject({ armL: 0, armR: 0 });
    // Running bends them by as much more than at rest as anyone's; walking, in full stride,
    // by as much as anyone's: a walking arm is never straight.
    const rig = rigOf(relaxed);
    const plain = rigOf(LIBRARY.characters.kid);
    for (const loco of ['walk', 'run'] as const)
      for (let t = 0; t < 1.2; t += 0.1) {
        const a = basePose(rig, loco, t, 0);
        const b = basePose(plain, loco, t, 0);
        for (const side of ['armL', 'armR']) {
          expect(a.rot[side]).toBeCloseTo(b.rot[side], 6);
          expect(a.bend[side]).toBeCloseTo(b.bend[side] + (loco === 'run' ? 8 : 0), 6);
        }
      }
    // Into a walk from standing, the elbow takes up that bend with the stride.
    const p = project([{ t: 0.5, actor: 'kid', do: 'walk', to: { x: 900, y: 640 }, duration: 3 }]);
    p.characters.kid = relaxed;
    const start = poseFor(actorAt(p, 'kid', 0.51), 0.51);
    expect(start.bend.armL).toBeGreaterThan(-1);
  });
});

describe('wings', () => {
  const bird = CharacterSchema.parse({
    id: 'goose',
    name: 'goose',
    rig: 'simple',
    height: 80,
    parts: {
      body: "<ellipse cx='100' cy='160' rx='60' ry='38' fill='#fff'/>",
      wing: {
        spread: "<path d='M100 150 L20 80 L40 150 Z' fill='#eee'/>",
        folded: "<path d='M100 150 L50 150 L80 170 Z' fill='#eee'/>",
      },
    },
    hangs: { wing: { from: 'body', at: [100, 150], front: true } },
    flaps: ['wing'],
  });
  const flight = (): Project => {
    const p = project([{ t: 1, actor: 'goose', do: 'fly', to: { x: 900, y: 200 }, duration: 4 }], {
      goose: { at: { x: 200, y: 300 } },
    });
    p.characters.goose = bird;
    return p;
  };

  it('folds at rest and spreads in the air', () => {
    const p = flight();
    expect(poseFor(actorAt(p, 'goose', 0.5), 0.5).face.wing).toBe('folded');
    expect(poseFor(actorAt(p, 'goose', 2), 2).face.wing).toBe('spread');
  });

  it('beats up and down while flying, and is still at rest', () => {
    const p = flight();
    const angles = Array.from({ length: 24 }, (_, i) => 2 + i / 24).map(
      (t) => poseFor(actorAt(p, 'goose', t), t).rot.wing ?? 0
    );
    expect(Math.max(...angles)).toBeGreaterThan(30);
    expect(Math.min(...angles)).toBeLessThan(-30);
    expect(poseFor(actorAt(p, 'goose', 0.5), 0.5).rot.wing ?? 0).toBe(0);
  });
});

describe('postures', () => {
  const lap = "<rect x='70' y='260' width='110' height='100' fill='#123456'/>";
  const chair = "<rect x='80' y='260' width='60' height='120' fill='#654321'/>";
  const skirted = (floor = true) => {
    const kid = LIBRARY.characters.kid;
    return CharacterSchema.parse({
      ...kid,
      id: 'skirted',
      parts: {
        ...kid.parts,
        legR: { default: kid.parts.legR, ...(floor ? { floor: lap } : {}), sit: chair },
        legL: { default: kid.parts.legL, ...(floor ? { floor: '' } : {}), sit: '' },
      },
    });
  };
  const sitOn = (character: ReturnType<typeof skirted>, seat: number) => {
    const rig = rigOf(character);
    const p = basePose(rig, 'idle', 0, 0);
    applyVerb(rig, p, 'sit', 1, seat);
    takePosture(character, rig, p);
    return p;
  };
  const doing = (action: Record<string, unknown>): Project => {
    const p = project([{ t: 0.5, actor: 'kid', ...action }]);
    p.characters.kid = skirted();
    return p;
  };

  it('swaps the drawn lap in as the body settles onto the floor, its foot on the floor', () => {
    const p = doing({ do: 'sit' });
    const sat = poseFor(actorAt(p, 'kid', 6), 6);
    expect(sat.posed).toEqual({ parts: ['legL', 'legR'], variant: 'floor', f: 1 });
    expect(sat.dy).toBeCloseTo(400 - 360, 0);
    const svg = characterBody(p.characters.kid, sat);
    expect(svg).toContain('#123456');
    expect(svg.match(/part-legR/g)).toHaveLength(1);
    // On the way down the bent legs are still drawn.
    expect(poseFor(actorAt(p, 'kid', 0.6), 0.6).posed).toBeUndefined();
  });

  it('sits on a seat about as high as the drawing, cross-legged on a low one', () => {
    const kid = skirted();
    const on = (seat: number) => sitOn(kid, seat);
    // Drawn with the feet 380 down the box: a seat 380 - 272 - 12 = 96 high.
    expect(on(100).posed?.variant).toBe('sit');
    // On a ledge the lap's lowest point is on it; on a high stool the legs stay bent.
    const ledge = on(40);
    expect(ledge.posed?.variant).toBe('floor');
    expect(ledge.dy).toBeCloseTo(400 - 360, 0);
    expect(on(200).posed).toBeUndefined();
  });

  it('rests both hands on a drawn lap, not past it on the bent thighs', () => {
    const kid = skirted();
    const rig = rigOf(kid);
    const front = Math.max(rig.parts.legL.pivot[0], rig.parts.legR.pivot[0]);
    const hip = rig.parts.legR.pivot[1];
    // Read across the drawing at the hips: the chair's lap reaches x 140.
    expect(rig.lap).toEqual({ reach: 140 - front, bottom: 380 });
    const p = basePose(rig, 'idle', 0, 0);
    applyVerb(rig, p, 'sit', 1, 100);
    for (const grip of [rig.hold, rig.farHold!]) {
      const [sx] = rig.parts[grip.part].pivot;
      const leg = ['legL', 'legR'].reduce((a, b) =>
        Math.abs(rig.parts[a].pivot[0] - sx) <= Math.abs(rig.parts[b].pivot[0] - sx) ? a : b
      );
      const [x, y] = toRoot(rig, p, grip.part, grip.point);
      // Most of the way along its own thigh to the drawn knee (the turned body steps it in a little).
      expect(Math.abs(x + p.dx - (rig.parts[leg].pivot[0] + 0.7 * rig.lap!.reach))).toBeLessThan(3);
      expect(Math.abs(y - hip)).toBeLessThan(3);
    }
    // With no drawn lap the hands keep their place on the bent thighs.
    const bent = basePose(RIGS.humanoid, 'idle', 0, 0);
    applyVerb(RIGS.humanoid, bent, 'sit', 1, 100);
    expect(bent.rot.armR).toBe(-10);
  });

  it('sits a lap drawn meeting the seat lower down to it, the hands that much lower', () => {
    // Drawn meeting the seat 18 under the hips (272), not 12: 380 - 272 - 18 = 90 high.
    const kid = CharacterSchema.parse({ ...skirted(false), lapSeat: 290 });
    const rig = rigOf(kid);
    const hip = rig.parts.legR.pivot[1];
    expect(rig.lap).toEqual({
      reach: 140 - Math.max(rig.parts.legL.pivot[0], rig.parts.legR.pivot[0]),
      bottom: 380,
      seat: 18,
    });
    const p = sitOn(kid, 90);
    expect(p.posed?.variant).toBe('sit');
    // The hips 18 over the seat, where 12 would put them 6 lower in the picture.
    expect(p.dy).toBeCloseTo(400 - hip - 18, 5);
    for (const grip of [rig.hold, rig.farHold!]) {
      const [, y] = toRoot(rig, p, grip.part, grip.point);
      expect(Math.abs(y - (hip + 6))).toBeLessThan(2);
    }
  });

  it('rests a hand on a lap beyond its reach with the upper arm hanging, the elbow bent', () => {
    // A long lap drawn meeting the seat far down: the knees out at x 190, the lap 40 under the hips.
    const kid = LIBRARY.characters.kid;
    const long = "<rect x='70' y='260' width='120' height='120' fill='#654321'/>";
    const c = CharacterSchema.parse({
      ...kid,
      lapSeat: 312,
      parts: {
        ...kid.parts,
        legR: { default: kid.parts.legR, sit: long },
        legL: { default: kid.parts.legL, sit: '' },
      },
    });
    const rig = rigOf(c);
    const p = sitOn(c, 380 - 272 - 40);
    expect(p.posed?.variant).toBe('sit');
    for (const arm of ['armL', 'armR']) {
      const [sx, sy] = toRoot(rig, p, arm, rig.parts[arm].pivot);
      const [ex, ey] = toRoot(rig, p, arm, rig.bends[arm]);
      // No more than 5 degrees forward of straight down, and bent at the elbow.
      expect(Math.atan2(ex - sx, ey - sy) * (180 / Math.PI)).toBeLessThan(5.5);
      expect(p.bend[arm]!).toBeLessThan(-15);
    }
  });

  it('points from a seat with the elbow straight, not bent as it rested on the lap', () => {
    const kid = skirted();
    const rig = rigOf(kid);
    const p = sitOn(kid, 100);
    expect(p.bend.armR!).toBeLessThan(-20);
    applyVerb(rig, p, 'point', 0.5, 0, undefined, 2);
    expect(Math.abs(p.bend.armR!)).toBeLessThan(8);
    expect(p.rot.armR!).toBeLessThan(-85);
  });

  it('hangs an arm from the shoulder the drawn sit has (`armR.sit`), resting and pointing', () => {
    const base = skirted(false);
    const [px, py] = rigOf(base).parts.armR.pivot;
    // Drawn side-on sitting, the shoulder 30 further back and 4 lower than the standing one.
    const kid = CharacterSchema.parse({ ...base, pivots: { 'armR.sit': [px - 30, py + 4] } });
    const rig = rigOf(kid);
    expect(rig.parts.armR.pivot).toEqual([px, py]);
    expect(rig.lap?.shoulders).toEqual({ armR: [-30, 4] });
    const shoulder = (p: ReturnType<typeof sitOn>, arm: string) =>
      toRoot(rig, p, arm, rig.parts[arm].pivot);
    // Where the shoulders are sat with none given (the turned body steps the arms a little).
    const plain = sitOn(base, 100);
    const [sx, sy] = toRoot(rigOf(base), plain, 'armR', [px, py]);
    const p = sitOn(kid, 100);
    expect(shoulder(p, 'armR')[0]).toBeCloseTo(sx - 30, 5);
    expect(shoulder(p, 'armR')[1]).toBeCloseTo(sy + 4, 5);
    expect(shoulder(p, 'armL')).toEqual(toRoot(rigOf(base), plain, 'armL', rig.parts.armL.pivot));
    // The hand still comes down onto the lap, from there.
    const hip = rig.parts.legR.pivot[1];
    expect(Math.abs(toRoot(rig, p, rig.farHold!.part, rig.farHold!.point)[1] - hip)).toBeLessThan(
      3
    );
    // And points from there (the body leans into it, the shoulder with it).
    applyVerb(rig, p, 'point', 0.5, 0, undefined, 2);
    applyVerb(rigOf(base), plain, 'point', 0.5, 0, undefined, 2);
    const [ax, ay] = shoulder(p, 'armR');
    const [bx, by] = toRoot(rigOf(base), plain, 'armR', [px, py]);
    expect(Math.hypot(ax - bx, ay - by)).toBeCloseTo(Math.hypot(30, 4), 5);
    // Standing it hangs from its own pivot.
    const up = basePose(rig, 'idle', 0, 0);
    expect(up.off.armR).toBeUndefined();
    // An arm drawn sitting is drawn where its drawing puts it.
    const drawn = CharacterSchema.parse({
      ...kid,
      parts: {
        ...kid.parts,
        armR: { default: kid.parts.armR, sit: "<rect x='120' y='170' width='16' height='60'/>" },
      },
    });
    const q = sitOn(drawn, 100);
    expect(q.posed?.parts).toContain('armR');
    expect(q.off.armR ?? [0, 0]).toEqual([0, 0]);
  });

  it('rests what it carries in the lap, sat, and gives a drawn sitting arm back to the rig', () => {
    const lantern = CharacterSchema.parse({
      id: 'lantern',
      name: 'Lantern',
      rig: 'simple',
      height: 40,
      parts: { body: "<rect x='60' y='20' width='80' height='180' fill='gold'/>" },
    });
    const base = skirted(false);
    const drawnArm = "<rect x='120' y='170' width='16' height='60' fill='#abcdef'/>";
    const kid = CharacterSchema.parse({
      ...base,
      parts: { ...base.parts, armR: { default: base.parts.armR as string, sit: drawnArm } },
    });
    const sat = (carry: boolean, verbs: unknown[] = []) => {
      const p = project([
        { t: 0, actor: 'kid', do: 'sit', to: { x: 200, y: 540 }, duration: 0.05 },
        ...(carry ? [{ t: 0, actor: 'lantern', attach: 'kid' }] : []),
        ...verbs,
      ]);
      p.characters.kid = kid;
      p.characters.lantern = lantern;
      // A seat 53 above where the kid stands: 96 of its box, as high as the lap is drawn.
      p.shots[0].cast.kid = { ...p.shots[0].cast.kid, at: { x: 200, y: 593 } };
      p.shots[0].cast.lantern = { ...p.shots[0].cast.kid, at: { x: 260, y: 640 } };
      return poseFor(actorAt(p, 'kid', 2), 2);
    };
    // Empty-handed the arm is drawn sitting; carrying, the rig's arm rests on the lap
    // holding it, where the sit put the hand, not held out in front.
    const empty = sat(false);
    expect(empty.posed?.parts).toContain('armR');
    const carrying = sat(true);
    expect(carrying.posed?.parts).not.toContain('armR');
    expect(carrying.posed?.parts).toContain('legR');
    const rig = rigOf(kid);
    const rest = basePose(rig, 'idle', 0, 0);
    applyVerb(rig, rest, 'sit', 1, 100);
    expect(carrying.rot.armR).toBeCloseTo(rest.rot.armR!, 0);
    expect(carrying.bend.armR).toBeCloseTo(rest.bend.armR!, 0);
    // Pointing, the drawn arm gives way too.
    const pointing = sat(false, [{ t: 1, actor: 'kid', do: 'point', duration: 3 }]);
    expect(pointing.posed?.parts).not.toContain('armR');
  });

  it('swaps the bent legs for the drawn lap halfway, never both at once', () => {
    const kid = skirted();
    const body = (f: number) =>
      characterBody(kid, {
        ...basePose(rigOf(kid), 'idle', 0, 0),
        posed: { parts: ['legL', 'legR'], variant: 'sit', f },
      });
    const before = body(0.4);
    const faded = /<g class='part-leg[LR]'[^>]*opacity/;
    expect(before).not.toContain('#654321');
    expect(before).not.toMatch(faded);
    const after = body(0.6);
    expect(after).toContain('#654321');
    expect(after.match(/part-legR/g)).toHaveLength(1);
    expect(after).not.toMatch(faded);
  });

  it('kneels as the drawn lower body, the hand still going to the knee', () => {
    const kid = LIBRARY.characters.kid;
    const knelt = "<rect x='40' y='260' width='120' height='140' fill='#123456'/>";
    const p = project([{ t: 0.5, actor: 'kid', do: 'kneel', duration: 4 }]);
    p.characters.kid = CharacterSchema.parse({
      ...kid,
      parts: {
        ...kid.parts,
        legR: { default: kid.parts.legR, kneel: knelt },
        legL: { default: kid.parts.legL, kneel: '' },
      },
    });
    const down = poseFor(actorAt(p, 'kid', 2.5), 2.5);
    expect(down.posed).toEqual({ parts: ['legL', 'legR'], variant: 'kneel', f: 1 });
    expect(characterBody(p.characters.kid, down)).toContain('#123456');
    // The arms are still the body's own: the holding hand reaches down to the front knee.
    expect(down.rot.armR ?? 0).not.toBe(0);
    // Going down, the bent legs are still drawn; both knees down has no drawing.
    expect(poseFor(actorAt(p, 'kid', 0.6), 0.6).posed).toBeUndefined();
    p.shots[0].actions[0] = { t: 0.5, actor: 'kid', do: 'kneel', duration: 4, knees: 2 } as never;
    expect(poseFor(actorAt(p, 'kid', 2.5), 2.5).posed).toBeUndefined();
  });

  it('kneels on both knees as the drawn lower body (`knees`), the skirt pooled over the shins', () => {
    const kid = LIBRARY.characters.kid;
    // Hips to knees on the floor, the cloth pooled round them and over the shins behind: the
    // lowest point drawn is 60 above the box's foot.
    const knees = "<rect x='30' y='262' width='120' height='78' fill='#123456'/>";
    const sari = "<path d='M 60 250 L 140 250 L 140 390 L 60 390 Z' fill='#c80'/>";
    const p = project([{ t: 0.5, actor: 'kid', do: 'kneel', duration: 4, knees: 2 }]);
    p.characters.kid = CharacterSchema.parse({
      ...kid,
      parts: {
        ...kid.parts,
        legR: { default: kid.parts.legR, knees },
        legL: { default: kid.parts.legL, knees: '' },
        skirt: { default: sari, knees: '' },
        skirtBack: sari,
      },
    });
    const rig = rigOf(p.characters.kid);
    const down = poseFor(actorAt(p, 'kid', 2.5), 2.5);
    expect(down.posed).toEqual({ parts: ['legL', 'legR', 'skirt'], variant: 'knees', f: 1 });
    const svg = characterBody(p.characters.kid, down);
    expect(svg).toContain('#123456');
    // The bent legs and the cloth bent by them give way to the drawing, inside and all.
    expect(svg).not.toContain('#c80');
    // The body comes down until the drawing's lowest point is on the floor, and the knees
    // (hidden under it) are on the floor too, wherever the bends put them.
    expect(340 + down.dy).toBeCloseTo(400, 0);
    for (const leg of ['legL', 'legR']) {
      const [, ky] = toRoot(rig, down, leg, rig.bends[leg]);
      expect(ky + down.dy).toBeCloseTo(400 - 9, 0);
    }
    // Down on one knee it still has no drawing: that is `kneel`.
    p.shots[0].actions[0] = { t: 0.5, actor: 'kid', do: 'kneel', duration: 4 } as never;
    expect(poseFor(actorAt(p, 'kid', 2.5), 2.5).posed).toBeUndefined();
  });

  it('kneels to fit a drawn kneel, wherever the bends put the knees', () => {
    const kid = LIBRARY.characters.kid;
    // Three-quarters (near hip on the left): the thigh out to a knee at x 180, the shin down
    // to the front foot, the drawing's lowest point.
    const knelt =
      "<rect x='60' y='262' width='120' height='38' fill='#123456'/>" +
      "<rect x='150' y='300' width='25' height='85' fill='#123456'/>" +
      "<rect x='150' y='385' width='50' height='10' fill='#123456'/>";
    const down = (knee: number) => {
      const p = project([{ t: 0.5, actor: 'kid', do: 'kneel', duration: 4 }]);
      p.characters.kid = CharacterSchema.parse({
        ...kid,
        pivots: { legL: [114, 272], legR: [86, 272] },
        bends: { legL: [114, knee], legR: [86, knee] },
        parts: {
          ...kid.parts,
          legR: { default: kid.parts.legR, kneel: knelt },
          legL: { default: kid.parts.legL, kneel: '' },
        },
      });
      const rig = rigOf(p.characters.kid);
      const pose = poseFor(actorAt(p, 'kid', 2.5), 2.5);
      const at = (part: string, pt: [number, number]) => {
        const [x, y] = toRoot(rig, pose, part, pt);
        return [x + pose.dx, y + pose.dy];
      };
      return { rig, pose, at };
    };
    const low = down(340);
    const high = down(310);
    // The front knee is read off the drawing: its frontmost point above the shin, the joint
    // no further out than its front edge.
    expect(low.rig.kneel!.knee[1]).toBeCloseTo(285.5, 1);
    expect(low.rig.kneel!.knee[0]).toBeLessThanOrEqual(180);
    expect(low.rig.kneel!.knee[0]).toBeGreaterThan(160);
    // However high the bends, the body comes down until the front foot, drawn lowest and
    // nearer the viewer, is 12 below the floor; the front knee is where it is drawn and the
    // back knee is on the floor.
    for (const { rig, pose, at } of [low, high]) {
      expect(395 + pose.dy).toBeCloseTo(412, 0);
      const [kx, ky] = at('legL', rig.bends.legL);
      // The drawing hangs from the hips unturned: where its knee is drawn, carried there.
      const flat = { ...pose, rot: { ...pose.rot, legL: 0 }, bend: {}, fore: undefined };
      const [dx, dy] = toRoot(rig, flat, 'legL', rig.kneel!.knee);
      expect(Math.hypot(kx - pose.dx - dx, ky - pose.dy - dy)).toBeLessThan(0.5);
      expect(at('legL', [114, 400])[1]).toBeCloseTo(412, 0);
      expect(at('legR', rig.bends.legR)[1]).toBeCloseTo(400 - 9, 0);
      // The knee is out of the arm's reach: the hand rests on top of the drawn thigh just
      // behind it, the upper arm hanging and the elbow bent, not stretched out straight.
      const [hx, hy] = at('armR', rig.hold.point);
      expect(Math.abs(hy - (262 + pose.dy))).toBeLessThan(3);
      expect(kx - hx).toBeGreaterThan(0);
      expect(kx - hx).toBeLessThan(12);
      const [sx, sy] = at('armR', rig.parts.armR.pivot);
      const [ex, ey] = at('armR', rig.bends.armR);
      expect(Math.atan2(ex - sx, ey - sy) * (180 / Math.PI)).toBeLessThan(10);
      expect(pose.bend.armR!).toBeLessThan(-25);
    }
    expect(high.pose.dy).toBeCloseTo(low.pose.dy, 5);
  });

  it('draws a three-quarter kneel with the front thigh and the back shin foreshortened', () => {
    const kid = LIBRARY.characters.kid;
    const p = project([{ t: 0.5, actor: 'kid', do: 'kneel', duration: 4 }]);
    // Hips swapped: the near hip (legR) on the left of the box, as a three-quarter body has it.
    p.characters.kid = CharacterSchema.parse({
      ...kid,
      pivots: { legL: [114, 272], legR: [86, 272] },
      bends: { legL: [114, 330], legR: [86, 330] },
    });
    const down = poseFor(actorAt(p, 'kid', 2.5), 2.5);
    expect(down.fore).toEqual({ legR: [1, 0.7], legL: [0.7, 1] });
    const svg = characterBody(p.characters.kid, down);
    const leg = (name: string) => svg.slice(svg.indexOf(`class='part-${name}'`)).split('part-')[1];
    // The front thigh closes toward the hip, its shin rises with the knee; the back shin
    // closes toward the knee.
    expect(leg('legL')).toContain('scale(1 0.7)');
    expect(leg('legL')).toContain(`translate(0 ${-(330 - 272) * 0.3}`);
    expect(leg('legR')).toContain('scale(1 0.7)');
  });

  it('lies down as the drawn whole person, on the floor, its eyes shut by a face', () => {
    const kid = LIBRARY.characters.kid;
    const body = "<rect x='-100' y='330' width='300' height='60' fill='#123456'/>";
    const shut = "<rect x='-100' y='330' width='300' height='60' fill='#654321'/>";
    const lying = CharacterSchema.parse({
      ...kid,
      id: 'lying',
      parts: {
        ...kid.parts,
        torso: {
          ...(typeof kid.parts.torso === 'string' ? { default: kid.parts.torso } : kid.parts.torso),
          lie: body,
          'lie.closed': shut,
        },
      },
    });
    const p = project([{ t: 0.5, actor: 'kid', do: 'lie' }]);
    p.characters.kid = lying;
    const down = poseFor(actorAt(p, 'kid', 6), 6);
    expect(down.posed).toMatchObject({ parts: ['torso'], variant: 'lie', f: 1, whole: true });
    // Moved onto the floor, the body itself left where it lies (a hold finds its shoulder).
    expect(down.dy + down.posed!.at![1]).toBeCloseTo(400 - 390, 0);
    const svg = characterBody(lying, down);
    expect(svg).toContain('#123456');
    // Nothing else of the person is drawn: no head, arms or legs.
    expect(svg).not.toMatch(/part-(head|armR|legR)/);
    p.shots[0].actions.push({ t: 4, actor: 'kid', face: { eyes: 'closed' } } as never);
    expect(characterBody(lying, poseFor(actorAt(p, 'kid', 6), 6))).toContain('#654321');
    // Sitting up on the way down, the bent body is still drawn.
    expect(poseFor(actorAt(p, 'kid', 0.7), 0.7).posed?.variant).not.toBe('lie');
  });

  it('raises a lying head and shoulders onto a lap, as drawn propped or bent', () => {
    const kid = LIBRARY.characters.kid;
    const flat = "<rect x='-100' y='330' width='300' height='60' fill='#123456'/>";
    const up = "<rect x='-100' y='300' width='300' height='90' fill='#abcdef'/>";
    const upShut = "<rect x='-100' y='300' width='300' height='90' fill='#fedcba'/>";
    const torso =
      typeof kid.parts.torso === 'string' ? { default: kid.parts.torso } : kid.parts.torso;
    const lying = CharacterSchema.parse({
      ...kid,
      id: 'lying',
      parts: {
        ...kid.parts,
        torso: { ...torso, lie: flat, 'lie.propped': up, 'lie.propped.closed': upShut },
      },
    });
    // Fallen flat, then taken up into a lap where it lies, over a second.
    const p = project([
      { t: 0, actor: 'kid', do: 'lie', duration: 0.05 },
      { t: 2, actor: 'kid', do: 'lie', propped: true, duration: 1 },
    ]);
    p.characters.kid = lying;
    const at = (t: number) => poseFor(actorAt(p, 'kid', t), t);
    expect(actorAt(p, 'kid', 1).propped).toBeUndefined();
    expect(at(1).posed?.variant).toBe('lie');
    // Swapped for the drawing halfway up, its lowest point still on the floor.
    expect(at(2.4).posed?.variant).toBe('lie');
    expect(at(2.6).posed?.variant).toBe('lie.propped');
    const raised = at(4);
    expect(actorAt(p, 'kid', 4).propped).toBe(1);
    expect(raised.dy + raised.posed!.at![1]).toBeCloseTo(400 - 390, 0);
    expect(characterBody(lying, raised)).toContain('#abcdef');
    p.shots[0].actions.push({ t: 3.5, actor: 'kid', face: { eyes: 'closed' } } as never);
    expect(characterBody(lying, at(4))).toContain('#fedcba');
    // The body under the drawing (where a hand on the shoulder goes) is raised as much.
    const plain = project([{ t: 0, actor: 'kid', do: 'lie', duration: 0.05 }]);
    const bent = project([{ t: 0, actor: 'kid', do: 'lie', propped: true, duration: 0.05 }]);
    const torsoAt = (q: typeof p) => poseFor(actorAt(q, 'kid', 1), 1).rot.torso;
    expect(torsoAt(bent) - torsoAt(plain)).toBeCloseTo(28, 0);
    // Sitting back up lets it down off the lap first.
    bent.shots[0].actions.push({ t: 2, actor: 'kid', do: 'sit' } as never);
    expect(actorAt(bent, 'kid', 4).propped).toBeUndefined();
  });

  it('with no floor drawn, sits as drawn on a seat lower by up to a thigh, the feet forward', () => {
    const kid = skirted(false);
    // The drawing fits a seat 96 high and the thigh is 330 - 272 = 58: down to a seat 38 high.
    expect(sitOn(kid, 40).posed?.variant).toBe('sit');
    expect(sitOn(kid, 30).posed).toBeUndefined();
  });

  it('hangs the head where a drawn torso puts the neck, however the rig is turned', () => {
    const kid = LIBRARY.characters.kid;
    const knelt = "<rect x='40' y='260' width='120' height='140' fill='#123456'/>";
    const p = project([{ t: 0.5, actor: 'kid', do: 'kneel', duration: 4 }]);
    const torso = kid.parts.torso;
    const drawn = typeof torso === 'string' ? { default: torso } : torso;
    const c = CharacterSchema.parse({
      ...kid,
      parts: {
        ...kid.parts,
        torso: { ...drawn, kneel: drawn.default },
        legR: { default: kid.parts.legR, kneel: knelt },
        legL: { default: kid.parts.legL, kneel: '' },
      },
    });
    p.characters.kid = c;
    const down = poseFor(actorAt(p, 'kid', 2.5), 2.5);
    expect(down.posed?.parts).toContain('torso');
    const bowed = (torso: number) =>
      characterBody(c, { ...down, rot: { ...down.rot, torso }, bend: { ...down.bend, torso } });
    // A bow reaching down turned the rig's torso and left the head floating off the drawn one.
    expect(bowed(35)).toBe(bowed(0));
  });

  it('never picks a posture as a fallback variant', () => {
    const kid = skirted();
    const face = resolveFace(
      { legR: { floor: lap, sit: chair, back: chair } },
      {
        emotion: 'neutral',
        overrides: {},
        talking: false,
        t: 0,
        phase: 0,
      }
    );
    expect(face.legR).toBe('legR');
    expect(kid.parts.legR).toHaveProperty('floor');
  });
});
