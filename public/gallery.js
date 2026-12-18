import './age.js';
import { $, api, el, showAccount, time, track } from './common.js';

const state = { q: '', tags: new Set(), videos: [], total: 0 };
const player = $('#player');
const playerVideo = player.querySelector('video');
let allTags = [];
let request; // the search in progress, dropped when a newer one starts

const hover = matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)');

function readUrl() {
  const params = new URLSearchParams(location.search);
  state.q = params.get('q') ?? '';
  state.tags = new Set(params.getAll('tag'));
  $('#q').value = state.q;
  return params.get('v');
}

function pageUrl(videoId) {
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  for (const tag of state.tags) params.append('tag', tag);
  if (videoId) params.set('v', videoId);
  return `/${params.size ? `?${params}` : ''}`;
}

function tagButton(tag, count) {
  const button = el('button', { className: 'tag', textContent: tag }, count ? el('span', { textContent: count }) : null);
  button.setAttribute('aria-pressed', state.tags.has(tag));
  button.onclick = () => {
    if (state.tags.has(tag)) state.tags.delete(tag);
    else {
      state.tags.add(tag);
      track('tag', tag);
    }
    if (player.open) player.close();
    search();
  };
  return button;
}

function drawTags() {
  // Keep a chosen tag visible even if no video has it any more.
  const gone = [...state.tags].filter((t) => !allTags.some((a) => a.tag === t)).map((tag) => ({ tag }));
  const clear = el('button', { className: 'link', textContent: 'Clear tags', hidden: !state.tags.size });
  clear.onclick = () => { state.tags.clear(); search(); };
  $('#tags').replaceChildren(...[...gone, ...allTags].map((t) => tagButton(t.tag, t.count)), clear);
}

// Cards leave out links; the player shows the provenance in full.
const shortProvenance = (text) => text.replace(/:?\s*https?:\/\/\S+/g, '').trim() || text;

function card(video) {
  const frame = el('div', { className: 'frame' });
  if (video.poster) frame.append(el('img', { src: video.poster, alt: '', loading: 'lazy' }));
  if (video.duration) frame.append(el('span', { className: 'length', textContent: time(video.duration) }));
  const button = el('button', { className: 'card' }, frame,
    el('span', { className: 'title', textContent: video.title }),
    el('span', { className: 'card-tags', textContent: video.tags.join(' · ') }),
    el('span', { className: 'card-provenance', textContent: `FROM: ${shortProvenance(video.provenance)}` }));
  button.onclick = () => {
    history.pushState(null, '', pageUrl(video.id));
    open(video);
  };
  let timer;
  button.onpointerenter = () => {
    if (!hover.matches) return;
    timer = setTimeout(() => {
      const preview = el('video', { src: video.video, muted: true, loop: true, playsInline: true });
      preview.onplaying = () => preview.classList.add('on');
      frame.append(preview);
      preview.play().catch(() => {});
    }, 250);
  };
  button.onpointerleave = () => {
    clearTimeout(timer);
    const preview = frame.querySelector('video');
    if (preview) { preview.removeAttribute('src'); preview.load(); preview.remove(); }
  };
  return button;
}

async function load(append) {
  request?.abort();
  request = new AbortController();
  const params = new URLSearchParams(pageUrl().slice(2));
  if (append) params.set('offset', state.videos.length);
  try {
    const data = await api(`/api/videos?${params}`, { signal: request.signal });
    state.videos = append ? [...state.videos, ...data.videos] : data.videos;
    state.total = data.total;
    $('#grid')[append ? 'append' : 'replaceChildren'](...data.videos.map(card));
    $('#more').hidden = state.videos.length >= state.total;
    const filtered = state.q || state.tags.size;
    $('#status').textContent = state.total ? `${state.total} video${state.total === 1 ? '' : 's'}`
      : filtered ? 'No videos match. Try fewer words or tags.' : 'No videos yet.';
  } catch (e) {
    if (e.name !== 'AbortError') $('#status').textContent = `Could not load videos: ${e.message}`;
  }
}

function search() {
  const openId = player.open && new URLSearchParams(location.search).get('v');
  history.replaceState(null, '', pageUrl(openId));
  drawTags();
  return load(false);
}

// Links in the provenance are made clickable.
function withLinks(text) {
  return text.split(/(https?:\/\/\S+)/).map((part, i) =>
    i % 2 ? el('a', { href: part, target: '_blank', rel: 'noopener noreferrer', textContent: part }) : part);
}

function open(video) {
  track('video', video.id);
  playerVideo.poster = video.poster ?? '';
  playerVideo.src = video.video;
  $('#player-title').textContent = video.title;
  $('#player-tags').replaceChildren(...video.tags.map((t) => tagButton(t)));
  $('#player-provenance').replaceChildren(...withLinks(video.provenance));
  if (!player.open) player.showModal();
  playerVideo.play().catch(() => {});
}

async function openById(id) {
  try {
    open(state.videos.find((v) => v.id === id) ?? await api(`/api/videos/${encodeURIComponent(id)}`));
  } catch (e) {
    $('#status').textContent = e.message;
  }
}

player.onclose = () => {
  playerVideo.removeAttribute('src');
  playerVideo.load();
  if (new URLSearchParams(location.search).has('v')) history.replaceState(null, '', pageUrl());
};
$('#close').onclick = () => player.close();
player.onclick = (e) => { if (e.target === player) player.close(); };

let typing;
$('#q').oninput = (e) => {
  clearTimeout(typing);
  typing = setTimeout(() => { state.q = e.target.value.trim(); search(); }, 200);
};
$('#more').onclick = () => load(true);
onpopstate = () => {
  const id = readUrl();
  if (!id && player.open) player.close();
  drawTags();
  load(false);
  if (id) openById(id);
};

const first = readUrl();
track('visit');
showAccount();
api('/api/tags').then((d) => { allTags = d.tags; drawTags(); }).catch(() => {});
load(false);
if (first) openById(first);
