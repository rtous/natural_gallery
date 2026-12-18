import { $, api, el } from './common.js';

const ranges = [7, 30, 90];
let range = 30;

const date = (day, options = { day: 'numeric', month: 'short' }) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', ...options });
const number = (n) => n.toLocaleString('en-GB');
const tile = (label, n) => el('div', { className: 'tile' }, el('span', { textContent: label }), el('strong', { textContent: number(n) }));

function chart(days) {
  const max = Math.max(1, ...days.map((d) => d.n));
  const tip = el('div', { className: 'tip', hidden: true });
  const plot = el('div', { className: 'plot' });
  const bars = days.map(({ n }) => {
    const bar = el('div', { className: 'bar' });
    bar.style.height = `${(n / max) * 100}%`;
    return el('div', { className: 'slot' }, bar);
  });
  plot.append(...bars, tip);
  // The whole column reacts, not only the bar.
  plot.onpointermove = (e) => {
    const box = plot.getBoundingClientRect();
    const i = Math.min(days.length - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * days.length)));
    bars.forEach((b, j) => b.classList.toggle('on', i === j));
    tip.textContent = `${date(days[i].day, { weekday: 'short', day: 'numeric', month: 'short' })}: ${number(days[i].n)} visitor${days[i].n === 1 ? '' : 's'}`;
    tip.hidden = false;
    const middle = ((i + 0.5) / days.length) * box.width;
    tip.style.left = `${Math.min(box.width - tip.offsetWidth / 2, Math.max(tip.offsetWidth / 2, middle))}px`;
  };
  plot.onpointerleave = () => { tip.hidden = true; bars.forEach((b) => b.classList.remove('on')); };
  plot.setAttribute('aria-hidden', 'true'); // the table has the same numbers

  const rows = days.filter((d) => d.n).reverse().map((d) => el('tr', {},
    el('td', { textContent: date(d.day, { day: 'numeric', month: 'short', year: 'numeric' }) }), el('td', { textContent: number(d.n) })));
  return el('div', { className: 'chart' },
    el('h2', { textContent: 'Visitors per day' }),
    el('div', { className: 'axis top-axis', textContent: number(max) }), plot,
    el('div', { className: 'axis' }, el('span', { textContent: date(days[0].day) }), el('span', { textContent: 'Today' })),
    rows.length ? el('details', {}, el('summary', { textContent: 'Show as table' }),
      el('table', {}, el('thead', {}, el('tr', {}, el('th', { textContent: 'Day' }), el('th', { textContent: 'Visitors' }))),
        el('tbody', {}, ...rows))) : null);
}

function ranking(title, rows, empty) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return el('div', {}, el('h2', { textContent: title }), rows.length
    ? el('ol', { className: 'ranking' }, ...rows.map(({ label, n, href }) => {
      const bar = el('div', { className: 'hbar' });
      bar.style.width = `${(n / max) * 100}%`;
      return el('li', {}, href ? el('a', { href, textContent: label }) : el('span', { textContent: label }),
        el('span', { className: 'n', textContent: number(n) }), bar);
    }))
    : el('p', { className: 'muted', textContent: empty }));
}

export async function showStats() {
  const picker = el('div', { className: 'tags', role: 'group' }, ...ranges.map((r) => {
    const button = el('button', { className: 'tag', textContent: `${r} days` });
    button.setAttribute('aria-pressed', r === range);
    button.onclick = () => { range = r; showStats(); };
    return button;
  }));
  picker.setAttribute('aria-label', 'Period');
  const asked = range;
  let body;
  try {
    const s = await api(`/api/admin/stats?days=${range}`);
    if (asked !== range) return; // another period was chosen meanwhile
    body = [
      el('div', { className: 'tiles' },
        tile('Visitors today', s.visitors.at(-1).n),
        tile(`Visitors, ${range} days`, s.visitors.reduce((sum, d) => sum + d.n, 0)),
        tile(`Videos opened, ${range} days`, s.opened)),
      chart(s.visitors),
      el('div', { className: 'rankings' },
        ranking('Top tags', s.tags.map((t) => ({ label: t.tag, n: t.n, href: `/?tag=${encodeURIComponent(t.tag)}` })), 'No tags chosen yet.'),
        ranking('Top videos opened', s.videos.map((v) => ({ label: v.title, n: v.n, href: `/?v=${v.id}` })), 'No videos opened yet.')),
      el('p', { className: 'muted note', textContent: `${s.since ? `Counting since ${date(s.since, { day: 'numeric', month: 'long', year: 'numeric' })}. ` : ''}Someone who returns on another day counts again. Administrators are not counted.` }),
    ];
  } catch (error) {
    body = [el('p', { className: 'error', textContent: `Could not load the stats: ${error.message}` })];
  }
  $('#stats').replaceChildren(el('div', { className: 'stats-head' }, el('h1', { textContent: 'Stats' }), picker), ...body);
}
