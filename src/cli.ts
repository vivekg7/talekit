#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { movieDuration } from './engine/timeline.js';
import { staging, stagedWhat } from './engine/stage.js';
import type { Project } from './engine/types.js';
import { LIBRARY, copyFromLibrary } from './library/index.js';
import { createProject, loadProject, projectPaths } from './project/store.js';
import { formatProblems, hasErrors, speechProblems, validateProject } from './project/validate.js';
import { postProblems } from './project/posts.js';
import { frameSvg, inlinePictures, tunedShot } from './render/sketch.js';
import { rasterize } from './render/raster.js';
import { criticSheetsSvg, readThrough } from './render/critic.js';
import { guideSection } from './project/guide.js';
import { coverSvg, coverWidth } from './render/cover.js';
import {
  characterSheetSvg,
  constructionSheetSvg,
  contactSheetSvg,
  findingFrameSvg,
  sceneSheetSvg,
  sheetTarget,
} from './render/sheets.js';
import { writeMkv } from './render/mkv.js';
import { isPortrait } from './engine/format.js';
import { remixVideo, renderVideo } from './render/video.js';
import { hearingLines, makeVoices, type VoiceReport } from './project/voices.js';
import { listOptions } from './project/options.js';

const USAGE = `talekit — 2D films, reels and animations made by AI agents
(the file format and workflow: docs/authoring-guide.md)

  talekit init <dir> --title "…" [--width 1280 --height 720 --fps 24]   720x1280 is a reel
  talekit check <dir> [--frames dir]           validate files, cross references, the world and the
                                               post text in out/; --frames: a ringed picture per world finding
  talekit explain <dir> [shotId]               the turns, walks, sits and startles the engine adds
  talekit library                              list built-in characters and scenes
  talekit copy <dir> <libraryId> [--as <id>]   copy a built-in into the project
  talekit sheet <dir> <id> [--kind character|scene] [-o file.png]
                                               pose + construction sheet (character) or anchor sheet
                                               (scene); --kind when a character and a scene share the id
  talekit frame <dir> <shotId> [-t 1.5] [-o file.png] [--svg] [--debug] [--param k=v]
                                               -t 3,9,15: one picture per time, the sketch run once
                                               (out/frame-<shot>-<t>.png, or -o's name with -<t>)
  talekit contact <dir> <shotId> [-n 6] [-o file.png] [--param k=v]
                                               --param: a sketchParams value for this picture only
  talekit critic <dir> [shotId] [-o dir]       the critic's checklist, read-through and each shot's frames
                                               at its beats (into out/critic/)
  talekit cover <dir> <shotId> -t <sec> --title "…" [--sub "…"] [--tag "…"]
                [--zoom 1.3 --focus x,y] [--quiet] [--banner] [-o file.png]
                [--font "Georgia, serif" --color '#f3d9a4']
                                               the thumbnail (out/thumbnail.png, its command in .txt);
                                               --font: a face for Latin words (default rounded Baloo 2);
                                               --banner: a 2560x1440 channel banner (out/banner.png)
  talekit voice <dir> [shotId]                 speak and hear the lines that have no audio yet
  talekit render <dir> [shotId] [-o file.mp4] [--silent]
                                               a whole film (not a reel) also gets a .mkv; --silent: no sound
  talekit remix <dir> [-o file.mp4]            new sound under a rendered film (after a mix change)
  talekit mkv <dir> [-o file.mp4]              rebuild the .mkv from the rendered mp4 (after translations)
  talekit serve <dir> [dir...] [--port 4848] [--open] [--lan]
                                               one review server for films, reels and boards of samples;
                                               --open opens the first, --lan serves it to a phone
  talekit mcp                                  start the MCP server on stdio
`;

