'use strict';

const { normalize, relativeTo } = require('./paths');

/**
 * First match wins. Paths are normalized (lowercase, forward slashes) before tests.
 * Safe means a regenerating cache or temp. Review means look first. Keep means leave it.
 */
const RULES = [
  {
    id: 'wsl-disk',
    bucket: 'keep',
    kind: 'vms',
    title: 'WSL Linux disk',
    owner: 'Windows Subsystem for Linux',
    blurb: 'This is a whole Linux disk for WSL. Deleting it deletes that Linux. Keep it.',
    test: (p) => /ext4\.vhdx$/.test(p) && /wsl|canonical|debian|ubuntu/.test(p) && !/docker/.test(p),
  },
  {
    id: 'docker-disk',
    bucket: 'review',
    kind: 'vms',
    title: 'Docker disk',
    owner: 'Docker',
    blurb: 'This is Docker’s virtual disk. Removing it deletes images and containers. If you still use Docker, clean it from Docker itself.',
    test: (p) => /docker/.test(p) && (/vhdx$/.test(p) || /docker\/wsl/.test(p)),
  },
  {
    id: 'temp',
    bucket: 'safe',
    kind: 'other',
    title: 'Temporary files',
    owner: 'Windows and your apps',
    blurb: 'Scratch files that apps forgot to throw away. They grow back, and it is safe to clear them.',
    // `tmp` is judged on the path inside the scanned drive. An absolute /tmp prefix
    // would mark every sample scan that happens to live in the OS temp folder.
    test: (p, rel) => /(?:^|\/)appdata\/local\/temp(?:\/|$)/.test(p)
      || /(?:^|\/)windows\/temp(?:\/|$)/.test(p)
      || /temporary internet files(?:\/|$)/.test(p)
      || (rel != null && /(?:^|\/)tmp(?:\/|$)/.test(rel))
      || /^(?:\/var\/tmp|\/private\/tmp)(?:\/|$)/.test(p),
  },
  {
    id: 'npm-cache',
    bucket: 'safe',
    kind: 'dev-cache',
    title: 'npm cache',
    owner: 'npm',
    blurb: 'Packages npm already downloaded. npm will download them again when a project needs them.',
    test: (p) => /(?:^|\/)npm-cache(?:\/|$)/.test(p) || /(?:^|\/)\.npm(?:\/|$)/.test(p),
  },
  {
    id: 'pip-cache',
    bucket: 'safe',
    kind: 'dev-cache',
    title: 'pip cache',
    owner: 'Python pip',
    blurb: 'Python packages pip already downloaded. pip will fetch them again next time.',
    test: (p) => /(?:^|\/)pip\/cache(?:\/|$)/.test(p) || /(?:^|\/)\.cache\/pip(?:\/|$)/.test(p),
  },
  {
    id: 'yarn-cache',
    bucket: 'safe',
    kind: 'dev-cache',
    title: 'Yarn cache',
    owner: 'Yarn',
    blurb: 'Packages Yarn already downloaded. Yarn will fetch them again when needed.',
    test: (p) => /(?:^|\/)appdata\/local\/yarn\/cache(?:\/|$)/.test(p) || /(?:^|\/)\.cache\/yarn(?:\/|$)/.test(p),
  },
  {
    id: 'gradle-cache',
    bucket: 'safe',
    kind: 'dev-cache',
    title: 'Gradle cache',
    owner: 'Gradle',
    blurb: 'Build files Gradle can download again.',
    test: (p) => /(?:^|\/)\.gradle\/caches(?:\/|$)/.test(p),
  },
  {
    id: 'nuget-cache',
    bucket: 'safe',
    kind: 'dev-cache',
    title: 'NuGet cache',
    owner: 'NuGet',
    blurb: 'Packages NuGet can download again.',
    test: (p) => /(?:^|\/)nuget\/(?:v3-cache|http-cache|cache)(?:\/|$)/.test(p),
  },
  {
    id: 'thumb-cache',
    bucket: 'safe',
    kind: 'system',
    title: 'Thumbnail cache',
    owner: 'Windows Explorer',
    blurb: 'Tiny previews of your pictures. Windows rebuilds them when you open a folder.',
    test: (p) => /thumbcache/.test(p) || /(?:^|\/)microsoft\/windows\/explorer\/thumbcache/.test(p),
  },
  {
    id: 'browser-cache',
    bucket: 'safe',
    kind: 'browser-cache',
    title: 'Browser cache',
    owner: 'Your browser',
    blurb: 'Copies of web pages and pictures. The browser downloads them again when you visit. Your bookmarks and passwords are not in here.',
    test: (p) => /\/(google\/chrome|microsoft\/edge|mozilla\/firefox|bravesoftware|brave-browser|opera|chromium)\/.*\/(cache|code cache|gpucache|cache2|shadercache|grshadercache)(?:\/|$)/.test(p)
      || /\/(discord|slack)\/cache(?:\/|$)/.test(p)
      || /\/teams\/(?:current\/)?cache(?:\/|$)/.test(p),
  },
  {
    id: 'claude-cache',
    bucket: 'safe',
    kind: 'ai-cache',
    title: 'Claude cache',
    owner: 'Claude',
    blurb: 'Temporary files Claude and Claude Code can rebuild. Chats and settings are not in this folder.',
    test: (p) => /\/\.claude\/(cache|debug|telemetry|shell-snapshots|statsig|backups)(?:\/|$)/.test(p)
      || /\/claude\/(cache|code cache|gpucache|logs)(?:\/|$)/.test(p),
  },
  {
    id: 'claude-data',
    bucket: 'keep',
    kind: 'ai-cache',
    title: 'Claude Code data',
    owner: 'Claude Code',
    blurb: 'Chats, settings and memory for Claude Code. Keep this.',
    test: (p) => /\/\.claude(?:\/|$)/.test(p),
  },
  {
    id: 'cursor-cache',
    bucket: 'safe',
    kind: 'ai-cache',
    title: 'Cursor cache',
    owner: 'Cursor',
    blurb: 'Temporary files Cursor rebuilds. Your settings and extensions are not in this folder.',
    test: (p) => /\/cursor\/(cache|cacheddata|cachedprofilesdata|code cache|gpucache|logs|dawn(?:graph)?cache)(?:\/|$)/.test(p)
      || /\/\.cursor\/(cache|logs)(?:\/|$)/.test(p),
  },
  {
    id: 'cursor-data',
    bucket: 'keep',
    kind: 'ai-cache',
    title: 'Cursor data',
    owner: 'Cursor',
    blurb: 'Cursor settings and extensions. Keep this.',
    test: (p) => /\/(\.cursor|cursor)(?:\/|$)/.test(p),
  },
  {
    id: 'node-modules',
    bucket: 'review',
    kind: 'dev-cache',
    title: 'node_modules',
    owner: 'Node.js',
    blurb: 'Installed project packages. They come back with npm install, but the project needs them until you do that.',
    test: (p) => /(?:^|\/)node_modules(?:\/|$)/.test(p),
  },
  {
    id: 'store-packages',
    bucket: 'keep',
    kind: 'system',
    title: 'Microsoft Store apps',
    owner: 'Microsoft Store',
    blurb: 'Apps from the Microsoft Store live here, including some Linux distros. Keep this.',
    test: (p) => /\/appdata\/local\/packages(?:\/|$)/.test(p),
  },
  {
    id: 'downloads',
    bucket: 'review',
    kind: 'other',
    title: 'Downloads',
    owner: 'You',
    blurb: 'Files you downloaded. The Downloads folder itself stays. Old installers and big files inside it are worth a look.',
    test: (p) => /\/downloads(?:\/|$)/.test(p),
  },
  {
    id: 'vm-image',
    bucket: 'review',
    kind: 'vms',
    title: 'Virtual disk',
    owner: 'A virtual machine',
    blurb: 'A virtual disk or installer image. Deleting it can delete a whole machine. Look before you decide.',
    test: (p) => /\.(vhdx|vhd|vmdk|vdi|qcow2?|iso)$/.test(p),
  },
];

