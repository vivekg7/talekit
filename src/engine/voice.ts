import { actionSalt, resolveSound, soundLength } from './sources.js';
import type { Action, Emotion, Project, Shot, Voice, VoiceClip } from './types.js';

/** Samples per second of a clip's loudness envelope. */
export const ENVELOPE_RATE = 50;
/** Seconds a bubble or caption stays up after its line is spoken. */
export const LINGER = 0.5;
/** A mouth opens above this share of the line's loudest moment. */
const OPEN_AT = 0.22;
/**
 * Longest a line's voice waits for the sound it opens with: a long recording (a growl that
 * rumbles on) tails off under the first words rather than holding them back.
 */
const MAX_LEAD = 2;

export interface VoiceSpec {
  engine: string;
  name: string;
  speed: number;
  pitch: number;
}

export function voiceSpec(v: Voice): VoiceSpec {
  const { id, speed = 1, pitch = 0 } = typeof v === 'string' ? { id: v } : v;
  const [engine, name] = id.split(':');
  return { engine, name, speed, pitch };
}

/**
 * A line as the bubble or caption shows it. Text between asterisks is a sound, not words
 * (`*गुर्रर!* कौन है?`): it is shown without the asterisks and never spoken.
 */
export function shownText(text: string): string {
  return text.replace(/\*([^*]*)\*/g, '$1');
}

/** A line cut to at most n characters, with an ellipsis where it was cut, for a message. */
export const shorten = (s: string, n = 40): string =>
  s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;

/** What the voice says: the line without its *marked* sounds; empty when nothing is left to say. */
export function spokenText(text: string): string {
  const words = text
    .replace(/\*[^*]*\*/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s!?,.;:।…-]+/, '')
    .trim();
  return /\p{L}/u.test(words) ? words : '';
}

/** One spoken line: who says it, in what voice and mood, and where it falls. */
export interface Line {
  key: string;
  voice: VoiceSpec;
  /** The words, without the marked sounds. */
  text: string;
  shot: string;
  /** Index of the action in the shot. */
  action: number;
  /** The speaker; none for the narrator. */
  actor?: string;
  style: 'speech' | 'thought' | 'shout' | 'narration' | 'title' | 'verse';
  /** How the speaker feels as they say it: their emotion then, so face and voice agree. */
  emotion: Emotion;
  /** Seconds after the action's t that the voice starts (a growl first, then the words). */
  lead: number;
}

/** FNV-1a, twice with different seeds: a short, stable name for a line's audio. */
function hash(s: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x01000193 + 2);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/**
 * The cache key of a line: the same voice saying the same words in the same way is the
 * same audio. kit/talekit/shots.py derives it too (with spokenText and emotionAt) to pace
 * lines before their shots exist: change both; test/kit.test.ts catches drift.
 */
function lineKey(voice: VoiceSpec, text: string, style: Line['style'], emotion: Emotion): string {
  return hash(
    `${voice.engine}:${voice.name}|${voice.speed}|${voice.pitch}|${style}|${emotion}|${text.trim()}`
  );
}

/** An actor's emotion at shot time t: the last one set by then, else the one it starts with. */
function emotionAt(shot: Shot, actor: string, t: number): Emotion {
  let at = -Infinity;
  let emotion = shot.cast[actor]?.emotion ?? 'neutral';
  for (const a of shot.actions)
    if (a.actor === actor && a.emotion && a.t <= t && a.t >= at) {
      at = a.t;
      emotion = a.emotion;
    }
  return emotion;
}

/**
 * Seconds a line's voice waits after its action's t: a line that opens with a marked sound
 * (`*गुर्रर!* …`) and plays a bundled `sound` speaks once the sound is over, or after
 * MAX_LEAD.
 */
export function lineLead(project: Project, shot: Shot, a: Action): number {
  const text = a.say ?? a.caption;
  if (!text || !a.sound || !/^\s*\*/.test(text)) return 0;
  const src = resolveSound(project, a.sound, actionSalt(shot, a));
  return Math.min(MAX_LEAD, (src && soundLength(src)) ?? 0);
}

/** Who speaks an action's line, if anyone does. */
function lineOf(
  project: Project,
  shot: Shot,
  a: Action
): Omit<Line, 'shot' | 'action'> | undefined {
  if (a.say && a.actor) {
    const v = project.characters[a.actor]?.voice;
    const text = spokenText(a.say);
    if (!v || !text) return undefined;
    const voice = voiceSpec(v);
    const style = a.bubble ?? 'speech';
    const emotion = emotionAt(shot, a.actor, a.t);
    return {
      key: lineKey(voice, text, style, emotion),
      voice,
      text,
      actor: a.actor,
      style,
      emotion,
      lead: lineLead(project, shot, a),
    };
  }
  if (a.caption && project.meta.narrator) {
    const voice = voiceSpec(project.meta.narrator);
    const text = spokenText(a.caption);
    if (!text) return undefined;
    const style = a.captionStyle ?? 'narration';
    const emotion = a.emotion ?? 'neutral';
    return {
      key: lineKey(voice, text, style, emotion),
      voice,
      text,
      style,
      emotion,
      lead: lineLead(project, shot, a),
    };
  }
  return undefined;
}

