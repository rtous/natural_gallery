// Visitor statistics without cookies or stored IP addresses. A visitor is a hash of IP address and browser
// with a random salt that is deleted the next day, so nobody can be recognised from one day to another.
import { b64, randomB64, sha256 } from './auth.js';

const BOTS = /bot|crawl|spider|slurp|preview|lighthouse/i;

const dayOf = (time) => new Date(time).toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });

const add = (env, day, kind, key) => env.DB.prepare(
  'INSERT INTO stats (day, kind, key, n) VALUES (?, ?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1').bind(day, kind, key);

export async function recordEvent(env, request, { type, key }) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  const agent = request.headers.get('User-Agent') ?? '';
  if (!agent || BOTS.test(agent) || !(await env.EVENT_LIMITER.limit({ key: ip })).success) return;
  const day = dayOf(Date.now());

  if (type === 'visit') {
    const started = await env.DB.prepare('INSERT OR IGNORE INTO visitor_salts (day, salt) VALUES (?, ?)').bind(day, randomB64(16)).run();
    if (started.meta.changes) {
      await env.DB.batch(['visitor_salts', 'visitor_hashes'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE day < ?`).bind(day)));
    }
    const { salt } = await env.DB.prepare('SELECT salt FROM visitor_salts WHERE day = ?').bind(day).first();
    const hash = b64(await sha256(`${salt}|${ip}|${agent}`));
    const added = await env.DB.prepare('INSERT OR IGNORE INTO visitor_hashes (day, hash) VALUES (?, ?)').bind(day, hash).run();
    if (added.meta.changes) await add(env, day, 'visitors', '').run();
  } else if (type === 'tag' || type === 'video') {
    // Only things that exist, so that nobody can fill the table with made-up keys.
    const known = await env.DB.prepare(type === 'tag'
      ? 'SELECT 1 FROM video_tags WHERE tag = ? LIMIT 1'
      : 'SELECT 1 FROM videos WHERE id = ? AND ready = 1').bind(String(key)).first();
    if (known) await add(env, day, type, String(key)).run();
  }
}

export async function readStats(env, range) {
  const count = [7, 30, 90].includes(range) ? range : 30;
  const now = Date.now();
  // Counted back from noon UTC, so that clock changes can't skip or repeat a day.
  const noon = Date.parse(`${dayOf(now)}T12:00:00Z`);
  const days = Array.from({ length: count }, (_, i) => new Date(noon - (count - 1 - i) * 864e5).toISOString().slice(0, 10));
  const [visitors, tags, videos, opened, since] = await env.DB.batch([
    env.DB.prepare("SELECT day, n FROM stats WHERE kind = 'visitors' AND day >= ?").bind(days[0]),
    env.DB.prepare("SELECT key AS tag, sum(n) AS n FROM stats WHERE kind = 'tag' AND day >= ? GROUP BY key ORDER BY n DESC, key LIMIT 10").bind(days[0]),
    env.DB.prepare(`SELECT v.id, v.title, sum(s.n) AS n FROM stats s JOIN videos v ON v.id = s.key
      WHERE s.kind = 'video' AND s.day >= ? GROUP BY v.id ORDER BY n DESC, v.title LIMIT 10`).bind(days[0]),
    env.DB.prepare("SELECT coalesce(sum(n), 0) AS n FROM stats WHERE kind = 'video' AND day >= ?").bind(days[0]),
    env.DB.prepare('SELECT min(day) AS day FROM stats'),
  ]);
  const byDay = new Map(visitors.results.map((r) => [r.day, r.n]));
  return {
    visitors: days.map((day) => ({ day, n: byDay.get(day) ?? 0 })),
    tags: tags.results,
    videos: videos.results,
    opened: opened.results[0].n,
    since: since.results[0].day,
  };
}
