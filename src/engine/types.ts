import { z } from 'zod';

/** Identifier used for files and cross references: lower-case, digits and dashes. */
export const IdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'ids are lower-case letters, digits and dashes');

/** A drawable part: one SVG fragment, or a map of named variants (e.g. mouth shapes). */
export const PartSchema = z.union([z.string(), z.record(z.string(), z.string())]);
export type Part = z.infer<typeof PartSchema>;

export const RigNameSchema = z.enum(['humanoid', 'simple', 'quadruped']);
export type RigName = z.infer<typeof RigNameSchema>;

const ShelterSpanSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  when: z
    .string()
    .optional()
    .describe("Only while a part shows this variant (an umbrella's 'open')"),
});

/** Who a line is spoken by: a voice from list_voices, optionally faster, slower, higher or lower. */
const VoiceIdSchema = z
  .string()
  .regex(/^[a-z0-9]+:[A-Za-z0-9_-]+$/, "a voice is 'engine:name', e.g. 'chatterbox:hf_alpha'");
export const VoiceSchema = z
  .union([
    VoiceIdSchema,
    z.object({
      id: VoiceIdSchema,
      speed: z
        .number()
        .min(0.5)
        .max(2)
        .optional()
        .describe('1 as the voice speaks (default); 0.85 slow and old, 1.15 quick'),
      pitch: z
        .number()
        .min(-12)
        .max(12)
        .optional()
        .describe(
          'Semitones up or down: 3 to 5 makes a grown-up voice a child or a small animal, -3 a giant'
        ),
    }),
  ])
  .describe(
    "A voice from list_voices ('chatterbox:hf_alpha'), or { id, speed, pitch }. The voice sets the language: a Hindi voice for Devanagari lines"
  );
export type Voice = z.infer<typeof VoiceSchema>;

/** A closed area on the stage: [x, y] corners in scene pixels. */
export const AreaSchema = z.array(z.tuple([z.number(), z.number()])).min(3);
export type Area = z.infer<typeof AreaSchema>;

export const HabitatSchema = z.enum(['land', 'water', 'air']);
export type Habitat = z.infer<typeof HabitatSchema>;

/**
 * Checks the agent turns off on purpose, each with its reason: keyed by a finding's code
 * (`support.air`), or by code and actor (`support.air:ghost`) for one actor only.
 */
export const AllowSchema = z
  .record(z.string(), z.string().min(3))
  .optional()
  .describe(
    "World checks waived on purpose, each with the reason: { 'support.air:ghost': 'a ghost floats' }. The key is a finding's code, or code:actor for one actor only. Waive a check only when the film means it; otherwise fix what it found"
  );

export type Allow = z.infer<typeof AllowSchema>;

/** One end-on drawing of a character (see `Character.ends`). */
export const EndViewSchema = z.object({
  parts: z
    .record(z.string(), z.string())
    .describe(
      'Inner SVG in the rig box, drawn in this order (back to front). `legL` and `legR` lift in turn as it walks; colours as in `parts`'
    ),
  pivots: z
    .record(z.string(), z.tuple([z.number(), z.number()]))
    .default({})
    .describe('A point a part sways about as it walks (a tail at its root), in the box'),
});

