import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addNote,
  checkNote,
  deleteNote,
  describeNote,
  loadNotes,
  markSpot,
  notesPath,
  reopenNote,
  setNoteStatus,
} from '../src/project/notes.js';
import { createProject } from '../src/project/store.js';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'talekit-notes-'));
  await createProject(root, { title: 't' });
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe('review notes', () => {
  it('starts empty and numbers notes in order', async () => {
    expect(await loadNotes(root)).toEqual([]);
    const a = await addNote(
      root,
      { kind: 'shot', id: 'well', t: 9.2 },
      'the lion never looks down'
    );
    const b = await addNote(root, { kind: 'character', id: 'lion' }, '  mane too dark  ');
    expect(a.id).toBe('n1');
    expect(b.id).toBe('n2');
    expect(b.text).toBe('mane too dark');
    expect(a.status).toBe('open');
    const stored = JSON.parse(await readFile(notesPath(root), 'utf8'));
    expect(stored).toHaveLength(2);
  });

  it('numbers the next note from the highest id that still exists', async () => {
    await addNote(root, { kind: 'scene', id: 'well' }, 'a');
    const b = await addNote(root, { kind: 'scene', id: 'well' }, 'b');
    await deleteNote(root, b.id);
    const c = await addNote(root, { kind: 'scene', id: 'well' }, 'c');
    // n2 was deleted, so the next id is n2 again: an id only has to be unique among the
    // notes that exist at the same time, and short ids are what a person will type.
    expect(c.id).toBe('n2');
    expect((await loadNotes(root)).map((n) => n.id)).toEqual(['n1', 'n2']);
  });

  it('refuses empty text, a bad target and a note that does not exist', async () => {
    await expect(addNote(root, { kind: 'shot', id: 'well' }, '   ')).rejects.toThrow('empty');
    await expect(addNote(root, { kind: 'prop' as 'shot', id: 'x' }, 'text')).rejects.toThrow();
    await expect(setNoteStatus(root, 'n99', 'done')).rejects.toThrow("no note 'n99'");
  });

  it('describes a note the way the agent reads it', async () => {
    const a = await addNote(root, { kind: 'shot', id: 'well', t: 9.2 }, 'lion never looks down');
    expect(describeNote(a)).toBe('n1 · shot well @ 9.20s · lion never looks down');
    const b = await addNote(root, { kind: 'character', id: 'lion' }, 'mane');
    expect(describeNote({ ...b, status: 'done' })).toBe('n2 · character lion · mane (done)');
  });

  it('keeps a resolved note waiting for the person until they agree or reopen it', async () => {
    const a = await addNote(root, { kind: 'shot', id: 'well', t: 1 }, 'tail clips the leg');
    expect((await setNoteStatus(root, a.id, 'done')).toCheck).toBe(true);
    expect((await checkNote(root, a.id)).toCheck).toBeUndefined();
    // Resolved again after a reopen, it waits again; the reply is kept with the note.
    await setNoteStatus(root, a.id, 'done');
    const back = await reopenNote(root, a.id, ' still clips at the end ');
    expect(back.status).toBe('open');
    expect(back.toCheck).toBeUndefined();
    expect(back.replies?.map((r) => r.text)).toEqual(['still clips at the end']);
    await expect(checkNote(root, a.id)).rejects.toThrow('not done');
    expect(describeNote(back)).toBe(
      'n1 · shot well @ 1.00s · tail clips the leg · reopened: still clips at the end'
    );
  });

  it('names a pinned spot and rings it on the frame', async () => {
    const a = await addNote(
      root,
      { kind: 'shot', id: 'well', t: 2, at: { x: 412.4, y: 630 } },
      'this'
    );
    expect(describeNote(a)).toBe('n1 · shot well @ 2.00s, at (412, 630) · this');
    // On a board the spot is in the picture's own pixels, and says so.
    const b = await addNote(
      root,
      { kind: 'file', id: 'arms/a.png', at: { x: 80, y: 1210 } },
      'the arm on the knee'
    );
    expect(describeNote(b)).toBe(
      'n2 · file arms/a.png, at (80, 1210) in the image · the arm on the knee'
    );
    const svg = markSpot(
      "<svg width='720' height='1280'></svg>",
      { x: 10, y: 20 },
      { width: 720, height: 1280 }
    );
    expect(svg).toMatch(/<circle cx='10' cy='20'[^>]*\/><circle[^>]*\/><\/svg>$/);
  });
});