/** Every voiced line in these shots, in order. */
export function voiceLines(project: Project, shots: Shot[] = project.shots): Line[] {
  const out: Line[] = [];
  for (const shot of shots)
    shot.actions.forEach((a, action) => {
      const line = lineOf(project, shot, a);
      if (line) out.push({ ...line, shot: shot.id, action });
    });
  return out;
}

/** The audio made for an action's line, once it has been. */
export function clipFor(project: Project, shot: Shot, a: Action): VoiceClip | undefined {
  const line = lineOf(project, shot, a);
  return line && project.audio?.voices[line.key];
}

/** Estimated seconds a line is up when it has no audio: about 0.4 s a word. */
export function sayDuration(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1.8, 1.0 + words * 0.4);
}

/**
 * How long a `say` bubble or a caption stays up: as long as its sound and audio play and a
 * beat more (or the action's `duration`, if that is longer: a voice is never cut short),
 * else what the action says, else an estimate from the words (a caption, 3 s).
 */
export function lineDuration(project: Project, shot: Shot, a: Action): number {
  const lead = lineLead(project, shot, a);
  const clip = clipFor(project, shot, a);
  if (clip) return Math.max(a.duration ?? 0, lead + clip.duration + LINGER);
  if (a.duration) return a.duration;
  const text = a.say ?? a.caption ?? '';
  if (lead && !spokenText(text)) return lead + LINGER;
  return lead + (a.say ? sayDuration(shownText(a.say)) : 3);
}

/**
 * When a line stops being spoken: its voice's end once it has one, else when its bubble or
 * caption comes down.
 */
export function lineEnd(project: Project, shot: Shot, a: Action): number {
  const clip = clipFor(project, shot, a);
  return clip
    ? a.t + lineLead(project, shot, a) + clip.duration
    : a.t + lineDuration(project, shot, a);
}

/**
 * Give every action placed `after` a line its t: that many seconds after the line listed
 * before it stops being spoken, in list order, so a chain of replies follows each line's
 * real length. Run again whenever the voices change.
 */
export function timeActions(project: Project, shot: Shot): void {
  const placed = shot.actions.filter((a) => a.after !== undefined);
  if (!placed.length) return;
  // Not yet placed, so a line's mood (its emotion by then) does not count them.
  for (const a of placed) a.t = NaN;
  let end = 0;
  for (const a of shot.actions) {
    if (a.after !== undefined) a.t = Math.round((end + a.after) * 100) / 100;
    if (a.say || a.caption) end = lineEnd(project, shot, a);
  }
}

/** Whether a voiced mouth is open `u` seconds into its line. */
export function mouthOpen(clip: VoiceClip, u: number): boolean {
  const i = Math.floor(u * ENVELOPE_RATE);
  if (i < 0 || i >= clip.envelope.length) return false;
  return clip.envelope[i] > OPEN_AT;
}

const verseBreaks = new WeakMap<Action, { clip?: VoiceClip; breaks: number[] }>();

/**
 * Which line of a verse caption is being read `t` seconds into the shot: 0, 1, …; -1
 * before the voice starts, and the number of lines once it has finished (all read). The
 * take is shared out by letters, then each break moves to the quietest moment within half a
 * line of it, the breath the reader takes between lines.
 */
export function verseLine(project: Project, shot: Shot, a: Action, t: number): number {
  const lines = shownText(a.caption ?? '')
    .split('\n')
    .filter((l) => l.trim());
  const start = a.t + lineLead(project, shot, a);
  if (t < start) return -1;
  const clip = clipFor(project, shot, a);
  let known = verseBreaks.get(a);
  if (!known || known.clip !== clip) {
    const len = clip ? clip.duration : lineDuration(project, shot, a) - LINGER;
    const weight = lines.map((l) => Math.max(1, l.replace(/\s/g, '').length));
    const total = weight.reduce((x, y) => x + y, 0);
    let acc = 0;
    const breaks = weight.slice(0, -1).map((w) => {
      acc += w;
      const at = (acc / total) * len;
      if (!clip?.envelope.length) return at;
      const env = clip.envelope;
      const mid = at * ENVELOPE_RATE;
      const reach = (len / lines.length / 2) * ENVELOPE_RATE;
      let best = -1;
      let score = Infinity;
      // Quietest first; between equally quiet moments, the one nearest the even share.
      for (
        let i = Math.max(0, Math.ceil(mid - reach));
        i <= Math.min(env.length - 1, mid + reach);
        i++
      ) {
        const s = env[i] + (1e-3 * Math.abs(i - mid)) / Math.max(1, reach);
        if (s < score) [best, score] = [i, s];
      }
      return best < 0 ? at : best / ENVELOPE_RATE;
    });
    known = { clip, breaks };
    verseBreaks.set(a, known);
  }
  if (clip && t - start >= clip.duration) return lines.length;
  const i = known.breaks.findIndex((b) => t - start < b);
  return i < 0 ? lines.length - 1 : i;
}