export const CharacterSchema = z.object({
  id: IdSchema,
  name: z.string().min(1),
  description: z.string().optional(),
  rig: RigNameSchema.default('humanoid').describe(
    'humanoid: people, 200×400 box; quadruped: four-legged animals, 260×200; simple: birds, props, anything that bobs, 200×200'
  ),
  /** On-screen height in pixels at scale 1 (feet to top of the canonical box). */
  height: z.number().positive().default(220),
  /** Named colour tokens; `{token}` inside part SVG is replaced with the value. */
  colors: z.record(z.string(), z.string()).default({}),
  outline: z
    .boolean()
    .default(true)
    .describe('Engine-drawn outline around every part (default true); false for glows and ghosts'),
  shade: z
    .boolean()
    .default(true)
    .describe(
      'Engine-drawn shading: a darker side away from the light on every part, and a warm rim toward a fire (default true); false for glows, ghosts, flat signs'
    ),
  ends: z
    .object({ back: EndViewSchema.optional(), front: EndViewSchema.optional() })
    .optional()
    .describe(
      "Drawings of the character end-on, in the same box as the side view, its feet on the same base line: `back` seen from behind (walking into the screen, up it), `front` face to the viewer (walking out of it, down it). The engine draws one while a walk or a run goes mostly up or down the screen, narrowing through the swap from the side view and back, and walks it: the parts named `legL` and `legR` (the legs on the picture's left and right: the hind legs from behind, the forelegs from the front) lift in turn on the gait's beat, the rest bobs and rocks a little, and a part given a pivot (a tail) sways about it; pawprints fall in two tracks under the two legs. Mainly for animals in a scene seen from above (a maze, a yard): a person turns round on its own (`back` variants). Parts are drawn in the order given; nothing else of the side view is used"
    ),
  springs: z
    .array(z.string())
    .optional()
    .describe(
      "Parts that swing behind the motion on a spring (a tail, ears, a scarf). Default: the rig's (quadruped: tail, earL, earR; humanoid and simple: none); [] for none. A part the rig does not place (and `hangs` does not) sways instead of turning"
    ),
  flaps: z
    .array(z.string())
    .optional()
    .describe(
      'Wings: parts that beat up and down about their pivots while the actor flies (`fly`), about 40 degrees either side of the drawing, so draw a wing spread at mid-beat. Hang each from the body at its shoulder (`hangs`), the near wing `front: true`. A wing with `spread` and `folded` variants shows `spread` in the air and `folded` otherwise, so one bird both swims and flies; a `face` action still overrides it'
    ),
  hangs: z
    .record(
      z.string(),
      z.object({
        from: z
          .string()
          .describe(
            "The part that carries it: a rig part ('head', 'torso', 'body') or another hung part"
          ),
        at: z
          .tuple([z.number(), z.number()])
          .describe(
            'Its pivot, [x, y] in the box: where it is tied on. Draw the part hanging from here'
          ),
        front: z
          .boolean()
          .default(false)
          .describe('Drawn just in front of `from` (default: just behind it)'),
        behind: z
          .string()
          .optional()
          .describe(
            "Drawn just behind this part instead of `from`, still moving with `from`: wings hung from the torso at the shoulders, `behind` the far arm ('armL', or 'armR' for a body with `nearArm: 'armL'`), go behind both arms and the legs without swinging with an arm"
          ),
        cloth: z
          .boolean()
          .optional()
          .describe(
            "Loose cloth (a pallu's or dupatta's end, a shawl, a cape): swings on a spring of its own (listed in `springs` or not), heavier and slower than a plait, trails behind as the body walks or runs and catches the wind more, and swings through a turn instead of flipping. Hung from the torso it narrows with the body's turn, as the torso does, and hung behind it, it goes behind the legs and the skirt too (a pallu down the back, drawn hidden, shows only as it swings out). Give it `chains` (3 or 4) and it bends smoothly along its length, the free end swinging most"
          ),
      })
    )
    .optional()
    .describe(
      "Parts the rig does not know, hung from one it does: { pigtailL: { from: 'head', at: [31, 103] } }. Such a part moves with `from` and, listed in `springs`, swings about `at`: pigtails, a ponytail, a scarf end, a feather on a hat. `cloth: true` for loose cloth. A part seen only from behind (a pallu hanging down the back) has a `back` variant and an empty default, `{ back: '…', default: '' }`, and is hung `front: true` to lie over the torso's back"
    ),
  pivots: z
    .record(z.string(), z.tuple([z.number(), z.number()]))
    .optional()
    .describe(
      "Rig parts that turn about a point of this character's own, [x, y] in the box: where the drawing joins its parent. { tail: [84, 128] } for a tail whose root is not at the rig's tail pivot (quadruped 44, 110), which would otherwise swing about a point part way along it. Hung parts set theirs in `hangs`. `armR.sit` (`armL.sit`): the shoulder of a person's lower body drawn sitting (`legR.sit`) turned unlike the standing one (side-on under a three-quarter figure), which the rig's arm hangs from while sat in it"
    ),
  bends: z
    .record(z.string(), z.tuple([z.number(), z.number()]))
    .optional()
    .describe(
      "Rig limbs that bend at a knee or elbow of this character's own, [x, y] in the box: { legBR: [124, 181] }. The quadruped's are halfway down the leg (y 166); set them with `pivots` on the legs when the legs are drawn shorter or lower, so the leg bends where it is drawn bent"
    ),
  chains: z
    .record(
      z.string(),
      z.union([
        z.number().int().min(1).max(8),
        z
          .array(z.tuple([z.number(), z.number()]))
          .min(1)
          .max(7),
      ])
    )
    .optional()
    .describe(
      "Parts that bend along their length instead of turning stiff about one hinge: { tail: 4 } cuts the tail into 4 links evenly from its pivot to its far end; or give the joints, root first: { head: [[212, 104]] } bows a head from the neck and from behind the skull. Default: the rig's (quadruped: tail 4); 1 for a stiff part. Works for a part hung with `hangs` too (a monkey's tail)"
    ),
  grip: z
    .tuple([z.number(), z.number()])
    .optional()
    .describe(
      "Where a carrier holds this prop when it is attached, [x, y] in the character's own box (a lantern's handle, the end of a balloon string). Default: the box centre"
    ),
  grips: z
    .record(z.string(), z.tuple([z.number(), z.number()]))
    .optional()
    .describe(
      'A prop held at another point in another look: { kandha: [110, 172] } is the grip while one of its parts shows a variant named kandha (set with a `face` action: a long bamboo slanted on a shoulder is held further up than one carried upright). Any other look is held at `grip`'
    ),
  hands: z
    .record(z.string(), z.record(z.string(), z.tuple([z.number(), z.number()])))
    .optional()
    .describe(
      "Humanoid only: where the hand is in an arm variant drawn in another position, { armR: { baans: [150, 196] } } (part, variant, then [x, y] in the box: the middle of the fist). Such a variant is a drawn pose: while it shows, the engine holds that arm as drawn (no swing, no elbow bend; it moves with the body), puts what that hand carries at this point, and draws the arm's default again while a verb takes that hand somewhere (a give, a pickup, a hold, a point)"
    ),
  tip: z
    .tuple([z.number(), z.number()])
    .optional()
    .describe(
      "The working end of a tool, [x, y] in the character's own box (the edge of a hoe's blade, the point of a spade, a ladle's bowl): what a `dig` brings down onto the floor and a `strike` onto what it hits; a `hold` or `wipe` with `to` by its carrier puts it on `to` (the hand stops the tool's length short and the tool turns to it) instead of the hand. Carried at rest it is kept off the floor in front of its holder, and propped up 30° above level by someone seated. Default: the top of the box straight above the grip"
    ),
  sail: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe(
      "How much of the weather's `wind` this prop catches while it is carried (attach), 0..1: an open umbrella or a banner 1, a flag on a pole about 0.6, a stick or a lantern none (leave it out). Carried in a wind, it leans downwind about its grip (up to about 25° in a gale, at sail 1) and gusts, and the holding arm gives with it, so the hand stays on the grip. Put the grip at the bottom of the handle or pole, the part that catches the wind above it"
    ),
  bowstring: z
    .tuple([z.tuple([z.number(), z.number()]), z.tuple([z.number(), z.number()])])
    .optional()
    .describe(
      "Makes this prop a bow: the two ends of its string, [[x, y], [x, y]] in the box, the top one first, where the string is tied at the tips. Draw the bow without a string, the grip (`grip`) in the middle of the stave and the string side toward the left (the archer's side, facing right): the engine draws the string, pulls it back to the hand in an `aim` and turns the bow to stand across the line of the aim"
    ),
  strings: z
    .tuple([z.number(), z.number()])
    .optional()
    .describe(
      "Makes this prop an instrument played by hand (a lyre, a harp, a lute): the middle of its strings, [x, y] in the box, where the playing hand strokes. Draw it upright as it is held to play, the grip (`grip`) where the holding hand takes it (a lyre's sound box or arm). A `play` by its carrier holds it up before the chest in the hand it is in and puts the other hand on the strings, drawn over it"
    ),
  nock: z
    .tuple([z.number(), z.number()])
    .optional()
    .describe(
      "A bow only: where the arrow's end sits on the string at rest, [x, y] in the box. Default: the point on the string level with the grip, so the arrow lies across the hand"
    ),
  saddle: z
    .tuple([z.number(), z.number()])
    .optional()
    .describe(
      "A mount's seat, [x, y] in its box: where the seat of a rider's trousers goes when it sits astride (`sit` with `on`), on its back between the wings or behind the shoulders, the top of its back or saddle-cloth. Default: the top of its back over the middle of the box (a quadruped's at x 128, behind the shoulders)"
    ),
  mark: z
    .tuple([z.number(), z.number()])
    .optional()
    .describe(
      "Where an arrow aimed at this character hits it, [x, y] in the box: a bird's eye, the centre of a target's face; and where a part `catch`ed at this character is held (the seam of a split log). Default: the middle of the box. The arrow stays stuck there and goes wherever this character goes"
    ),
  shadow: z
    .boolean()
    .optional()
    .describe(
      'Soft ground shadow under the feet. Default: on for humanoid and quadruped, off for the simple rig (birds and kites hang in the air); true for a prop that sits on the ground'
    ),
  shelter: z
    .union([ShelterSpanSchema, z.array(ShelterSpanSchema)])
    .optional()
    .describe(
      "Keeps rain and snow off what is under it: the span from x to x + width at height y in the character's own box (an umbrella's canopy edge), or a list of them, one per variant. Drops stop on it, the ground below stays dry, and it drips at both ends"
    ),
  belly: z
    .number()
    .optional()
    .describe(
      'Quadruped only: y of the underside of the body in the box (default 152), which lie sets on the floor. Set it when the belly is drawn higher (a slender deer) or lower (a rabbit); the construction check measures it'
    ),
  hooves: z
    .boolean()
    .optional()
    .describe(
      'Quadruped only: true for hooves (a deer, a goat, a horse). Lying, the forelegs fold under the chest; without it they stretch out in front, the paws on the floor under the chin'
    ),
  sprawl: z
    .boolean()
    .optional()
    .describe(
      "Quadruped only: true for a reptile (a crocodile, a lizard, a tortoise) drawn low on short legs splayed out at the knee and elbow. `sit` and `lie` let the belly down to the floor, level, the feet staying where they stand, rather than tipping back onto the haunches like a dog's; standing up lifts it again. The hind knee points forward and the elbow back"
    ),
  muzzle: z
    .tuple([z.number(), z.number()])
    .optional()
    .describe(
      "Quadruped only: [x, y] of the mouth in the box (default [240, 100]), drawn in the head. A carried prop hangs from it, and eat lowers the head until it reaches the floor. Set it when the head reaches far from the neck pivot (196, 108): a camel's or a giraffe's, up a long neck"
    ),
  hem: z
    .number()
    .optional()
    .describe(
      'Humanoid only: y of the bottom of the torso in the box (default 292, a little under the hips at 272), which sit rests on the seat or the floor. Set it for a kurta or a long coat drawn lower (a grandpa in a knee-length kurta: 324); the construction check measures it'
    ),
  lapSeat: z
    .number()
    .optional()
    .describe(
      'Humanoid only, with `legR.sit` drawn: y in the box where that drawing meets the seat (default 12 under the hips, on the seat of the trousers). A lap drawn three-quarters, the thighs coming toward the viewer, meets the seat lower in the picture than a body seen side-on: set it there, and sat in `sit` the body comes down that much further, so the drawing is on the seat as drawn and the hands rest on the lap where it is drawn'
    ),
  nearArm: z
    .enum(['armL', 'armR'])
    .optional()
    .describe(
      "Humanoid only: the arm drawn in front of the body (default armR, on the right of the picture). A body drawn three-quarters facing right has its right shoulder, on the left of the picture, nearer the viewer: set armL, and the right-hand arm goes behind the body. One-handed verbs still use armR, the front shoulder's arm, reaching out in front as Gemini draws it; an action's hand: 'near' takes the arm drawn in front instead. Seen from behind the order is the default's"
    ),
  relaxed: z
    .array(z.enum(['armL', 'armR']))
    .optional()
    .describe(
      "Humanoid only: arms whose default drawing already hangs as a relaxed arm does (traced from a picture of the person standing), not as the guide's straight stroke. The engine bends a straight-drawn arm 8 degrees at the elbow at rest so it doesn't look stiff; a listed arm rests as drawn, the hand where it is drawn, and walking, running and sitting bend it by as much more than at rest as any arm. An arm drawn bent at least that far at the elbow (the forearm turned toward the way the person faces) rests as drawn without being listed"
    ),
  habitat: z
    .array(HabitatSchema)
    .min(1)
    .optional()
    .describe(
      "Where it can be with nothing holding it up: land (feet on a scene's walk area, or in water shallow enough to wade), water (in a water area: a fish, a duck, a boat), air (anywhere: a bird, a kite, a dust cloud, the moon). Default: land, plus air for a character that flaps. A fish is ['water'], a frog ['land', 'water'], a swan ['land', 'water', 'air']"
    ),
  voice: VoiceSchema.optional().describe(
    'How this character sounds when it says or thinks a line (list_voices). Without one its lines are silent'
  ),
  parts: z.record(z.string(), PartSchema),
});
export type Character = z.infer<typeof CharacterSchema>;
export type CharacterInput = z.input<typeof CharacterSchema>;

