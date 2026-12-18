import { checkPassword, currentUser, endSession, hashPassword, startSession } from './auth.js';
import { readStats, recordEvent } from './stats.js';
import { cleanTags, DEFAULT_PROVENANCE, normalize, searchText } from './text.js';

const PAGE = 24;
const MB = 1024 * 1024;
const MAX_VIDEO = 95 * MB; // Cloudflare refuses request bodies over 100 MB
const MAX_POSTER = 2 * MB;
const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];

const LOCAL = ['localhost', '127.0.0.1'];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

async function readJson(request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') throw new HttpError(400, 'Invalid request');
  return body;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol === 'http:' && !LOCAL.includes(url.hostname)) {
      url.protocol = 'https:';
      return Response.redirect(url, 308);
    }
    if (!/^\/(api|media)\//.test(url.pathname)) return env.ASSETS.fetch(request);
    try {
      // Another site must not be able to act with a visitor's cookie.
      if (!['GET', 'HEAD'].includes(request.method) && request.headers.get('Origin') !== url.origin) {
        throw new HttpError(403, 'Cross-site request refused');
      }
      return await route(request, env, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Something went wrong' }, 500);
    }
  },
};

async function route(request, env, url) {
  const { method } = request;
  const path = url.pathname;
  let m;

  if ((method === 'GET' || method === 'HEAD') && (m = path.match(/^\/media\/([\w-]+)\/(video|poster)$/))) {
    return media(request, env, `videos/${m[1]}/${m[2]}`);
  }
  if (method === 'GET' && path === '/api/videos') return listVideos(env, url);
  if (method === 'GET' && path === '/api/tags') return listTags(env);
  if (method === 'GET' && (m = path.match(/^\/api\/videos\/([\w-]+)$/))) {
    const row = await env.DB.prepare(`${SELECT} WHERE v.id = ? AND v.ready = 1`).bind(m[1]).first();
    if (!row) throw new HttpError(404, 'Video not found');
    return json(present(row));
  }

  if (method === 'GET' && path === '/api/me') {
    const user = await currentUser(env, request, url);
    return json({ user: user && { email: user.email, role: user.role } });
  }
  if (method === 'POST' && path === '/api/signup') return signUp(request, env, url);
  if (method === 'POST' && path === '/api/signin') return signIn(request, env, url);
  if (method === 'POST' && path === '/api/signout') {
    return json({ ok: true }, 200, { 'Set-Cookie': await endSession(env, request, url) });
  }

  if (method === 'POST' && path === '/api/videos') {
    await requireAdmin(request, env, url);
    return createVideo(request, env);
  }
  if (method === 'PUT' && (m = path.match(/^\/api\/videos\/([\w-]+)\/(video|poster)$/))) {
    await requireAdmin(request, env, url);
    return storeFile(request, env, m[1], m[2]);
  }
  if (method === 'DELETE' && (m = path.match(/^\/api\/videos\/([\w-]+)$/))) {
    await requireAdmin(request, env, url);
    return deleteVideo(env, m[1]);
  }
  if (method === 'POST' && path === '/api/event') {
    const event = await readJson(request);
    const user = await currentUser(env, request, url);
    if (user?.role !== 'admin') await recordEvent(env, request, event);
    return json({ ok: true });
  }
  if (method === 'GET' && path === '/api/admin/stats') {
    await requireAdmin(request, env, url);
    return json(await readStats(env, Number(url.searchParams.get('days'))));
  }
  if (method === 'GET' && path === '/api/admin/videos') {
    await requireAdmin(request, env, url);
    const { results } = await env.DB.prepare(`${SELECT} ORDER BY v.created_at DESC`).all();
    return json({ videos: results.map(present) });
  }
  throw new HttpError(404, 'Not found');
}

// ---- Accounts

