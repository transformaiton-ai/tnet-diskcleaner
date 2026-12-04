'use strict';

const { inspect } = require('./blocklist');
const { folderRule, leftover, extOf, typeOf } = require('./knowledge');
const { normalize, inside } = require('./paths');

const DAY = 24 * 60 * 60 * 1000;

function ageDays(mtime, now) {
  if (!mtime) return null;
  const t = typeof mtime === 'number' ? mtime : Date.parse(mtime);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor(((now || Date.now()) - t) / DAY));
}

function fromRule(rule, guard) {
  const bucket = guard.blocked ? 'keep' : rule.bucket;
  return {
    bucket,
    label: rule.title,
    owner: rule.owner,
    blurb: guard.blocked ? guard.reason : rule.blurb,
    kind: rule.kind,
    ruleId: rule.id,
    blocked: guard.blocked,
    rootOnly: guard.rootOnly,
    canDelete: guard.canDelete && bucket !== 'keep',
    reason: guard.reason || '',
  };
}

function classifyFolder(entry, ctx = {}) {
  const guard = inspect(entry.path, ctx);
  const rule = folderRule(entry.path, ctx);
  if (guard.blocked) {
    const label = rule ? rule.title : 'Protected';
    return {
      bucket: 'keep',
      label,
      owner: rule ? rule.owner : 'Windows',
      blurb: guard.reason,
      kind: rule ? rule.kind : 'system',
      ruleId: rule ? rule.id : 'blocklist',
      blocked: true,
      rootOnly: false,
      canDelete: false,
      reason: guard.reason,
    };
  }
  if (rule) return fromRule(rule, guard);
  const left = leftover(entry.path, ctx.apps);
  if (left) {
    return {
      bucket: 'review',
      label: left.title,
      owner: left.owner,
      blurb: left.blurb,
      kind: 'other',
      ruleId: 'leftover',
      blocked: false,
      rootOnly: guard.rootOnly,
      canDelete: guard.canDelete,
      reason: guard.reason || '',
    };
  }
  return {
    bucket: 'keep',
    label: 'Folder',
    owner: '',
    blurb: guard.rootOnly
      ? guard.reason
      : 'Nothing in my notes says this is a cache. I would keep it unless you know you do not need it.',
    kind: 'other',
    ruleId: '',
    blocked: false,
    rootOnly: guard.rootOnly,
    canDelete: false,
    reason: guard.reason || '',
  };
}

function classifyFile(entry, ctx = {}) {
  const guard = inspect(entry.path, ctx);
  const rule = folderRule(entry.path, ctx);
  const ext = extOf(entry.path);
  const days = ageDays(entry.mtime, ctx.now);
  const base = {
    kind: typeOf(entry.path),
    blocked: guard.blocked,
    rootOnly: false,
    reason: guard.reason || '',
    ageDays: days,
  };
  if (guard.blocked) {
    return {
      ...base,
      bucket: 'keep',
      label: rule ? rule.title : 'Protected file',
      owner: rule ? rule.owner : 'Windows',
      blurb: guard.reason,
      ruleId: 'blocklist',
      canDelete: false,
    };
  }
  if (rule && rule.bucket === 'keep' && (rule.id === 'wsl-disk' || rule.id === 'claude-data' || rule.id === 'cursor-data')) {
    return { ...base, ...publicRule(rule, guard), canDelete: false };
  }
  if (['exe', 'msi', 'msix', 'appx'].includes(ext) && !/\/program files/.test(normalize(entry.path))) {
    const old = days != null && days > 90;
    return {
      ...base,
      bucket: 'review',
      label: old ? 'Old installer' : 'Installer',
      owner: 'An app installer',
      blurb: old
        ? 'This installer is old. If the app is already installed, you probably do not need the file.'
        : 'An installer you saved. Keep it if you still want to install that app.',
      ruleId: 'installer-file',
      canDelete: true,
      kind: 'installers',
    };
  }
  if (rule && rule.id === 'downloads') {
    const stale = days != null && days > 180;
    return {
      ...base,
      bucket: 'review',
      label: stale ? 'Old download' : 'Download',
      owner: 'You',
      blurb: stale
        ? 'This has been in Downloads for a long time. Keep it if it still matters.'
        : 'A file in Downloads. The folder itself stays.',
      ruleId: 'download-file',
      canDelete: true,
    };
  }
  if (rule && rule.id === 'vm-image') {
    return { ...base, ...publicRule(rule, guard), canDelete: guard.canDelete };
  }
  if (rule && rule.bucket === 'safe') {
    return { ...base, ...publicRule(rule, guard), canDelete: true };
  }
  return {
    ...base,
    bucket: 'keep',
    label: 'File',
    owner: '',
    blurb: 'I would keep this file.',
    ruleId: '',
    canDelete: false,
  };
}

function publicRule(rule, guard) {
  return {
    bucket: rule.bucket,
    label: rule.title,
    owner: rule.owner,
    blurb: rule.blurb,
    kind: rule.kind,
    ruleId: rule.id,
    blocked: false,
    rootOnly: guard.rootOnly,
    reason: '',
  };
}

function decorateFolder(entry, ctx) {
  const info = classifyFolder(entry, ctx);
  return {
    path: entry.path,
    name: entry.name,
    bytes: entry.bytes || 0,
    files: entry.files || 0,
    depth: entry.depth || 0,
    mtime: entry.mtime || null,
    ...info,
  };
}

/** Drop a safe folder that already sits inside another safe folder so we never count it twice. */
function safeBundle(folders) {
  const safes = (folders || []).filter((f) => f.bucket === 'safe' && f.canDelete && !f.blocked && !f.rootOnly && f.bytes > 0);
  safes.sort((a, b) => String(a.path).length - String(b.path).length);
  const kept = [];
  for (const folder of safes) {
    if (kept.some((k) => inside(k.path, folder.path))) continue;
    kept.push(folder);
  }
  kept.sort((a, b) => b.bytes - a.bytes);
  const bytes = kept.reduce((sum, f) => sum + f.bytes, 0);
  return { folders: kept, bytes, count: kept.length };
}

module.exports = { classifyFolder, classifyFile, decorateFolder, safeBundle, ageDays };
