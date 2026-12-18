export const $ = (selector) => document.querySelector(selector);

// Text is always set as text, never as HTML.
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null));
  return node;
}

export async function api(path, { method = 'GET', body, signal } = {}) {
  const response = await fetch(path, {
    method, signal,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error ?? 'Something went wrong'), { status: response.status });
  return data;
}

// For the admin's stats. Failing to count must never disturb the visitor.
export const track = (type, key) => { api('/api/event', { method: 'POST', body: { type, key } }).catch(() => {}); };

export const time = (seconds) => {
  const s = Math.max(1, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export async function showAccount() {
  const { user } = await api('/api/me').catch(() => ({ user: null }));
  const nav = $('#account');
  if (!user) {
    nav.replaceChildren(el('a', { href: '/login', textContent: 'Sign in' }),
      el('a', { href: '/login#signup', className: 'signup', textContent: 'Sign up' }));
    return null;
  }
  const out = el('button', { className: 'link', textContent: 'Sign out', title: user.email });
  out.onclick = async () => {
    await api('/api/signout', { method: 'POST' });
    location.href = '/';
  };
  nav.replaceChildren(...(user.role === 'admin' ? [el('a', { href: '/admin', textContent: 'Admin' })] : []), out);
  return user;
}