/** Write the film's .mkv next to its mp4 and say what is in it. */
async function mkvBeside(project: Project, mp4: string, silent?: boolean): Promise<string> {
  const file = mp4.replace(/\.mp4$/i, '') + '.mkv';
  const r = await writeMkv(project, mp4, file, { silent });
  return `${file}  (sound: ${r.audio.join(', ') || 'none'}; subtitles: ${r.subtitles.join(', ') || 'none'})`;
}

function voiceSummary(r: VoiceReport): string {
  const lines = [`voices: ${r.made} spoken, ${r.kept} already had audio`];
  for (const f of r.failed)
    lines.push(`  failed: ${f.line.shot} action ${f.line.action}: ${f.error}`);
  lines.push(...hearingLines(r));
  return lines.join('\n');
}

/**
 * Take out the pictures an earlier run left in `dir` under names this one writes, so a
 * removed or renamed shot's frames are not read as this film's.
 */
async function clearPngs(dir: string, names: RegExp): Promise<void> {
  if (!existsSync(dir)) return;
  for (const f of await readdir(dir))
    if (names.test(f)) await rm(path.join(dir, f), { force: true });
}

async function savePng(file: string, svg: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, rasterize(svg));
  console.log(file);
}

async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      title: { type: 'string' },
      sub: { type: 'string' },
      tag: { type: 'string' },
      font: { type: 'string' },
      color: { type: 'string' },
      zoom: { type: 'string' },
      focus: { type: 'string' },
      width: { type: 'string' },
      height: { type: 'string' },
      fps: { type: 'string' },
      as: { type: 'string' },
      kind: { type: 'string' },
      out: { type: 'string', short: 'o' },
      time: { type: 'string', short: 't' },
      count: { type: 'string', short: 'n' },
      frames: { type: 'string' },
      port: { type: 'string' },
      open: { type: 'boolean' },
      lan: { type: 'boolean' },
      svg: { type: 'boolean' },
      debug: { type: 'boolean' },
      silent: { type: 'boolean' },
      banner: { type: 'boolean' },
      quiet: { type: 'boolean' },
      param: { type: 'string', multiple: true },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [cmd, ...rest] = positionals;
  if (!cmd || values.help) {
    console.log(USAGE);
    return;
  }
  const num = (v: string | undefined) => (v === undefined ? undefined : Number(v));

  switch (cmd) {
    case 'init': {
      const [dir] = rest;
      if (!dir || !values.title) throw new Error('usage: talekit init <dir> --title "..."');
      const meta = await createProject(dir, {
        title: values.title,
        ...(values.width ? { width: num(values.width)! } : {}),
        ...(values.height ? { height: num(values.height)! } : {}),
        ...(values.fps ? { fps: num(values.fps)! } : {}),
      });
      console.log(`created ${path.resolve(dir)} (${meta.width}x${meta.height} @ ${meta.fps}fps)`);
      return;
    }
    case 'check': {
      const root = rest[0] ?? '.';
      const project = await loadProject(root);
      const problems = [...validateProject(project), ...(await postProblems(root, project))];
      console.log(formatProblems(problems));
      if (values.frames) {
        await clearPngs(values.frames, /^\d{2,}-.+\.png$/);
        const findings = problems.flatMap((p) => (p.finding ? [p.finding] : []));
        for (const [i, f] of findings.entries()) {
          const file = path.join(
            values.frames,
            `${String(i + 1).padStart(2, '0')}-${f.shot}-${f.code}.png`
          );
          await savePng(file, findingFrameSvg(project, f));
        }
      }
      console.log(
        `${Object.keys(project.characters).length} characters, ${Object.keys(project.scenes).length} scenes, ${project.shots.length} shots, ${movieDuration(project).toFixed(1)}s`
      );
      if (hasErrors(problems)) process.exitCode = 1;
      return;
    }
    case 'explain': {
      const [dir, shotId] = rest;
      if (!dir) throw new Error('usage: talekit explain <dir> [shotId]');
      const project = await loadProject(dir);
      const shots = project.shots.filter((s) => !shotId || s.id === shotId);
      if (shotId && !shots.length) throw new Error(`no shot '${shotId}'`);
      for (const shot of shots) {
        const added = staging(project, project.scenes[shot.scene], shot);
        console.log(`${shot.id}: ${added.length ? '' : 'nothing added'}`);
        for (const a of added)
          console.log(`  t=${a.t.toFixed(2)}  ${stagedWhat(a)}  (${a.staged})`);
      }
      return;
    }
    case 'library': {
      for (const c of Object.values(LIBRARY.characters))
        console.log(`character  ${c.id.padEnd(12)} ${c.name} — ${c.description ?? ''}`);
      for (const s of Object.values(LIBRARY.scenes))
        console.log(`scene      ${s.id.padEnd(12)} ${s.name} — ${s.description ?? ''}`);
      return;
    }
    case 'copy': {
      const [dir, libId] = rest;
      if (!dir || !libId) throw new Error('usage: talekit copy <dir> <libraryId> [--as <id>]');
      const file = await copyFromLibrary(dir, libId, values.as);
      console.log(file);
      return;
    }
    case 'sheet': {
      const [dir, id] = rest;
      if (!dir || !id) throw new Error('usage: talekit sheet <dir> <id> [--kind character|scene]');
      const project = await loadProject(dir);
      if (values.kind !== undefined && values.kind !== 'character' && values.kind !== 'scene')
        throw new Error(`--kind is character or scene, not '${values.kind}'`);
      const target = sheetTarget(project, id, values.kind);
      const file = values.out ?? path.join(projectPaths(dir).out, `sheet-${id}.png`);
      if (target.kind === 'scene') await savePng(file, sceneSheetSvg(project, target.scene));
      else {
        await savePng(file, characterSheetSvg(target.character));
        await savePng(
          path.join(path.dirname(file), `construction-${path.basename(file)}`),
          constructionSheetSvg(target.character)
        );
      }
      return;
    }
    case 'frame': {
      const [dir, shotId] = rest;
      if (!dir || !shotId) throw new Error('usage: talekit frame <dir> <shotId> [-t sec]');
      const project = await loadProject(dir);
      const shot = tunedShot(project, shotId, values.param);
      const times = (values.time ?? '0').split(',').map(Number);
      if (times.some((t) => !Number.isFinite(t) || t < 0))
        throw new Error(`-t is seconds, or several joined by commas: not '${values.time}'`);
      const ext = values.svg ? '.svg' : '.png';
      const fileAt = (t: number) =>
        !values.out
          ? path.join(projectPaths(dir).out, `frame-${shotId}-${t}${ext}`)
          : times.length > 1
            ? values.out.replace(/(\.\w+)?$/, `-${t}$1`)
            : values.out;
      // In time order, so a sketch runs once through all of them.
      for (const t of [...times].sort((a, b) => a - b)) {
        const svg = frameSvg(project, shot, t, { debug: values.debug, density: 1 });
        if (values.svg) {
          const file = fileAt(t);
          await mkdir(path.dirname(file), { recursive: true });
          await writeFile(file, inlinePictures(svg));
          console.log(file);
        } else await savePng(fileAt(t), svg);
      }
      return;
    }
    case 'contact': {
      const [dir, shotId] = rest;
      if (!dir || !shotId) throw new Error('usage: talekit contact <dir> <shotId> [-n 6]');
      const project = await loadProject(dir);
      const shot = tunedShot(project, shotId, values.param);
      const p = projectPaths(dir);
      await savePng(
        values.out ?? path.join(p.out, `contact-${shotId}.png`),
        contactSheetSvg(project, shot, num(values.count) ?? 6)
      );
      return;
    }
    case 'critic': {
      const [dir, shotId] = rest;
      if (!dir) throw new Error('usage: talekit critic <dir> [shotId] [-o dir]');
      const project = await loadProject(dir);
      const shots = project.shots.filter((s) => !shotId || s.id === shotId);
      if (shotId && !shots.length) throw new Error(`no shot '${shotId}'`);
      const out = values.out ?? path.join(projectPaths(dir).out, 'critic');
      await mkdir(out, { recursive: true });
      // Shot ids are letters, digits and dashes: safe in a pattern as they are.
      await clearPngs(out, new RegExp(`^${shotId ?? '.+'}-\\d+\\.png$`));
      console.log(await guideSection('The critic'));
      if (!shotId) {
        console.log(`Shots, in order: ${project.shots.map((s) => s.id).join(', ')}\n`);
        const file = path.join(out, 'readthrough.md');
        await writeFile(file, readThrough(project));
        console.log(file);
      }
      for (const shot of shots) {
        const sheets = criticSheetsSvg(project, shot);
        for (let i = 0; i < sheets.length; i++)
          await savePng(path.join(out, `${shot.id}-${i + 1}.png`), sheets[i]);
      }
      return;
    }
    case 'cover': {
      const [dir, shotId] = rest;
      if (!dir || !shotId || !values.title)
        throw new Error('usage: talekit cover <dir> <shotId> -t sec --title "…"');
      const project = await loadProject(dir);
      const shot = project.shots.find((s) => s.id === shotId);
      if (!shot) throw new Error(`no shot '${shotId}'`);
      const [fx, fy] = (values.focus ?? '').split(',').map(Number);
      const svg = coverSvg(project, shot, num(values.time) ?? 0, {
        title: values.title,
        sub: values.sub,
        tag: values.tag,
        zoom: num(values.zoom),
        focus: values.focus ? { x: fx, y: fy } : undefined,
        banner: values.banner,
        quiet: values.quiet,
        font: values.font,
        color: values.color,
      });
      const name = values.banner ? 'banner.png' : 'thumbnail.png';
      const file = values.out ?? path.join(projectPaths(dir).out, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, rasterize(svg, coverWidth(project, values.banner)));
      // Kept beside the picture, so the cover can be drawn again when the art changes.
      const q = (v: string) => (/^[\w.,/:-]+$/.test(v) ? v : `'${v.replace(/'/g, `'\\''`)}'`);
      const args: [string, string | undefined][] = [
        ['-t', values.time],
        ['--title', values.title],
        ['--sub', values.sub],
        ['--tag', values.tag],
        ['--zoom', values.zoom],
        ['--focus', values.focus],
        ['--font', values.font],
        ['--color', values.color],
        ['-o', values.out],
      ];
      const command = ['talekit cover .', q(shotId)]
        .concat(args.filter(([, v]) => v !== undefined).map(([k, v]) => `${k} ${q(v!)}`))
        .concat(values.banner ? ['--banner'] : [])
        .concat(values.quiet ? ['--quiet'] : [])
        .join(' ');
      const note = file.replace(/\.png$/i, '') + '.txt';
      await writeFile(
        note,
        `# Drew ${path.basename(file)}; run in the project directory.\n${command}\n`
      );
      console.log(file);
      return;
    }
    case 'voice': {
      const [dir, shotId] = rest;
      if (!dir) throw new Error('usage: talekit voice <dir> [shotId]');
      const project = await loadProject(dir);
      const shots = shotId ? project.shots.filter((s) => s.id === shotId) : project.shots;
      if (shotId && !shots.length) throw new Error(`no shot '${shotId}'`);
      const r = await makeVoices(dir, project, shots, (d, total) =>
        process.stderr.write(`\r${d}/${total} lines`)
      );
      process.stderr.write('\n');
      // Each option's choices say their own lines too, so they are heard in the review app.
      for (const q of shotId ? [] : await listOptions(dir, project))
        for (const c of q.choices) {
          const over = await loadProject(dir, [c.dir]);
          const o = await makeVoices(
            dir,
            over,
            over.shots.filter((s) => q.touches.includes(s.id))
          );
          r.made += o.made;
          r.failed.push(...o.failed);
          r.doubtful.push(...o.doubtful);
        }
      console.log(voiceSummary(r));
      // A line no take says stops the render, so it fails here too.
      if (r.failed.length || r.doubtful.length) process.exitCode = 1;
      return;
    }
    case 'render': {
      const [dir, shotId] = rest;
      if (!dir) throw new Error('usage: talekit render <dir> [shotId]');
      const project = await loadProject(dir);
      const problems = validateProject(project);
      if (hasErrors(problems)) throw new Error(formatProblems(problems));
      const shots = shotId ? project.shots.filter((s) => s.id === shotId) : project.shots;
      if (shotId && !shots.length) throw new Error(`no shot '${shotId}'`);
      const p = projectPaths(dir);
      const outPath = values.out ?? (shotId ? path.join(p.out, `${shotId}.mp4`) : p.movie);
      const started = Date.now();
      // Lines written since the last voicing are spoken first; without the sidecar they stay silent.
      if (!values.silent)
        await makeVoices(dir, project, shots).then(
          (r) =>
            (r.made || r.failed.length || r.heard || r.doubtful.length || r.hearError) &&
            console.error(voiceSummary(r)),
          (e) => console.error(`voices: ${(e as Error).message}; unvoiced lines stay silent`)
        );
      // A take spoken just now that no retake could make say its line stops it too.
      const misspoken = speechProblems(project, shots);
      if (hasErrors(misspoken)) throw new Error(formatProblems(misspoken));
      const r = await renderVideo(project, {
        outPath,
        shots,
        silent: values.silent,
        onProgress: (d, total) => {
          if (d % 48 === 0 || d === total) process.stderr.write(`\r${d}/${total} frames`);
        },
      });
      process.stderr.write('\n');
      console.log(
        `${outPath}  (${r.seconds.toFixed(1)}s, ${r.frames} frames, ${((Date.now() - started) / 1000).toFixed(1)}s wall)`
      );
      // A reel is posted as the one mp4; only a film gets the .mkv beside it.
      if (!shotId && !isPortrait(project.meta))
        console.log(await mkvBeside(project, outPath, values.silent));
      return;
    }
    case 'remix': {
      const [dir] = rest;
      if (!dir) throw new Error('usage: talekit remix <dir> [-o file.mp4]');
      const project = await loadProject(dir);
      const file = values.out ?? projectPaths(dir).movie;
      const r = await remixVideo(project, file);
      console.log(`${file}  (new sound under ${r.seconds.toFixed(1)}s)`);
      if (!isPortrait(project.meta)) console.log(await mkvBeside(project, file));
      return;
    }
    case 'mkv': {
      const [dir] = rest;
      if (!dir) throw new Error('usage: talekit mkv <dir> [-o file.mp4]');
      const project = await loadProject(dir);
      const problems = validateProject(project);
      if (hasErrors(problems)) throw new Error(formatProblems(problems));
      console.log(await mkvBeside(project, values.out ?? projectPaths(dir).movie));
      return;
    }
    case 'serve': {
      const { serve } = await import('./viewer/server.js');
      const { openInBrowser } = await import('./viewer/open.js');
      // The film, its reel and any board, each under its own path on one port; each page
      // switches to the others, so only the first is opened.
      const dirs = rest.length ? rest : ['.'];
      const { urls } = await serve(dirs, num(values.port) ?? 4848, { lan: values.lan });
      for (const [i, url] of urls.entries()) console.log(`talekit review: ${url}  (${dirs[i]})`);
      if (values.open) openInBrowser(urls[0]);
      if (values.lan)
        console.log('on the local network: anyone on it can open these and add notes');
      return;
    }
    case 'mcp': {
      const { startMcp } = await import('./mcp/server.js');
      await startMcp();
      return;
    }
    default:
      throw new Error(`unknown command '${cmd}'\n${USAGE}`);
  }
}

main(process.argv.slice(2)).catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
