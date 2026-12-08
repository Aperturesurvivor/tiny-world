import layoutFile from './layout.json';

// The world's buildings and ground edits. The repo's layout.json is the
// shared world; edits made in build mode are kept in this browser until the
// repo's layout gets a newer version.
const KEY = 'tw-layout';

export function loadLayout(repoOnly = false) {
  if (repoOnly) return layoutFile;
  try {
    const local = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (local && local.version >= layoutFile.version) return local;
  } catch {}
  return layoutFile;
}

export function saveLayout(blocks, ground) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ version: layoutFile.version, blocks, ground }));
  } catch {}
}

// Back to the repo's world (drops this browser's edits).
export function resetLayout() {
  localStorage.removeItem(KEY);
}