const TYPE_LABELS = {
  video: 'Video',
  images: 'Images',
  installers: 'Installers',
  archives: 'Archives',
  vms: 'VMs and disk images',
  'dev-cache': 'Dev caches',
  'ai-cache': 'AI tool caches',
  'browser-cache': 'Browser caches',
  system: 'System',
  other: 'Everything else',
};

function folderRule(p, ctx = {}) {
  const n = normalize(p);
  if (!n) return null;
  const rel = ctx.scanRoot ? relativeTo(ctx.scanRoot, n) : null;
  for (const rule of RULES) {
    if (rule.test(n, rel)) return rule;
  }
  return null;
}

function extOf(p) {
  const n = normalize(p);
  const base = n.slice(n.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return '';
  return base.slice(dot + 1);
}

function typeOf(p) {
  const n = normalize(p);
  const rule = folderRule(n);
  if (rule && ['dev-cache', 'ai-cache', 'browser-cache'].includes(rule.kind) && rule.bucket === 'safe') {
    return rule.kind;
  }
  if (rule && rule.id === 'node-modules') return 'dev-cache';
  if (rule && (rule.id === 'docker-disk' || rule.id === 'wsl-disk' || rule.id === 'vm-image')) return 'vms';
  const ext = extOf(n);
  if (['vhd', 'vhdx', 'vmdk', 'vdi', 'qcow', 'qcow2', 'iso'].includes(ext)) return 'vms';
  if (/^[a-z]:\/windows(\/|$)/.test(n) || /\/program files/.test(n) || /\/program files \(x86\)/.test(n)) return 'system';
  if (['exe', 'msi', 'msix', 'appx'].includes(ext)) return 'installers';
  if (['mp4', 'mkv', 'avi', 'mov', 'wmv', 'webm', 'm4v', 'mpg', 'mpeg'].includes(ext)) return 'video';
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'bmp', 'tif', 'tiff', 'raw', 'psd'].includes(ext)) return 'images';
  if (['zip', '7z', 'rar', 'tar', 'gz', 'bz2', 'xz', 'cab'].includes(ext)) return 'archives';
  if (/^[a-z]:\/windows(\/|$)/.test(n)) return 'system';
  return 'other';
}