async function requireAdmin(request, env, url) {
  const user = await currentUser(env, request, url);
  if (!user) throw new HttpError(401, 'Sign in first');
  if (user.role !== 'admin') throw new HttpError(403, 'Administrators only');
}

async function limitAttempts(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  const { success } = await env.AUTH_LIMITER.limit({ key: ip });
  if (!success) throw new HttpError(429, 'Too many attempts. Wait a minute and try again.');
}

async function credentials(request) {
  const body = await readJson(request);
  const email = String(body.email ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new HttpError(400, 'Enter a valid email');
  if (password.length > 200) throw new HttpError(400, 'Password is too long');
  return { email, password };
}

async function signUp(request, env, url) {
  await limitAttempts(request, env);
  const { email, password } = await credentials(request);
  if (password.length < 10) throw new HttpError(400, 'Use at least 10 characters for the password');

  const { salt, hash } = await hashPassword(password);
  const id = crypto.randomUUID();
  const added = await env.DB.prepare(
    `INSERT INTO users (id, email, pw_hash, pw_salt, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (email) DO NOTHING`).bind(id, email, hash, salt, Date.now()).run();
  if (!added.meta.changes) throw new HttpError(409, 'That email already has an account');
  return json({ user: { email, role: 'user' } }, 201, { 'Set-Cookie': await startSession(env, url, id) });
}

async function signIn(request, env, url) {
  await limitAttempts(request, env);
  const { email, password } = await credentials(request);
  const user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  if (!(await checkPassword(password, user))) throw new HttpError(401, 'Wrong email or password');
  return json({ user: { email, role: user.role } }, 200, { 'Set-Cookie': await startSession(env, url, user.id) });
}

// ---- Videos

const SELECT = `SELECT v.*, (SELECT json_group_array(tag) FROM (SELECT tag FROM video_tags WHERE video_id = v.id ORDER BY tag)) AS tags
  FROM videos v`;

const present = (v) => ({
  id: v.id,
  title: v.title,
  tags: JSON.parse(v.tags),
  provenance: v.provenance,
  width: v.width,
  height: v.height,
  duration: v.duration,
  size: v.size,
  ready: Boolean(v.ready),
  createdAt: v.created_at,
  video: `/media/${v.id}/video`,
  poster: v.has_poster ? `/media/${v.id}/poster` : null,
});

// Every word and every chosen tag must match.
async function listVideos(env, url) {
  const where = ['v.ready = 1'];
  const binds = [];
  for (const word of normalize(url.searchParams.get('q')).split(' ').filter(Boolean).slice(0, 10)) {
    where.push('instr(v.search, ?) > 0');
    binds.push(word);
  }
  for (const tag of cleanTags(url.searchParams.getAll('tag'))) {
    where.push('EXISTS (SELECT 1 FROM video_tags t WHERE t.video_id = v.id AND t.tag = ?)');
    binds.push(tag);
  }
  const offset = Math.max(0, Math.trunc(Number(url.searchParams.get('offset'))) || 0);
  const filter = where.join(' AND ');
  const [page, count] = await env.DB.batch([
    env.DB.prepare(`${SELECT} WHERE ${filter} ORDER BY v.created_at DESC, v.id LIMIT ? OFFSET ?`).bind(...binds, PAGE, offset),
    env.DB.prepare(`SELECT count(*) AS n FROM videos v WHERE ${filter}`).bind(...binds),
  ]);
  return json({ videos: page.results.map(present), total: count.results[0].n });
}

async function listTags(env) {
  const { results } = await env.DB.prepare(
    `SELECT t.tag, count(*) AS count FROM video_tags t JOIN videos v ON v.id = t.video_id
     WHERE v.ready = 1 GROUP BY t.tag ORDER BY t.tag`).all();
  return json({ tags: results });
}

async function createVideo(request, env) {
  const body = await readJson(request);
  const title = String(body.title ?? '').replace(/\s+/g, ' ').trim();
  if (!title || title.length > 200) throw new HttpError(400, 'Enter a title of up to 200 characters');
  const provenance = String(body.provenance ?? '').trim().slice(0, 1000) || DEFAULT_PROVENANCE;
  const tags = cleanTags(body.tags);
  const number = (n) => (Number.isFinite(n) && n > 0 ? n : null);
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO videos (id, title, provenance, search, width, height, duration, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, title, provenance, searchText(title, tags, provenance),
        number(body.width), number(body.height), number(body.duration), Date.now()),
    ...tags.map((t) => env.DB.prepare('INSERT INTO video_tags (video_id, tag) VALUES (?, ?)').bind(id, t)),
  ]);
  return json({ id }, 201);
}

