// Fills the gallery with the clips in seed/videos.json (freely licensed, from Wikimedia Commons).
//   node scripts/seed.mjs --prepare   download and convert into .seed/
//   node scripts/seed.mjs --local     load into the local dev database and bucket
//   node scripts/seed.mjs --remote    load into the live site
// Add clip ids to load only those: node scripts/seed.mjs --remote seed-lower-falls
// Needs ffmpeg. Clips already present are left alone, but without ids, any that an administrator removed come back.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, rename, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { searchText } from '../src/text.js';

const run = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
const dir = `${root}.seed`;
const mode = process.argv[2];
if (!['--prepare', '--local', '--remote'].includes(mode)) {
  console.error('Use --prepare, --local or --remote');
  process.exit(1);
}
const only = process.argv.slice(3);
const videos = JSON.parse(await readFile(`${root}seed/videos.json`, 'utf8'))
  .filter((v) => !only.length || only.includes(v.id));
await mkdir(dir, { recursive: true });

async function each(list, limit, fn) {
  const queue = [...list];
  await Promise.all(Array.from({ length: limit }, async () => {
    while (queue.length) await fn(queue.shift());
  }));
}

const plain = (html) => (html ?? '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

async function fetchRetry(url) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': 'video-gallery-seed/1.0' } });
    if (r.ok) return r;
    if (i === 4 || (r.status !== 429 && r.status < 500)) throw new Error(`${r.status} for ${url}`);
    const wait = Math.max(Number(r.headers.get('retry-after')) || 0, 60 * (i + 1));
    console.log(`${r.status}, waiting ${wait} s`);
    await new Promise((done) => setTimeout(done, wait * 1000));
  }
}

async function prepare() {
  const todo = videos.filter((v) => !existsSync(`${dir}/${v.id}.json`));
  if (!todo.length) return;
  const params = new URLSearchParams({
    action: 'query', format: 'json', prop: 'videoinfo', viprop: 'url|extmetadata',
    titles: todo.map((v) => `File:${v.file}`).join('|'),
  });
  const { query } = await (await fetchRetry(`https://commons.wikimedia.org/w/api.php?${params}`)).json();
  const pages = Object.values(query.pages);
  // One at a time: Wikimedia limits downloads.
  await each(todo, 1, async (v) => {
    const info = pages.find((p) => p.title === `File:${v.file}`)?.videoinfo?.[0];
    if (!info) throw new Error(`Not on Commons: ${v.file}`);
    const source = `${dir}/${v.id}.source`;
    const mp4 = `${dir}/${v.id}.mp4`;
    if (!existsSync(source)) {
      await writeFile(`${source}.part`, Buffer.from(await (await fetchRetry(info.url)).arrayBuffer()));
      await rename(`${source}.part`, source);
      await new Promise((done) => setTimeout(done, 30_000));
    }
    // H.264 plays everywhere, Safari included; at most 1280 px on the long side and 30 s.
    await run('ffmpeg', ['-v', 'error', '-y', '-i', source, '-t', '30', '-map', '0:v:0', '-map', '0:a:0?',
      '-vf', "scale='if(gt(iw,ih),min(1280,iw),-2)':'if(gt(iw,ih),-2,min(1280,ih))',scale=trunc(iw/2)*2:trunc(ih/2)*2",
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-threads', '4',
      '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', mp4]);
    const probe = JSON.parse((await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height:format=duration', '-of', 'json', mp4])).stdout);
    const duration = Number(probe.format.duration);
    await run('ffmpeg', ['-v', 'error', '-y', '-ss', String(duration * (v.posterAt ?? 0.3)), '-i', mp4, '-frames:v', '1',
      '-vf', "scale='min(720,iw)':-2", '-q:v', '4', `${dir}/${v.id}.jpg`]);
    const meta = info.extmetadata;
    await writeFile(`${dir}/${v.id}.json`, JSON.stringify({
      ...probe.streams[0], duration, size: (await stat(mp4)).size,
      provenance: `${plain(meta.Artist?.value) || 'Unknown author'} · ${plain(meta.LicenseShortName?.value)} · ` +
        `Wikimedia Commons, re-encoded: ${info.descriptionurl}`,
    }));
    console.log('prepared', v.id);
  });
}

const wrangler = (...args) =>
  run(`${root}node_modules/.bin/wrangler`, [...args, mode], { cwd: root, maxBuffer: 1e8 });
const q = (s) => `'${String(s).replaceAll("'", "''")}'`;

async function load() {
  const { stdout } = await wrangler('d1', 'execute', 'natural-gallery', '--json', '--command', 'SELECT id FROM videos');
  const present = new Set(JSON.parse(stdout)[0].results.map((r) => r.id));
  const missing = videos.filter((v) => !present.has(v.id));
  const todo = missing.filter((v) => existsSync(`${dir}/${v.id}.json`));
  if (todo.length < missing.length) console.log(`${missing.length - todo.length} not prepared yet: run --prepare`);
  if (!todo.length) return console.log('Nothing to add');
  // Local writes share one SQLite file, so they go one at a time.
  await each(todo, mode === '--remote' ? 4 : 1, async (v) => {
    for (const [name, ext, type] of [['video', 'mp4', 'video/mp4'], ['poster', 'jpg', 'image/jpeg']]) {
      await wrangler('r2', 'object', 'put', `natural-gallery/videos/${v.id}/${name}`,
        '--file', `${dir}/${v.id}.${ext}`, '--content-type', type);
    }
    console.log('uploaded', v.id);
  });
  const now = Date.now();
  const sql = [];
  for (const [i, v] of todo.entries()) {
    const m = JSON.parse(await readFile(`${dir}/${v.id}.json`, 'utf8'));
    sql.push(`INSERT INTO videos (id, title, provenance, search, type, size, width, height, duration, has_poster, ready, created_at)
      VALUES (${q(v.id)}, ${q(v.title)}, ${q(m.provenance)}, ${q(searchText(v.title, v.tags, m.provenance))},
      'video/mp4', ${m.size}, ${m.width}, ${m.height}, ${m.duration}, 1, 1, ${now - i});`);
    for (const t of v.tags) sql.push(`INSERT INTO video_tags (video_id, tag) VALUES (${q(v.id)}, ${q(t)});`);
  }
  await writeFile(`${dir}/seed.sql`, sql.join('\n'));
  await wrangler('d1', 'execute', 'natural-gallery', '--yes', '--file', `${dir}/seed.sql`);
  console.log(`Added ${todo.length} videos`);
}

await (mode === '--prepare' ? prepare() : load());
