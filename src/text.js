// Text rules shared by the Worker and the seed script.
export const DEFAULT_PROVENANCE = 'UNDISCLOSED';

export const normalize = (s) =>
  String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

export function cleanTags(tags) {
  const list = (Array.isArray(tags) ? tags : []).map((t) =>
    String(t).toLowerCase().replace(/^#+/, '').replace(/[,\s]+/g, ' ').trim().slice(0, 40));
  return [...new Set(list.filter(Boolean))].slice(0, 20);
}

// The column free search looks in.
export const searchText = (title, tags, provenance) =>
  normalize([title, ...tags, provenance].join(' '));