export const AnchorSchema = z.object({
  x: z.number(),
  /** Floor point: where the character's feet go. */
  y: z.number(),
  scale: z
    .number()
    .positive()
    .optional()
    .describe(
      "How big whoever stands here is drawn, times the character's height (0.7 for a distant path). Default: the scene's `perspective` at this anchor's depth when the scene has one, else 1"
    ),
  ground: z
    .number()
    .optional()
    .describe(
      "On a raised surface (a platform, a stage, a roof, a cart): the y where the surface it is on meets the ground in front of it. That is how far back it is, for the scene's `perspective` (and the haze on whoever stands there): someone up on a dais at the back is as small as the floor at the dais's foot, not as the floor where their feet are drawn. A seat's `floor` counts the same way"
    ),
  floor: z
    .number()
    .optional()
    .describe(
      'On a seat anchor (y on the seat surface): the y of the floor under it, so a character sat there bends its knees to put its feet on the floor. Without it, sitting down onto a seat from where the actor stood uses that spot as the floor, and sitting where it stands is sitting on the ground'
    ),
  use: z
    .object({
      pose: z
        .enum(['stand', 'sit'])
        .default('stand')
        .describe(
          'How it is used: standing there, or sat (on the ground at the anchor, or on the seat with `floor`)'
        ),
      facing: z.enum(['left', 'right']).optional().describe('Which way whoever uses it faces'),
      at: z
        .tuple([z.number(), z.number()])
        .optional()
        .describe(
          'The work point, [x, y] in the scene: where a blow, a wipe or a hand with this anchor as its `to` lands (the top of a washing stone, where the cloth is)'
        ),
    })
    .optional()
    .describe(
      "What is done here and how: a washing stone is { pose: 'sit', facing: 'right', at: [1040, 640] }. A strike, wipe or hold with this anchor as its `to` lands on `at`, and its doer is first walked here, sat down (pose sit) and turned to `facing`, if it has the time and nothing else to do"
    ),
});
export type Anchor = z.infer<typeof AnchorSchema>;

const ShelterSchema = z
  .number()
  .optional()
  .describe(
    'Stage y it falls from, for a shot under a shelter (the underside of a bench seat, an awning across the top of the frame); default: the top of the frame'
  );

export const WeatherSchema = z
  .object({
    rain: z
      .object({
        amount: z
          .number()
          .min(0.1)
          .max(1)
          .default(0.5)
          .describe('0.2 a drizzle, 0.5 steady rain (default), 1 a downpour'),
        top: ShelterSchema,
      })
      .optional()
      .describe(
        'Rain falling at three depths (a haze behind the scenery, drops behind the actors, a few in front of them) with splashes on the floor around `ground`'
      ),
    snow: z
      .object({
        amount: z
          .number()
          .min(0.1)
          .max(1)
          .default(0.5)
          .describe('0.2 a few flakes, 0.5 steady snow (default), 1 a blizzard'),
        top: ShelterSchema,
      })
      .optional()
      .describe('Snowflakes drifting down at three depths, swaying as they fall'),
    wind: z
      .number()
      .min(-1)
      .max(1)
      .optional()
      .describe(
        'Wind: positive blows to the right, negative to the left, 1 a gale. It slants rain, drifts snow, smoke, sparks and leaves, moves the clouds, and from 0.3 up draws wavy gusts streaming across the frame'
      ),
    gusts: z
      .boolean()
      .optional()
      .describe(
        'false: no wavy gust streaks at any wind, for a painted storybook look where curling white lines read as cartoon wind. The wind still slants rain, drives snow and leaves and blows springs and sails. Default true; a weather action is the whole new weather, so repeat it there'
      ),
    leaves: z
      .object({
        amount: z.number().min(0.1).max(1).default(0.5),
        colors: z
          .array(z.string())
          .min(1)
          .optional()
          .describe('Leaf colours; default autumn oranges, yellows and a green'),
      })
      .optional()
      .describe('Leaves tumbling down through the frame, carried sideways by the wind'),
    clouds: z
      .object({
        amount: z
          .number()
          .min(0.1)
          .max(1)
          .default(0.5)
          .describe('How much of the sky they cover: 0.2 a few, 1 overcast'),
        dark: z
          .number()
          .min(0)
          .max(1)
          .default(0)
          .describe(
            '0 white fair-weather clouds, 1 storm clouds; dark clouds also darken the sky above them and dim the whole frame a little'
          ),
        low: z
          .number()
          .optional()
          .describe('y of the bottom of the cloud band in the far layer (default 0.32 × height)'),
      })
      .optional()
      .describe(
        'Clouds drifting across the sky, with the wind or slowly to the right. Drawn in the far layer over its sky, so the scene needs `far`. From amount 0.4 up they wash the colour out of the far layer (an overcast sky), so paint the sky blue and let them grey it; clearing them brings the blue back'
      ),
    lightning: z
      .object({
        every: z
          .number()
          .min(2)
          .default(8)
          .describe('Seconds between strikes, roughly (default 8)'),
      })
      .optional()
      .describe(
        'Lightning: a bolt in the sky (behind the stage, so it needs `far`) and a flash over the frame. For a strike at a story moment use a `lightning` action instead'
      ),
    light: z
      .object({
        color: z
          .string()
          .describe("The light's colour: a night blue (#4a5a8f), a dusk orange (#e08a5a)"),
        amount: z
          .number()
          .min(0)
          .max(1)
          .default(0.5)
          .describe('How strongly it tints the characters: 0 daylight, 0.5 dusk, 0.7 night'),
      })
      .optional()
      .describe(
        'The light falling on the characters, who are drawn in daylight colours: tints them to match a night or dusk scene (draw the scene itself in those colours). A fire then lights them warmly as they come near it'
      ),
    scale: z
      .number()
      .min(0.5)
      .max(3)
      .optional()
      .describe(
        'Size of the drops, flakes and leaves, for a close-up scene drawn large: use the scale its anchors give the characters (default 1)'
      ),
    heat: z
      .number()
      .min(0)
      .max(1)
      .optional()
      .describe('Heat haze: the far layer shimmers, as over desert sand at noon (0.5 is plenty)'),
  })
  .describe(
    'Weather the engine animates. Draw the ground yourself (wet for rain, white for snow), never the falling drops or flakes; paint a fair sky and let `clouds` grey it'
  );
export type Weather = z.infer<typeof WeatherSchema>;

