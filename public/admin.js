import './age.js';
import { $, api, el, showAccount, time } from './common.js';
import { showStats } from './stats.js';

const MAX = 95 * 1024 * 1024;
const TYPES = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };
const form = $('#form');
const preview = $('#preview');
const message = $('#message');
const typeOf = (file) => TYPES[file.name.split('.').pop().toLowerCase()];
const splitTags = (s) => s.split(',').map((t) => t.trim()).filter(Boolean);
let previewReady = Promise.resolve();

function say(text, isError = false) {
  message.textContent = text;
  message.className = isError ? 'error' : 'muted';
}

// Waits for an event, but never blocks an upload if the browser can't decode the file.
const until = (target, event, ms = 8000) => new Promise((resolve) => {
  const done = () => { clearTimeout(timer); resolve(); };
  const timer = setTimeout(done, ms);
  target.addEventListener(event, done, { once: true });
  target.addEventListener('error', done, { once: true });
});

form.file.onchange = () => {
  const file = form.file.files[0];
  URL.revokeObjectURL(preview.src);
  preview.hidden = !file;
  if (!file) return preview.removeAttribute('src');
  say('');
  if (!form.title.value) form.title.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  previewReady = (async () => {
    const loaded = until(preview, 'loadeddata');
    preview.src = URL.createObjectURL(file);
    await loaded;
    if (!preview.videoWidth || !Number.isFinite(preview.duration)) return;
    const seeked = until(preview, 'seeked');
    preview.currentTime = preview.duration * 0.3;
    await seeked;
  })();
};

async function makePoster() {
  if (!preview.videoWidth) return null;
  const width = Math.min(720, preview.videoWidth);
  const canvas = el('canvas', { width, height: Math.round(width * preview.videoHeight / preview.videoWidth) });
  canvas.getContext('2d').drawImage(preview, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
}

// XMLHttpRequest because fetch can't report upload progress.
const put = (url, blob, type, onProgress) => new Promise((resolve, reject) => {
  const xhr = new XMLHttpRequest();
  xhr.open('PUT', url);
  xhr.setRequestHeader('Content-Type', type);
  if (onProgress) xhr.upload.onprogress = (e) => onProgress(e.loaded / e.total);
  xhr.onload = () => {
    if (xhr.status < 300) return resolve();
    let error;
    try { error = JSON.parse(xhr.responseText).error; } catch { /* not JSON */ }
    reject(new Error(error ?? `Upload failed (${xhr.status})`));
  };
  xhr.onerror = () => reject(new Error('The connection was lost during the upload'));
  xhr.send(blob);
});

form.onsubmit = async (e) => {
  e.preventDefault();
  const file = form.file.files[0];
  const type = typeOf(file);
  if (!type) return say('Use an MP4, WebM or MOV file.', true);
  if (file.size > MAX) return say(`That file is ${Math.ceil(file.size / 1048576)} MB. The limit is 95 MB.`, true);

  const button = form.querySelector('button.primary');
  const progress = $('#progress');
  button.disabled = true;
  let id;
  try {
    say('Preparing…');
    await previewReady;
    const poster = await makePoster();
    ({ id } = await api('/api/videos', { method: 'POST', body: {
      title: form.title.value, tags: splitTags(form.tags.value), provenance: form.provenance.value,
      width: preview.videoWidth, height: preview.videoHeight, duration: preview.duration,
    } }));
    if (poster) await put(`/api/videos/${id}/poster`, poster, 'image/jpeg');
    say('Uploading…');
    progress.value = 0;
    progress.hidden = false;
    await put(`/api/videos/${id}/video`, file, type, (p) => { progress.value = p; });
    const title = form.title.value;
    form.reset();
    form.file.onchange();
    say(`“${title}” is now in the gallery.`);
  } catch (error) {
    if (id) await api(`/api/videos/${id}`, { method: 'DELETE' }).catch(() => {});
    say(error.message, true);
  }
  progress.hidden = true;
  button.disabled = false;
  refresh();
};

function row(video) {
  const remove = el('button', { className: 'button danger', textContent: 'Remove' });
  remove.setAttribute('aria-label', `Remove ${video.title}`);
  remove.onclick = async () => {
    if (!confirm(`Remove “${video.title}”? This deletes the file and can't be undone.`)) return;
    remove.disabled = true;
    try {
      await api(`/api/videos/${video.id}`, { method: 'DELETE' });
    } catch (error) {
      alert(error.message);
    }
    refresh();
  };
  const facts = [video.duration && time(video.duration), video.size && `${(video.size / 1048576).toFixed(1)} MB`,
    !video.ready && 'upload not finished'].filter(Boolean).join(' · ');
  return el('li', {},
    video.poster ? el('img', { src: video.poster, alt: '', loading: 'lazy' }) : el('div', { className: 'no-poster' }),
    el('div', { className: 'about' },
      video.ready ? el('a', { href: `/?v=${video.id}`, textContent: video.title }) : el('span', { textContent: video.title }),
      el('small', { textContent: video.tags.join(', ') || 'No tags' }),
      el('small', { className: 'clip', textContent: video.provenance, title: video.provenance }),
      el('small', { textContent: facts })),
    remove);
}

async function refresh() {
  try {
    const [{ videos }, { tags }] = await Promise.all([api('/api/admin/videos'), api('/api/tags')]);
    $('#count').textContent = videos.length;
    $('#list').replaceChildren(...videos.map(row));
    $('#suggestions').replaceChildren(...tags.map(({ tag }) => {
      const button = el('button', { type: 'button', className: 'tag', textContent: tag });
      button.onclick = () => {
        const now = splitTags(form.tags.value);
        if (!now.includes(tag)) form.tags.value = [...now, tag].join(', ');
      };
      return button;
    }));
  } catch (error) {
    if (error.status === 401) location.href = '/login';
    else say(error.message, true);
  }
}

const user = await showAccount();
if (user?.role !== 'admin') location.replace(user ? '/' : '/login');
else {
  $('main').hidden = false;
  refresh();
  showStats();
}
