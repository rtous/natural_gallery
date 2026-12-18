// Runs the Worker locally with an empty, temporary database and bucket.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const bin = `${cwd}node_modules/.bin/wrangler`;
const state = mkdtempSync(`${tmpdir()}/gallery-test-`);
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://localhost:${port}`;
const password = 'a long password';
let server, admin, visitor;

const call = (path, { method = 'GET', body, cookie, raw, type = 'application/json', origin = base, headers = {} } = {}) =>
  fetch(base + path, {
    method, body: raw ?? (body && JSON.stringify(body)),
    headers: { Origin: origin, 'Content-Type': type, ...(cookie && { Cookie: cookie }), ...headers },
  });
const session = (r) => r.headers.get('set-cookie').split(';')[0];

async function upload(fields, bytes = 'x'.repeat(1000)) {
  const made = await call('/api/videos', { method: 'POST', cookie: admin, body: fields });
  assert.equal(made.status, 201);
  const { id } = await made.json();
  const put = await call(`/api/videos/${id}/video`, { method: 'PUT', cookie: admin, raw: bytes, type: 'video/mp4' });
  assert.equal(put.status, 200);
  return id;
}

before(async () => {
  execFileSync(bin, ['d1', 'migrations', 'apply', 'natural-gallery', '--local', '--persist-to', state], { cwd, stdio: 'ignore' });
  server = spawn(bin, ['dev', '--port', String(port), '--inspector-port', '0', '--persist-to', state, '--show-interactive-dev-session=false'], { cwd, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/api/tags`).then((r) => r.ok, () => false)) return;
    await new Promise((done) => setTimeout(done, 300));
  }
  throw new Error('The dev server did not start');
});
after(async () => {
  const exited = new Promise((done) => server.once('exit', done));
  server.kill();
  await exited;
  rmSync(state, { recursive: true, force: true });
});

test('pages are served', async () => {
  for (const path of ['/', '/login', '/admin', '/gallery.js', '/terms', '/privacy', '/cookies', '/copyright']) {
    const r = await call(path);
    assert.equal(r.status, 200, path);
    assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  }
  assert.equal((await call('/missing')).status, 404);
});

test('accounts and roles', async () => {
  const signup = (body) => call('/api/signup', { method: 'POST', body });
  let r = await signup({ email: 'BOSS@example.com', password, role: 'admin' });
  assert.equal(r.status, 201);
  admin = session(r);
  assert.equal((await r.json()).user.role, 'user', 'nobody signs up as an administrator');
  assert.equal((await call('/api/admin/videos', { cookie: admin })).status, 403);
  execFileSync(bin, ['d1', 'execute', 'natural-gallery', '--local', '--persist-to', state,
    '--command', "UPDATE users SET role='admin' WHERE email='boss@example.com'"], { cwd, stdio: 'ignore' });
  r = await signup({ email: 'ann@example.com', password });
  visitor = session(r);
  assert.equal((await signup({ email: 'ann@example.com', password })).status, 409);
  assert.equal((await call('/api/signin', { method: 'POST', body: { email: 'boss@example.com', password: 'nope' } })).status, 401);
  r = await call('/api/signin', { method: 'POST', body: { email: 'boss@example.com', password } });
  const second = session(r);
  assert.equal((await call('/api/admin/videos', { cookie: second })).status, 200);
  await call('/api/signout', { method: 'POST', cookie: second });
  assert.equal((await call('/api/admin/videos', { cookie: second })).status, 401);
});

test('only administrators can change videos', async () => {
  const body = { title: 'x' };
  assert.equal((await call('/api/videos', { method: 'POST', body })).status, 401);
  assert.equal((await call('/api/videos', { method: 'POST', body, cookie: visitor })).status, 403);
  assert.equal((await call('/api/videos', { method: 'POST', body, cookie: admin, origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('/api/videos/x', { method: 'DELETE', cookie: visitor })).status, 403);
  assert.equal((await call('/api/videos/x/video', { method: 'PUT', raw: 'x', type: 'video/mp4' })).status, 401);
  assert.equal((await call('/api/admin/videos', { cookie: visitor })).status, 403);
});

test('upload, search, play and remove', async () => {
  const bytes = Array.from({ length: 1000 }, (_, i) => i % 10).join('');
  const waves = await upload({ title: 'Olas en Cádiz', tags: ['Ocean', '#waves', 'ocean'], provenance: ' ' }, bytes);
  await upload({ title: '100% fish', tags: ['ocean', 'fish'], provenance: 'Ann' });

  const find = async (query) => (await (await call(`/api/videos?${query}`)).json()).videos.map((v) => v.title).sort();
  assert.deepEqual(await find(''), ['100% fish', 'Olas en Cádiz']);
  assert.deepEqual(await find('q=CADIZ+olas'), ['Olas en Cádiz'], 'any case, order or accents');
  assert.deepEqual(await find('q=%25'), ['100% fish'], 'no wildcards');
  assert.deepEqual(await find('q=undisclosed'), ['Olas en Cádiz']);
  assert.deepEqual(await find('tag=ocean'), ['100% fish', 'Olas en Cádiz']);
  assert.deepEqual(await find('tag=ocean&tag=fish'), ['100% fish']);
  assert.deepEqual(await find('tag=waves&q=fish'), []);
  assert.deepEqual((await (await call('/api/tags')).json()).tags,
    [{ tag: 'fish', count: 1 }, { tag: 'ocean', count: 2 }, { tag: 'waves', count: 1 }]);
  const one = await (await call(`/api/videos/${waves}`)).json();
  assert.equal(one.provenance, 'UNDISCLOSED');
  assert.deepEqual(one.tags, ['ocean', 'waves']);

  const play = (range) => call(one.video, { headers: range ? { Range: range } : {} });
  let r = await play();
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'video/mp4');
  assert.equal(await r.text(), bytes);
  for (const [range, expected, text] of [
    ['bytes=0-1', 'bytes 0-1/1000', '01'], ['bytes=995-', 'bytes 995-999/1000', '56789'],
    ['bytes=-3', 'bytes 997-999/1000', '789'], ['bytes=998-5000', 'bytes 998-999/1000', '89']]) {
    r = await play(range);
    assert.equal(r.status, 206, range);
    assert.equal(r.headers.get('content-range'), expected);
    assert.equal(await r.text(), text);
  }
  assert.equal((await play('bytes=5000-')).status, 416);

  assert.equal((await call(`/api/videos/${waves}/video`, { method: 'PUT', cookie: admin, raw: 'x', type: 'video/mp4' })).status, 404, 'no overwriting');
  const draft = (await (await call('/api/videos', { method: 'POST', cookie: admin, body: { title: 'Draft' } })).json()).id;
  assert.equal((await call(`/api/videos/${draft}/video`, { method: 'PUT', cookie: admin, raw: '<b>', type: 'text/html' })).status, 415);
  assert.deepEqual(await find('q=draft'), [], 'unfinished uploads stay hidden');

  assert.equal((await call(`/api/videos/${waves}`, { method: 'DELETE', cookie: admin })).status, 200);
  assert.equal((await play()).status, 404);
  assert.deepEqual(await find('tag=waves'), []);
  assert.equal((await (await call('/api/tags')).json()).tags.length, 2);
});

test('stats', async () => {
  const id = await upload({ title: 'Counted', tags: ['counted'] });
  const event = (type, key, agent = 'Browser A', cookie) =>
    call('/api/event', { method: 'POST', body: { type, key }, cookie, headers: { 'User-Agent': agent } });
  await event('visit');
  await event('visit');
  await event('visit', undefined, 'Browser B', visitor);
  await event('visit', undefined, 'Googlebot/2.1');
  await event('visit', undefined, 'Browser C', admin);
  await event('tag', 'counted');
  await event('tag', 'counted');
  await event('tag', 'no such tag');
  await event('video', id);
  await event('video', 'no-such-video');
  await event('nonsense', 'x');
  const s = await (await call('/api/admin/stats?days=7', { cookie: admin })).json();
  assert.equal(s.visitors.length, 7);
  assert.equal(s.visitors.at(-1).n, 2, 'once each, without bots or administrators');
  assert.equal(s.visitors.at(-1).day, s.since);
  assert.deepEqual(s.tags, [{ tag: 'counted', n: 2 }]);
  assert.deepEqual(s.videos, [{ id, title: 'Counted', n: 1 }]);
  assert.equal(s.opened, 1);
  assert.equal((await call('/api/admin/stats')).status, 401);
  assert.equal((await call('/api/admin/stats', { cookie: visitor })).status, 403);
});

test('repeated sign-in attempts are refused', async () => {
  let status;
  for (let i = 0; i < 12 && status !== 429; i++) {
    status = (await call('/api/signin', { method: 'POST', body: { email: 'ann@example.com', password: 'guess' } })).status;
  }
  assert.equal(status, 429);
});