export const EffectSchema = z
  .object({
    kind: z
      .enum(['fire', 'smoke', 'mist', 'waterfall', 'waves', 'river', 'sun', 'draw'])
      .describe(
        "fire: burning logs with flickering flames, a glow and sparks (x, y = the middle of the base on the ground). smoke: puffs rising from x, y (a chimney top, a doused fire). mist: a soft, glowing, translucent plume of curling strands flowing along `points` from the first to the last, setting off at `start`, reaching the end after `duration`, then letting go of the start and thinning away, fading out at the path's end (a breath that shines in the cold, a spirit's mist rising to a smoke-hole and out; no x or y). waterfall: water pouring from the lip at x, y (its middle) down `height`, `width` wide, foaming and misting at the bottom. waves: the sea moving between y and y + height, rows of crests and foam washing up and back at the shore line (the bottom); x and width default to the whole frame. river: ripples and glints drifting with the current and coming and going, inside the water's outline `points` (a river, a pond, a lake; no x or y). sun: a glowing sun at x, y with slowly turning rays. draw: a line drawn on as the shot plays, through `points` in order from `start` for `duration` seconds, coloured along its length by `colors`, a glowing pen at its tip (a spirograph, a path being traced; no x or y)"
      ),
    x: z.number().optional(),
    y: z.number().optional().describe('Required except for river, draw and mist'),
    points: z
      .array(z.tuple([z.number(), z.number()]))
      .min(3)
      .optional()
      .describe(
        "river: the water's outline as [x, y] corners, the same polygon the scene paints the water with; the ripples stay inside it, smaller toward the top (farther off). mist: its path from where it comes out (a mouth, a body) to where it goes, a smooth curve through them at an even pace. draw: the line, in the order the pen passes; each point is reached in the same time, so put them closer where the pen should slow"
      ),
    start: z
      .number()
      .min(0)
      .default(0)
      .describe(
        'draw: when the pen sets off; mist: when it starts to come out; in seconds into the shot'
      ),
    duration: z
      .number()
      .positive()
      .default(4)
      .describe(
        'draw: how long the pen takes over the whole line; mist: how long it takes to reach the end of its path, after which it thins away over 0.6 × as long again; in seconds'
      ),
    colors: z
      .array(z.string().regex(/^#[0-9a-fA-F]{6}$/))
      .min(1)
      .optional()
      .describe(
        "draw: the line's colours, #rrggbb, spread evenly along it and blended between, so the pen changes colour as it goes (default `color`, else white)"
      ),
    opacity: z
      .number()
      .min(0)
      .max(1)
      .default(1)
      .describe(
        'draw: how opaque the line is; below 1, lines show through where they cross. mist: how bright it is at most (it is always see-through)'
      ),
    pen: z
      .boolean()
      .default(true)
      .describe('draw: a glowing dot at the tip while it draws, fading once the line is done'),
    fixedWidth: z
      .boolean()
      .default(false)
      .describe(
        'draw: keep the line `width` px wide on screen however close the camera comes, a fine line in a close-up too (default: it grows with the zoom like the rest of the scene)'
      ),
    flow: z
      .tuple([z.number(), z.number()])
      .optional()
      .describe(
        'river: how the ripples drift, [x, y] in px per second at the bottom of the water (slower toward the top). Default [18, 0], a slow river running right; [-60, 0] a fast one running left; [0, 0] a still pond'
      ),
    width: z
      .number()
      .positive()
      .optional()
      .describe(
        "waterfall (default 120), waves; draw: the line's width (default 2); mist: how broad it is near its start, in px (default 60; a breath 20-30, a spirit's mist 120-160), narrowing toward the end"
      ),
    height: z
      .number()
      .positive()
      .optional()
      .describe(
        'waterfall: drop to the pool (default 300); waves: depth of the sea band (default 120)'
      ),
    size: z
      .number()
      .positive()
      .default(1)
      .describe(
        'Scale: fire 1 is a campfire about 110px tall; smoke 1 a chimney plume; sun 1 is 55px across the disc'
      ),
    color: z
      .string()
      .optional()
      .describe(
        'waterfall: the water (default #7cc6ec); waves: the crests and foam (default white); river: the ripples (default #f4f7e4); smoke: the puffs; mist: its tint, #rrggbb, its strands paler (default #e4ecf7, a cold pale blue); sun: the disc; draw: the line, when it has no `colors`'
      ),
    logs: z.boolean().default(true).describe('fire: draw the burning logs under the flames'),
    layer: z
      .enum(['far', 'stage', 'front', 'near'])
      .optional()
      .describe(
        "Which plane it belongs to, in that plane's coordinates: far (with the far scenery), stage (on the stage behind the actors), front (on the stage in front of them and the foreground), near. Default far for sun; for mist, on the stage over the actors but under the foreground (so it passes behind roof beams painted there); stage for the rest"
      ),
  })
  .refine(
    (e) => ['waves', 'river', 'draw', 'mist'].includes(e.kind) || e.x !== undefined,
    'x is required except for waves, river, draw and mist'
  )
  .refine(
    (e) => ['river', 'draw', 'mist'].includes(e.kind) || e.y !== undefined,
    'y is required except for river, draw and mist'
  )
  .refine(
    (e) => e.kind !== 'river' || e.points !== undefined,
    "river needs `points`, the water's outline"
  )
  .refine((e) => e.kind !== 'draw' || e.points !== undefined, 'draw needs `points`, the line')
  .refine((e) => e.kind !== 'mist' || e.points !== undefined, 'mist needs `points`, its path');
export type Effect = z.infer<typeof EffectSchema>;

/**
 * A music track: a bundled one by name (`list_sounds`), or a file in the project's `audio/`
 * folder named without its extension; `false` is silence.
 */
export const MusicSchema = z
  .union([
    z.string().min(1),
    z.object({
      track: z.string().min(1),
      volume: z
        .number()
        .min(0)
        .max(2)
        .default(1)
        .describe('1 is the usual bed under the voices; 0.5 quieter, 1.5 louder'),
    }),
    z.literal(false),
  ])
  .describe(
    "Background music: a track name (a bundled one from list_sounds, or a file in the project's audio/ folder without its extension), { track, volume }, or false for none. A track that carries on into the next shot keeps playing across the cut; a new one crossfades in. It ducks under every voice on its own"
  );
export type Music = z.infer<typeof MusicSchema>;

const AmbienceSchema = z
  .array(
    z.union([
      z.string().min(1),
      z.object({ sound: z.string().min(1), volume: z.number().min(0).max(2).default(1) }),
    ])
  )
  .default([])
  .describe(
    "Looping background sound for this place (jungle birds, cave drips, a village): bundled names from list_sounds or files in the project's audio/ folder, or { sound, volume }. It plays under every shot here and carries across cuts between shots in the same place. Rain, wind, fire, waterfalls and waves are heard on their own from weather and effects; do not list them"
  );

export const SceneSchema = z.object({
  id: IdSchema,
  name: z.string().min(1),
  description: z.string().optional(),
  /** SVG fragment drawn behind the actors, in project pixel coordinates. */
  svg: z.string(),
  /** Optional SVG fragment drawn in front of the actors (a fence, a table edge). */
  foreground: z.string().optional(),
  far: z
    .string()
    .optional()
    .describe(
      'Distant scenery behind svg (sky, sun, far hills, a skyline) that moves less than the stage when the camera moves. It must fill the whole frame on its own, down to the bottom edge, and svg must leave the sky out so it shows through'
    ),
  near: z
    .string()
    .optional()
    .describe(
      'Things very close to the camera, drawn over the actors and the foreground (a branch across a top corner, grass at the bottom edge); moves more than the stage. Keep it to the edges of the frame'
    ),
  parallax: z
    .object({
      far: z.number().min(0).max(1).optional(),
      near: z.number().min(1).max(3).optional(),
    })
    .optional()
    .describe(
      'How fast each layer moves with the camera, the stage being 1: far 0..1 (default 0.5, 0 is fixed like the sky), near 1..3 (default 1.4)'
    ),
  /**
   * Default floor y for the stage shortcuts left/center/right. Defaults to 0.9 × height, or
   * 0.78 × height in a portrait reel.
   */
  ground: z.number().optional(),
  /** Weather and moving nature the engine animates, so the author never draws a frame of it. */
  weather: WeatherSchema.optional(),
  sway: z
    .record(
      z.string(),
      z.object({
        at: z
          .tuple([z.number(), z.number()])
          .describe(
            "The pivot, [x, y] in the layer's own coordinates (scene pixels for svg and foreground): where it is fixed, the top of a trunk under a crown, the root of a branch, the foot of a clump of grass"
          ),
        amount: z
          .number()
          .min(0)
          .max(4)
          .optional()
          .describe(
            'How much it moves, times what the engine gives it for its size (default 1; 0.5 stiffer, 2 a floppy fern or a loose banner)'
          ),
      })
    )
    .optional()
    .describe(
      "Parts of the art that sway in the air: { 'crown-left': { at: [360, 430] }, 'grass-3': { at: [905, 668] } }, keyed by the id of a <g> in svg, far, near or foreground. Each turns a little about its pivot, gently by default (a crown a degree or two over about five seconds, grass a few degrees over three: the bigger, the less and the slower), each in its own time, further and quicker with the weather's wind and leaning with it. Draw what sways in its own <g id='...'> apart from what holds it (the crown apart from the trunk). Nothing standing or sitting on a swaying group moves with it: keep perches, seats and anchors off them"
    ),
  shelters: z
    .array(z.object({ x: z.number(), y: z.number(), width: z.number().positive() }))
    .default([])
    .describe(
      'Spans that keep rain and snow off what is under them, from x to x + width at height y on the stage: a roof edge, an awning, a bench seat, a tree. Drops stop on them, the ground below stays dry, and they drip at both ends'
    ),
  effects: z
    .array(EffectSchema)
    .default([])
    .describe(
      'Moving things placed in the scene that the engine animates: fire, smoke, mist, waterfall, waves, river, sun, and lines drawn on as the shot plays (draw). Draw what does not move (the rock face, the beach, the fire pit stones) yourself. A shot adds its own with its `effects`'
    ),
  lights: z
    .array(
      z.object({
        kind: z
          .enum(['sun', 'moon', 'lamp'])
          .describe(
            'sun or moon: a light in the sky (far away, its rays parallel; the higher it is, the shorter the shadows). lamp: a light on the stage among the actors (a bulb, a lantern on a post, a lit window), throwing shadows away from itself along the floor'
          ),
        x: z.number(),
        y: z.number().describe('Where the light is: the sun or moon in the sky, the bulb itself'),
        strength: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe('How dark a shadow it throws: default 1, a moon 0.55'),
        reach: z
          .number()
          .positive()
          .optional()
          .describe('lamp: how far its light goes, in scene pixels (default 700)'),
      })
    )
    .default([])
    .describe(
      'Light sources painted into the art (a sun or moon in the far layer, a bulb, a street lamp): every person, animal and grounded prop casts a shadow away from each, along the floor. A `sun` effect and every fire are lights already. A scene with none has only the soft shadow under the feet'
    ),
  walk: z
    .array(AreaSchema)
    .optional()
    .describe(
      "Where feet can stand: every area of the art something can stand on (the floor, a stair, a rooftop, a rock's top, a branch), each a polygon of [x, y] corners round it, running on past the frame's edges where the ground does. The engine checks every actor's feet against them, so a cat halfway up a trunk or a boy above the floor is an error. Required: a scene with nothing to stand on says so with allow { 'world.walk': reason }"
    ),
  water: z
    .array(
      z.object({
        area: AreaSchema,
        wade: z
          .boolean()
          .default(false)
          .describe(
            "Shallow enough for people and land animals to stand in (a ghat's edge, a ford)"
          ),
        waterline: z
          .number()
          .optional()
          .describe(
            "The y where the water's surface meets what is in it: the top of a translucent foreground band over the water, one line for all of it, as the art draws it. The splash of something jumping in and the rings round a swimmer are drawn on it, over the band. Without it they are drawn at the feet of whatever is in the water"
          ),
      })
    )
    .optional()
    .describe(
      "The water's areas: what swims or floats must be in one, and what lives on land must not be in deep water. A `river` effect's points count as deep water when there is no `water`, but they often run over the bank: give `water` with a river"
    ),
  climb: z
    .array(AreaSchema)
    .optional()
    .describe(
      "What can be climbed: a polygon round each ladder, tree trunk, wall or rope, from the ground it stands on to the top it reaches. A `climb` must stay inside one the whole way: the climber's feet are checked against them as it goes, so climbing nothing is an error"
    ),
  solids: z
    .record(
      IdSchema,
      z.object({
        area: AreaSchema.describe(
          "Its footprint on the floor: a polygon of [x, y] corners round where it stands on the ground (the well's ring, the cot's legs, a trunk's foot, a boulder's base), not round its picture"
        ),
        layer: z
          .enum(['svg', 'foreground', 'depth'])
          .default('svg')
          .describe(
            "Where its picture is drawn, which decides the side walks pass it on: in `svg` (the default) actors are drawn over it, so they go round its front, never behind it; in `foreground` it is drawn over them, so they go round its back. `depth`: its picture is a top-level <g id> in svg named as the solid (<g id='log'>), which the engine takes out of the stage and draws among the actors by depth, at the middle of its footprint from back to front: whoever's feet (a sitter's, the floor under the seat) are further back is behind it, whoever's are nearer in front, so one scene serves a shot with someone hiding behind the log and one with people standing before it. Walks pass it on either side"
          ),
      })
    )
    .optional()
    .describe(
      'Things standing on the floor that feet cannot pass through: { well: { area: [[560, 600], [720, 600], [730, 640], [550, 640]] } }. A `walk` or `run` whose straight line crosses one goes round it on its own, by the shortest way the walk areas leave (it keeps to them, so it crosses water only by a walk area laid over it, a bridge), on the side its `layer` lets it be seen right (either side for `depth`); standing inside one is an error. A spot on one (a seat on the cot) is still walked to, straight in at the end. A gap between two is a way through: a hedge with a gap is two solids'
    ),
  allow: AllowSchema,
  anchors: z.record(z.string(), AnchorSchema).default({}),
  perspective: z
    .tuple([
      z.tuple([z.number(), z.number().positive()]),
      z.tuple([z.number(), z.number().positive()]),
    ])
    .refine(([a, b]) => a[0] !== b[0], 'the two rows must be at different depths (y)')
    .optional()
    .describe(
      "The ground's perspective, once for the whole scene: two rows of the floor as [y, scale], a far one and a near one ([[499, 0.62], [665, 0.95]]). On flat ground what stands there shrinks in step with its height above the horizon, so the scale is a straight line in y through the two rows, run on past them. An anchor with no `scale` gets the scale at its depth (its `ground`, a seat's `floor`, else its y), and so does a spot in a shot with no `scale`, and the stage shortcuts. An anchor or cast spot whose `scale` is off it by more than a fifth is a world finding (`world.scale`). The anchor sheet draws the ghost's height at a few depths"
    ),
  depth: z
    .object({
      haze: z
        .number()
        .min(0)
        .max(1)
        .optional()
        .describe(
          "How far the farthest figures fade toward the air colour, 0 (none) to 1 (gone): default 0.35 (less at night), gentle. Figures at the nearest row have none; it grows with distance, full at twice as far back (half the near row's size)"
        ),
      color: z
        .string()
        .optional()
        .describe(
          "The air's colour the far figures fade toward (#rrggbb). Default: the horizon colour of the painted sky (the last stop of the first gradient in `far`), else a pale daylight blue tinted by `weather.light`"
        ),
    })
    .optional()
    .describe(
      "Aerial perspective: the engine fades whoever stands further back a little toward the air's colour, lighter and lower in contrast, as distance does in a real picture, so far and near read apart. On by default, gentle; { haze: 0 } turns it off"
    ),
  ambience: AmbienceSchema,
  surface: z
    .enum(['hard', 'grass', 'sand', 'snow'])
    .default('hard')
    .describe(
      "What people's feet land on, for the sound of their steps and the dust a landing raises: hard (a floor, a path, stone; the default), grass (a lawn, a forest floor, earth), sand (a beach, a desert, a sandbank) or snow. Sand and snow keep footprints: each foot that comes down in a walk or a run on a walk area leaves its print there for the rest of the shot. Give a scene sand or snow only where the whole floor is soft: a stone path across a beach is a scene of its own, or hard"
    ),
  trail: z
    .number()
    .int()
    .min(2)
    .optional()
    .describe(
      "On sand or snow: keep only each walker's last N footprints (a four-legged animal leaves four a stride), the newest dark and each older one fainter, so the floor shows the way someone just came (a maze, a chase) and not everywhere they have been. Default: every print stays for the rest of the shot, fading a little with age"
    ),
});
export type Scene = z.infer<typeof SceneSchema>;
export type SceneInput = z.input<typeof SceneSchema>;

export const PositionSchema = z.union([
  z.string(),
  z.object({
    x: z.number(),
    y: z.number(),
    scale: z
      .number()
      .positive()
      .optional()
      .describe(
        "As an anchor's scale. Default: the scene's `perspective` at the spot's depth (`ground`, else `y`), else 1"
      ),
    ground: z
      .number()
      .optional()
      .describe(
        "A spot up on a raised surface: the y where that surface meets the ground in front, its depth for the scene's `perspective`"
      ),
  }),
]);
export type Position = z.infer<typeof PositionSchema>;

export const FacingSchema = z.enum(['left', 'right']);
export type Facing = z.infer<typeof FacingSchema>;

export const VerbSchema = z.enum([
  'walk',
  'run',
  'move',
  'fly',
  'jump',
  'wave',
  'nod',
  'shake',
  'point',
  'tremble',
  'sit',
  'lie',
  'stand',
  'bounce',
  'spin',
  'appear',
  'disappear',
  'pickup',
  'putdown',
  'give',
  'wipe',
  'kick',
  'eat',
  'strike',
  'swim',
  'dig',
  'hold',
  'aim',
  'shoot',
  'fall',
  'climb',
  'bow',
  'duck',
  'kneel',
  'laugh',
  'pull',
  'play',
]);
export type Verb = z.infer<typeof VerbSchema>;

/** The verbs that take an actor somewhere (`to`). */
const MOVE_VERBS: ReadonlySet<Verb> = new Set(['walk', 'run', 'move', 'fly', 'jump', 'climb']);
export const isMoveVerb = (v: Verb): boolean => MOVE_VERBS.has(v);

export const EmotionSchema = z.enum(['neutral', 'happy', 'sad', 'surprised', 'angry', 'scared']);
export type Emotion = z.infer<typeof EmotionSchema>;

export const CameraSchema = z.object({
  zoom: z.number().positive().default(1),
  /** World point shown at the centre of the frame. Defaults to the frame centre. */
  x: z.number().optional(),
  y: z.number().optional(),
  follow: z
    .string()
    .optional()
    .describe(
      "Cast id the camera follows: it pans after the actor, trailing a moment behind with room ahead of it, and settles when it stops. Needs zoom above 1 (1.4 to 1.8), since the view stays inside the scene. Setting x or y, or follow: '', lets go"
    ),
});
export type Camera = z.infer<typeof CameraSchema>;
/** Where the camera is at an instant: the zoom and the world point at the frame centre. */
export type View = { zoom: number; x: number; y: number };

export const ActionSchema = z
  .object({
    t: z
      .number()
      .min(0)
      .optional()
      .describe('Seconds from the start of the shot. Give this or `after`'),
    after: z
      .number()
      .min(0)
      .optional()
      .describe(
        "In place of t: start this many seconds after the line listed before it (the nearest earlier action with a say or caption) stops being spoken, 0.3 for a quick reply, 1 for a pause. The engine works out t from how long that line really takes, so the timing holds when the voices are made or a line is reworded; with no line before it, it counts from the start of the shot. Keep the actions in the order they happen. Any action can use it: a turn or an emotion just after someone's line"
      ),
    duration: z
      .number()
      .positive()
      .optional()
      .describe(
        'Seconds the action lasts; each verb has a default. On an aim, the whole aim: the draw, the hold and the lowering (a shoot ends it sooner). On a shoot, how long the arrow takes to get there (default: as fast as an arrow flies); a shoot off no bow at t 0 that lands within 0.05 s is an arrow already in when the shot opens (carrying on from the shot it hit in)'
      ),
    actor: IdSchema.optional(),
    do: VerbSchema.optional(),
    to: PositionSchema.optional().describe(
      "walk/run/move/fly/jump/climb/sit/lie/putdown: where to (anchor, stage shortcut or {x, y}); a sit or lie there walks over first. climb: the top (or foot) of the ladder or trunk, straight above (below) where the climber stands, inside one of the scene's `climb` areas. wipe: what the hand goes round on, an actor in the cast (its middle), an anchor with a `use` (its work point) or a spot. hold: what the hand rests on, an actor in the cast (a person's shoulder, the one nearer the holder: a hand on the shoulder of someone facing them, an arm round the back of someone beside them; reached from where the holder stands, bending only as far as a short lean from the waist, or down to someone sitting or lying; a seated holder leans forward from the hips), an anchor with a `use` or a spot. With a tool in the hand (a prop with a `tip`), a wipe or hold puts the tool's tip there instead (a ladle in a bowl, then over the fire), the hand stopping the tool's length short; a hold on someone in the cast is still the hand on their shoulder. eat: the food the hand takes up first, before it goes to the mouth (a share of roti on a plate in the cast: its middle, or a spot); without it the hand comes up to the mouth with whatever it holds, empty if nothing. strike: what the blow lands on, an actor in the cast (its shoulders, an animal's back), an anchor with a `use` (its work point, the top of a washing stone; the striker is walked there and sat down first) or a spot; without it the blow chops the air in front. pull: what both hands haul on, an actor in the cast (a person by the waist, from behind: the next in a chain of pullers; anything else by its `grip`), an anchor with a `use` or a spot; a seated puller leans forward from the hips to something below or beyond the lap. aim: what the archer aims at, an actor in the cast (its `mark`), an anchor or a spot. shoot: where the arrow goes, if not where the aim was (a miss); on an arrow not on a bow, where it flies to. catch: where the part's tip is caught, an actor in the cast (its `mark`, followed as it moves), an anchor or a spot. On a say without do: the id of the actor spoken to, when the engine would guess wrong"
    ),
    via: z
      .array(PositionSchema)
      .optional()
      .describe(
        "walk/run/move/fly: points to pass on the way to `to`, in order (anchors or {x, y}): the corners of a path to keep to, as down the middle of a maze's lanes, where the shortest way would cut across. A walk still goes round solids on each leg between them, and turns to face each leg"
      ),
    arrow: IdSchema.optional().describe(
      'aim only: the id of the arrow in the cast (a prop with `grip` at its nock and `tip` at its head, drawn pointing right). The engine puts it on the string once the archer has turned to `to` and has a hand on the string (taking it off any bow it was on), shows it drawn back with the string, and a `shoot` looses it; aimed and lowered without a shot, it stays on the bow, pointing down'
    ),
    say: z
      .string()
      .optional()
      .describe(
        "A line in a bubble, spoken in the character's voice with the emotion it has then. Put a sound that is not words between asterisks, '*गुर्रर!* कौन है?' or '*Grrr!* Who is there?': it is shown, never read out, and a `sound` on the same action is what is heard; the voice waits for that sound when the line opens with it"
      ),
    bubble: z
      .enum(['speech', 'thought', 'shout'])
      .optional()
      .describe('speech (default), thought (the mouth stays still, nobody looks) or shout'),
    emotion: EmotionSchema.optional().describe(
      "The actor's face from now on, and how its lines are said: set it before or on the line that needs it. On a caption: how the narrator reads that caption (happy for a stirring march poem, sad for a loss); calm without it"
    ),
    face: z
      .record(z.string(), z.string())
      .optional()
      .describe(
        "Force part variants, e.g. { mouth: 'grin' }, until the shot ends (a forced part does not blink or talk); '' hands a part back to the emotion"
      ),
    caption: z
      .string()
      .optional()
      .describe(
        "Narration at the bottom or a title card, read by the project's narrator. As in `say`, *marked* text is shown and not read"
      ),
    captionStyle: z
      .enum(['title', 'narration', 'verse'])
      .optional()
      .describe(
        "'narration' (default): a strip at the bottom (the top when it would cover a face). 'title': a centred card. 'verse': a poem's lines, one per \\n, large across the bottom of the picture, each lit as the narrator reaches it, for a film of a poem read over pictures. In a film the picture is raised just enough that the cast stands clear of the verse, the ground carried on below it; when it cannot be (a close shot), the verse goes to the top if the bottom would cover a face"
      ),
    meaning: z
      .string()
      .min(1)
      .optional()
      .describe(
        "With captionStyle 'verse': what the verse means, in plain words a child knows, drawn small under it in brackets (give it without them) for a reader who wants it. Written only: never spoken, never in the subtitles. Only for a verse with a hard word or idea"
      ),
    translation: z
      .record(z.string().regex(/^[a-z]{2,3}$/), z.string().min(1))
      .optional()
      .describe(
        "This action's say or caption in other languages, for the subtitles in the .mkv the render writes: { en: 'Who is there?' }, keyed by language code. Translate the meaning, not word for word; *marked* sounds are shown as in the bubble. Give every line one or none: a line without it has no subtitle in that language"
      ),
    /** Camera target, tweened over `duration` (default 1s; 0.05 for a cut). */
    camera: CameraSchema.partial().optional(),
    hand: z
      .enum(['near', 'far', 'back'])
      .optional()
      .describe(
        "Which of a person's hands, instead of the one that holds unless told (armR, on the side the person faces: the far arm of a body drawn three-quarters, the near one front-on): on an attach (with or without pickup or give) the one that takes the prop, on a hold or a wipe the one that goes to `to` (with the tool it carries, if any), on a point, a wave or a strike the one raised. near is the arm drawn in front, far the one behind the body, so a person can carry two things, one in each hand. A prop in an arm drawn behind the body is drawn behind its holder. An empty-handed hold or wipe that doesn't say takes the other hand where only that one reaches. back (on an attach, with or without pickup): carried on the back, hung by its grip from high between the shoulders and drawn behind the whole body (a bundle of firewood on shoulder ropes, a cloth bundle tied on, a baby), leaving both hands free; it leans, bobs, turns and sits or kneels with the torso. One thing on the back; a pickup lifts it there from the holding hand, a putdown (no hand needed) takes it off with that hand. Lying down, it fades out (back as they get up): put it down first to leave it in sight"
      ),
    amount: z
      .number()
      .min(0)
      .max(1)
      .optional()
      .describe(
        'bow, duck, laugh, pull: how big, 0..1. A bow: 0.25 a small courtly bow, 0.5 (default) from the waist, 1 a deep one, the back level. A duck: how low (default 0.6). A laugh: 0.3 a chuckle, 0.6 (default) a laugh, 1 a roar with the head thrown right back. A pull: how hard, 0.3 a tug, 0.6 (default) a haul, 1 everything it has, leant right back'
      ),
    lean: z
      .number()
      .min(0)
      .max(1)
      .optional()
      .describe(
        'walk, run: a person bowed forward from the hips the whole way, 0..1: 0.3 stooped under a load, 0.5 bowed into a gale or a blizzard, 1 doubled over, near level. The head comes up a little to see ahead, the arms hang and swing from the leaned shoulders (what a hand holds stays in it, a load on the back goes over with the torso), and the steps come shorter and quicker, heavy going; it tips over as the walk sets off and straightens as it stops. The wind leans no one by itself: give it to whoever struggles'
      ),
    count: z
      .number()
      .int()
      .min(1)
      .max(12)
      .optional()
      .describe(
        'pull: how many jerks, spread over its duration (default 3). Pulled free (attach), it comes loose on the last'
      ),
    knees: z
      .union([z.literal(1), z.literal(2)])
      .optional()
      .describe(
        'kneel: down on the back knee, the front foot planted ahead (1, default), or on both (2). A long skirt is drawn kneeling in legR.kneel (one knee) and legR.knees (both)'
      ),
    propped: z
      .boolean()
      .optional()
      .describe(
        "lie: a person lies with the head and shoulders raised, as on someone's lap, a pillow or a rock; a lie with it while already lying raises them over its duration (taken up into someone's lap where they fell), one without lets them back down. A torso drawn so in lie.propped (and lie.propped.closed) is drawn instead of lie. Cast the one whose lap it is sitting just behind the head (sit with no seat), holding them (hold)"
      ),
    stoop: z
      .enum(['knees', 'waist'])
      .optional()
      .describe(
        'pickup, putdown, hold, wipe: how a person gets down to something low. knees (default) crouches, the back leaning; waist bends over from the hips with the legs straight (an old man picking a coin off the floor, a gardener at a bed)'
      ),
    attach: z
      .union([IdSchema, z.literal(false)])
      .optional()
      .describe(
        "Carry this actor (a prop): the id of the carrier, whose holding hand (armR, on the side it faces; `hand` names the other: 'near' the arm drawn in front, 'far' the one behind; a four-legged animal's mouth) holds it at the prop's grip (`grips` per look), wherever the arm is, a drawn arm pose too (`hands`); false lets go, and it falls straight down to the floor its carrier stands on. With do: 'pickup' the carrier takes it from where it is, stooping to the floor for it or reaching out to it on a table or a shelf; with attach false and do: 'putdown' the carrier sets it down (at `to`, a table top reached out to, else on the floor under the hand); with do: 'give' whoever holds it hands it over: both reach out, it changes hands where their hands meet, half way through, and both arms come back (stand them close enough for their hands to meet); with do: 'pull' the carrier hauls on it with both hands, jerking (`count`), and it comes free into the near hand on the last jerk, the carrier staggering back a step (sat, rocking back)"
      ),
    catch: z
      .union([z.string().min(1), z.literal(false)])
      .optional()
      .describe(
        "Catch the tip of one of the actor's parts at `to` from t (a tail shut in a split log, a plait caught on a branch): the part bends along its links (`chains`; a stiff part turns) to keep its tip there while the body moves, stiffer at the root, and its springs stop swinging it. Too far for it to reach, it is pulled straight toward the point (the world check warns, contact.catch). false lets go of whatever is caught: it swings back on its spring"
      ),
    weather: WeatherSchema.optional().describe(
      'The weather turns to this over duration (default 2 s): the rain easing off, storm clouds rolling in, night falling with `light`. It replaces the weather in force; {} clears it'
    ),
    lightning: z
      .literal(true)
      .optional()
      .describe(
        "A lightning strike now: a bolt in the sky (needs the scene's far layer) and a flash"
      ),
    sound: z
      .string()
      .min(1)
      .optional()
      .describe(
        "A sound at t: a bundled name from list_sounds (lion-roar, knock, splash) or a file in the project's audio/ folder without its extension. With actor, it is heard from where the actor is, left or right. Footsteps, rain and the like are the engine's; do not add them"
      ),
    volume: z
      .number()
      .min(0)
      .max(2)
      .optional()
      .describe("The sound's loudness: 1 as recorded (default), 0.5 distant, 1.5 close"),
    startles: z
      .boolean()
      .optional()
      .describe(
        "On a sound: whether it startles everyone else in the shot. The loud bundled ones do on their own (list_sounds marks them: a roar or a hiss scares, a crash or a bray makes them jump): each one awake with eyes looks scared or surprised at once, and turns to the sound's actor if it is free to. One at a `volume` under 0.6 is far off and startles nobody. false for one that should not (a roar they expect); true for a project's own sound that should. Whoever the shot gives a face, an emotion or a turn of its own just then is left to it. Running away is the story's: write it, with `reacts`"
      ),
    audience: z
      .union([z.literal('all'), z.array(IdSchema)])
      .optional()
      .describe(
        "On a line: who else listens, and turns to face the speaker, besides the one it is said `to`: actor ids, or 'all' for everyone in the shot (the animals hearing the lion who speaks to one of them). Without it a line said `to` someone is heard by that one alone, a reply by the one replied to, and the only speaker in a shot by everyone"
      ),
    reacts: IdSchema.optional().describe(
      'What this action is a reaction to: the id of the actor that caused it (a run away from the lion, a scared look at the bray, a laugh at the joke). The engine turns this actor to look at the cause just before, so the reaction reads as seen; one facing away that cannot turn (walking, busy, asleep) is a world finding'
    ),
    on: IdSchema.optional().describe(
      "With a walk, run, move, fly or jump that has a `to`, or with set.at: the id of the actor this one ends up standing on (a mouse on a sleeping lion's back), so it is drawn in front of that actor from when it sets off until a later move without `on` lands somewhere else. Put `to` on the top of that actor (read where it is off a preview_frame). It rides along on that spot of its body as the other gets up, walks or turns; a hop to another spot up there needs `on` again. With a sit (no `to`): a rider getting up astride a mount (a prince onto his peacock or horse): a hop from beside it onto its `saddle`, landing sat with the near leg down its flank and the far one behind it; it then rides through the mount's walks, runs, flights and turns, facing as the mount faces and leaning into a run or a flight, until a move without `on` (a jump to the ground) takes it off"
    ),
    fade: z
      .number()
      .min(0)
      .max(1)
      .optional()
      .describe(
        "How solid this actor ends up, reached gradually over the action's `duration` (default 1 s), from however solid it is now: 0 a ghost thinning into air, 0.5 a shade you can see through, 1 back to solid. It stays so until changed. The whole figure fades as one, so overlapping parts never show through each other; what it carries fades with it"
      ),
    /** Instant state changes. */
    set: z
      .object({
        facing: FacingSchema.optional(),
        scale: z.number().positive().optional(),
        visible: z.boolean().optional(),
        hidden: z
          .boolean()
          .optional()
          .describe(
            'Out of sight behind the art in front of it from now (true), or no longer (false: a peek out, stepping out from behind the rock). See the cast `hidden`'
          ),
        opacity: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe(
            'How solid it is from now, at once: see the cast `opacity`; `fade` gets there gradually'
          ),
        at: PositionSchema.optional(),
      })
      .optional(),
  })
  .refine(
    (a) =>
      a.do ||
      a.say ||
      a.emotion ||
      a.face ||
      a.caption ||
      a.camera ||
      a.set ||
      a.lightning ||
      a.weather ||
      a.sound ||
      a.attach !== undefined ||
      a.catch !== undefined ||
      a.fade !== undefined,
    'an action needs at least one of: do, say, emotion, face, caption, camera, set, fade, attach, catch, lightning, weather, sound'
  )
  .refine((a) => a.t !== undefined || a.after !== undefined, 't (or after) is required')
  .refine(
    (a) => a.t === undefined || a.after === undefined,
    'give t or after, not both (patch_shot: set the other to null)'
  )
  .refine((a) => !a.translation || a.say || a.caption, 'translation needs a say or caption')
  .refine(
    (a) =>
      !a.on ||
      a.set?.at !== undefined ||
      (a.do === 'sit' && a.to === undefined) ||
      (a.to !== undefined && a.do !== undefined && isMoveVerb(a.do)),
    'on needs a walk, run, move, fly or jump with a `to`, a sit (astride, no `to`) or set.at: how the actor gets up there'
  )
  .refine(
    (a) =>
      !(
        a.do ||
        a.say ||
        (a.emotion && !a.caption) ||
        a.face ||
        a.set ||
        a.attach !== undefined ||
        a.catch !== undefined
      ) || a.actor,
    'actor is required for do/say/face/set/attach/catch, and for emotion except on a caption'
  )
  .refine(
    (a) => typeof a.catch !== 'string' || (a.to !== undefined && !a.do && !a.say),
    'catch needs `to` (where the tip is caught) and no do or say in the same action (they read `to` too)'
  )
  // An action placed `after` a line has its t worked out when the shot is loaded
  // (timeActions); until then it is 0, so everything that reads a shot sees a time.
  .transform((a) => ({ ...a, t: a.t ?? 0 }));
export type Action = z.infer<typeof ActionSchema>;

export const CastMemberSchema = z.object({
  at: PositionSchema,
  facing: FacingSchema.default('right'),
  scale: z.number().positive().default(1),
  visible: z.boolean().default(true),
  hidden: z
    .boolean()
    .optional()
    .describe(
      "Meant to be out of sight behind what is drawn in front of it: the scene's foreground or near layer, a solid drawn by `depth` in front of it, or someone nearer (a spy behind the boulder, a thief behind the hedge). Drawn as usual, unlike `visible: false`; the check renders the frame and flags any of it that shows. `set: { hidden: false }` for a peek out, `true` again to duck back"
    ),
  opacity: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe(
      'How solid it is drawn, 1 (default) to 0: below 1 the scene shows through the whole figure as one (a ghost, a shade of the dead, a memory). `set: { opacity }` changes it at once, `fade` gradually'
    ),
  emotion: EmotionSchema.default('neutral'),
  on: IdSchema.optional().describe(
    "The id of the actor this one starts the shot standing on (a mouse already on a sleeping lion's back), so it is drawn in front of it and rides along on it; `at` is the spot on its top. A rider already astride: cast it `on` its mount and open with a `sit` `on` it at t 0 with `duration` 0.05"
  ),
});

export const ShotSchema = z.object({
  id: IdSchema,
  scene: IdSchema,
  description: z.string().optional(),
  duration: z.number().positive(),
  /** Character id -> starting placement. */
  cast: z.record(IdSchema, CastMemberSchema).default({}),
  camera: CameraSchema.default({ zoom: 1 }),
  /** Seconds of fade from black at the start / to black at the end. */
  fadeIn: z.number().min(0).default(0),
  fadeOut: z.number().min(0).default(0),
  crossfade: z
    .number()
    .min(0)
    .default(0)
    .describe(
      "Seconds this shot dissolves in from the previous one at its start (default 0, a cut). The previous shot's last moment carries on underneath, so it needs no fadeOut"
    ),
  cut: z
    .enum(['next', 'later'])
    .optional()
    .describe(
      "Whether time passes at the cut from the shot before: 'next' (the default for a cut) if it carries straight on, 'later' (the default with a crossfade) if not. In the same scene, 'next' starts everyone where, how and as they were left (a turn shown as a turn), and 'later' starts the cast afresh. In another scene the cast always starts afresh, but 'next' (a closer view, an insert of the same moment) keeps two who show on both sides on the sides they were on (the 180° rule)"
    ),
  weather: WeatherSchema.optional().describe(
    "This shot's weather instead of the scene's (the rain has stopped, a storm is coming); {} for clear weather in a scene that has some"
  ),
  effects: z
    .array(EffectSchema)
    .optional()
    .describe(
      "Effects for this shot only, drawn and heard after the scene's own: a breath or a mist in one moment (a `start` is seconds into this shot), so the scene need not be copied to add one"
    ),
  music: MusicSchema.optional().describe(
    "This shot's music instead of the project's: a track name, { track, volume }, or false for silence"
  ),
  still: IdSchema.optional().describe(
    "A painted picture as the shot's backdrop, under everything else: the id of stills/<id>.png (or .jpg), a painting or illustration made elsewhere, for a film told in still pictures. It is scaled to cover the frame, its middle kept, and moves with the camera like the stage: a slow camera zoom or pan over it is the gentle movement such a film needs. Paint the picture at the frame's shape, with the space the captions will use (a reel's verse: the top third) left plain"
  ),
  sketch: IdSchema.optional().describe(
    "A sketch drawn on the stage under the scene's svg and the cast: the id of sketches/<id>.js, p5-style code for what shapes and SVG cannot draw (ink in water, glowing smoke, particles, generative patterns). It runs from the shot's start, one draw() per frame, and moves with the camera like the stage (or, with p.screen, draws what the camera shows, sharp at any zoom)"
  ),
  sketchParams: z
    .record(z.string(), z.union([z.number(), z.string(), z.boolean()]))
    .optional()
    .describe(
      'Values handed to the sketch as p.params (p.params.speed), so one sketch serves several shots and tuning is an edit here: { "speed": 2, "palette": "dusk", "trails": true }'
    ),
  allow: AllowSchema,
  actions: z.array(ActionSchema).default([]),
});
export type Shot = z.infer<typeof ShotSchema>;

/**
 * Volume per layer of the film's sound, on top of the engine's own levels. Left out is 1
 * (no default, which zod would fill in and the project would then save).
 */
const MixLevel = z.number().min(0).max(4).optional();
export const MixSchema = z
  .object({
    voices: MixLevel.describe('Every spoken line, narrator included'),
    music: MixLevel.describe('The music'),
    ambience: MixLevel.describe("Each place's background sound, rain and wind included"),
    effects: MixLevel.describe("Sounds, footsteps and the engine's own effects"),
  })
  .describe(
    "The balance of the film's sound: a volume per layer, 1 as the engine sets it, 0.5 half as loud (-6 dB), 2 twice (+6 dB), 0 silent. Music and ambience already sit well under the voices and duck further while anyone speaks; set this only when a listen says a layer is too loud or too quiet. The review app (talekit serve) has sliders for it"
  );
export type Mix = z.infer<typeof MixSchema>;

export const ProjectMetaSchema = z.object({
  title: z.string().min(1),
  width: z.number().int().positive().default(1280),
  height: z.number().int().positive().default(720),
  fps: z.number().int().positive().default(24),
  /** Font stack for bubbles and captions in Latin script; Devanagari always uses the bundled Baloo 2. */
  font: z
    .string()
    .default('Chalkboard SE, Comic Neue, Comic Sans MS, Arial Rounded MT Bold, sans-serif'),
  music: MusicSchema.optional().describe(
    'The music under every shot that does not choose its own (default: none)'
  ),
  narrator: VoiceSchema.optional().describe(
    'The voice that reads the captions, narration and titles (list_voices). Without one they are silent'
  ),
  mix: MixSchema.optional(),
  text: z
    .enum(['all', 'titles'])
    .optional()
    .describe(
      "What is written on the picture. 'all' (default): bubbles for the lines and the narration strips, burnt in. 'titles': only title cards and verse (`captionStyle: 'title'` or `'verse'`); every line is still spoken and goes to the .mkv's subtitles and the .srt, like a feature film's, for a film whose viewers turn captions on themselves"
    ),
});
export type ProjectMeta = z.infer<typeof ProjectMetaSchema>;

/** Everything needed to render, fully loaded in memory. */
export interface Project {
  meta: ProjectMeta;
  characters: Record<string, Character>;
  scenes: Record<string, Scene>;
  /** In playback order. */
  shots: Shot[];
  /** The sketches/ folder's code, by id; absent when the project was not loaded from disk. */
  sketches?: Record<string, SketchFile>;
  /** The stills/ folder's pictures, by id (a shot's `still`). */
  stills?: Record<string, StillFile>;
  /** What the project's audio/ folder holds; absent when the project was not loaded from disk. */
  audio?: ProjectAudio;
}

export interface SketchFile {
  /** Absolute path of sketches/<id>.js. */
  file: string;
  /** Its modification time: an edited sketch is run afresh. */
  version: number;
}

export interface StillFile {
  /** Absolute path of stills/<id>.png (or .jpg). */
  file: string;
  /** Its modification time: a repainted picture is not taken from a cache. */
  version: number;
}

export interface ProjectAudio {
  /** Absolute path of the audio/ folder. */
  dir: string;
  /** Sound name (the file name without its extension) -> file name in the folder. */
  files: Record<string, string>;
  /** Spoken lines already made, by line key (see engine/voice.ts), in audio/voices/. */
  voices: Record<string, VoiceClip>;
}

export interface VoiceClip {
  /** File name in audio/voices/. */
  file: string;
  /** Seconds. */
  duration: number;
  /** Loudness, 0 to 1, ENVELOPE_RATE times a second: what the mouth follows. */
  envelope: number[];
  /** No take of it said the line (the speech check): what the kept one was heard to say. */
  doubt?: { heard: string };
}