async function storeFile(request, env, id, kind) {
  const type = (request.headers.get('Content-Type') ?? '').split(';')[0].trim();
  const size = Number(request.headers.get('Content-Length'));
  const isVideo = kind === 'video';
  if (!(isVideo ? VIDEO_TYPES : ['image/jpeg']).includes(type)) throw new HttpError(415, 'Use an MP4, WebM or MOV video');
  if (!request.body || !size) throw new HttpError(411, 'The file is empty');
  if (size > (isVideo ? MAX_VIDEO : MAX_POSTER)) throw new HttpError(413, 'The file is too large');
  if (!(await env.DB.prepare('SELECT 1 FROM videos WHERE id = ? AND ready = 0').bind(id).first())) {
    throw new HttpError(404, 'No upload in progress for this video');
  }
  await env.BUCKET.put(`videos/${id}/${kind}`, request.body, { httpMetadata: { contentType: type } });
  await (isVideo
    ? env.DB.prepare('UPDATE videos SET type = ?, size = ?, ready = 1 WHERE id = ?').bind(type, size, id)
    : env.DB.prepare('UPDATE videos SET has_poster = 1 WHERE id = ?').bind(id)).run();
  return json({ ok: true });
}

// Files first: if that fails, the video is still listed and can be removed again.
async function deleteVideo(env, id) {
  await env.BUCKET.delete([`videos/${id}/video`, `videos/${id}/poster`]);
  const gone = await env.DB.prepare('DELETE FROM videos WHERE id = ?').bind(id).run();
  if (!gone.meta.changes) throw new HttpError(404, 'Video not found');
  return json({ ok: true });
}

async function media(request, env, key) {
  const range = request.headers.get('Range');
  let object;
  if (request.method === 'HEAD') {
    object = await env.BUCKET.head(key);
  } else {
    try {
      object = await env.BUCKET.get(key, { onlyIf: request.headers, range: range ? request.headers : undefined });
    } catch (e) {
      if (!range) throw e;
      return new Response(null, { status: 416 }); // R2 may throw when the range is outside the file
    }
  }
  if (!object) throw new HttpError(404, 'Not found');

  const headers = new Headers({
    'Content-Type': object.httpMetadata?.contentType ?? 'application/octet-stream',
    'Cache-Control': 'public, max-age=86400',
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    ETag: object.httpEtag,
  });
  if (request.method === 'HEAD') {
    headers.set('Content-Length', object.size);
    return new Response(null, { headers });
  }
  if (!object.body) return new Response(null, { status: 304, headers });
  if (!range) return new Response(object.body, { headers });

  // ...or ignore the range and return the whole file.
  if (Number(range.match(/^bytes=(\d+)-/)?.[1] ?? 0) >= object.size) {
    await object.body.cancel();
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${object.size}` } });
  }
  const { suffix, offset = 0 } = object.range;
  const start = suffix === undefined ? offset : Math.max(0, object.size - suffix);
  const length = suffix === undefined ? object.range.length ?? object.size - start : object.size - start;
  headers.set('Content-Range', `bytes ${start}-${start + length - 1}/${object.size}`);
  headers.set('Content-Length', length);
  return new Response(object.body, { status: 206, headers });
}