const LEFTOVER_IGNORE = new Set([
  'microsoft', 'windows', 'google', 'mozilla', 'packages', 'temp', 'cache', 'code',
  'programs', 'common', 'shared', 'adobe', 'nvidia', 'intel', 'amd', 'realtek',
  'windowsapps', 'fonts', 'electron', 'chromium', 'edge', 'chrome', 'npm', 'npm-cache',
  'pip', 'yarn', 'pnpm', 'nuget', 'discord', 'slack', 'spotify', 'steam', 'package cache',
  'application data', 'temporary internet files', 'start menu', 'templates', 'programdata',
]);

function folderToken(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function appMatchesFolder(folderName, app) {
  const folder = folderToken(folderName);
  if (folder.length < 4) return false;
  const fields = [app.name, app.publisher, app.location].filter(Boolean).map((s) => String(s).toLowerCase());
  return fields.some((field) => {
    const compact = folderToken(field);
    if (compact.length >= 4 && (compact.includes(folder) || folder.includes(compact))) return true;
    return field.includes(String(folderName).toLowerCase());
  });
}

/**
 * A vendor folder directly inside AppData or ProgramData that matches no installed app.
 * Returns null when we have no app list, so a failed registry read never flags leftovers.
 */
function leftover(p, apps) {
  if (!Array.isArray(apps) || apps.length === 0) return null;
  const n = normalize(p);
  const m = n.match(/\/appdata\/(?:local|roaming)\/([^/]+)$/) || n.match(/\/programdata\/([^/]+)$/);
  if (!m) return null;
  const name = m[1];
  if (name.length < 4 || LEFTOVER_IGNORE.has(name)) return null;
  if (apps.some((app) => appMatchesFolder(name, app))) return null;
  const located = apps.some((app) => app.location && normalize(app.location) && (n === normalize(app.location) || n.startsWith(normalize(app.location) + '/')));
  if (located) return null;
  return {
    id: 'leftover',
    bucket: 'review',
    kind: 'other',
    title: 'Possible leftover',
    owner: name,
    blurb: `I found “${name}” and it does not match any app in the Windows uninstall list. It may be left over from something you removed.`,
  };
}

module.exports = {
  RULES, TYPE_LABELS, folderRule, typeOf, extOf, leftover, appMatchesFolder, LEFTOVER_IGNORE,
};
