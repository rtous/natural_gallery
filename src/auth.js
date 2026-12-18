const SESSION_DAYS = 30;
const ITERATIONS = 100_000; // the most Workers allows
const enc = new TextEncoder();

export const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const randomB64 = (n) => b64(crypto.getRandomValues(new Uint8Array(n)));
export const sha256 = (s) => crypto.subtle.digest('SHA-256', enc.encode(s));

async function derive(password, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: ITERATIONS }, key, 256);
}

export async function hashPassword(password) {
  const salt = randomB64(16);
  return { salt, hash: b64(await derive(password, salt)) };
}

// Does the same work for an unknown user, so timing doesn't tell which emails exist.
export async function checkPassword(password, user) {
  const actual = await derive(password, user?.pw_salt ?? 'AAAAAAAAAAAAAAAAAAAAAA==');
  return Boolean(user) && crypto.subtle.timingSafeEqual(actual, unb64(user.pw_hash));
}

// __Host- cookies need https, which local development doesn't have.
const cookieName = (url) => (url.protocol === 'https:' ? '__Host-session' : 'session');
const cookie = (url, value, maxAge) =>
  `${cookieName(url)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${url.protocol === 'https:' ? '; Secure' : ''}`;

function readToken(request, url) {
  const name = `${cookieName(url)}=`;
  return (request.headers.get('Cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(name))?.slice(name.length);
}

export async function startSession(env, url, userId) {
  const token = randomB64(32);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .bind(b64(await sha256(token)), userId, now + SESSION_DAYS * 864e5),
  ]);
  return cookie(url, token, SESSION_DAYS * 86400);
}

export async function endSession(env, request, url) {
  const token = readToken(request, url);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(b64(await sha256(token))).run();
  return cookie(url, '', 0);
}

export async function currentUser(env, request, url) {
  const token = readToken(request, url);
  if (!token) return null;
  return env.DB.prepare(
    `SELECT u.id, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`).bind(b64(await sha256(token)), Date.now()).first();
}
