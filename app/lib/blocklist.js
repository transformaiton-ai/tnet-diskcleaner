'use strict';

const { normalize, relativeTo, baseName } = require('./paths');

const TOP_BLOCKED = new Set([
  'windows',
  'program files',
  'program files (x86)',
  'system volume information',
  '$recycle.bin',
  'recovery',
  'boot',
  'efi',
  'perflogs',
  'documents and settings',
  'config.msi',
]);

const PROFILE_FOLDERS = new Set([
  'desktop', 'documents', 'my documents', 'pictures', 'videos', 'music',
  'downloads', 'favorites', 'links', 'contacts', 'searches', 'onedrive', 'appdata',
]);

const CRITICAL_FILES = new Set([
  'pagefile.sys', 'hiberfil.sys', 'swapfile.sys', 'bootmgr', 'bootnxt', 'ntldr',
]);

const POSIX_PREFIXES = [
  '/bin', '/sbin', '/lib', '/lib64', '/lib32', '/usr', '/etc', '/boot',
  '/proc', '/sys', '/dev', '/run', '/system', '/library', '/applications',
  '/private/etc', '/private/var/db',
];

function blocked(reason) {
  return { blocked: true, rootOnly: false, canDelete: false, reason };
}

function rootOnly(reason) {
  return { blocked: false, rootOnly: true, canDelete: false, reason };
}

function allowed() {
  return { blocked: false, rootOnly: false, canDelete: true, reason: '' };
}

function under(n, prefix) {
  return n === prefix || n.startsWith(prefix + '/');
}

/**
 * Decide whether a path may be deleted.
 * `blocked` means this path and everything inside it.
 * `rootOnly` means this folder itself stays, and children may still be reviewed.
 * scanRoot makes the same rules apply to a sample drive, not only to C:\.
 */
function inspect(target, ctx = {}) {
  const n = normalize(target);
  if (!n) return blocked('Empty path.');

  if (n === '/' || /^[a-z]:\/?$/.test(n)) {
    return blocked('The drive itself stays.');
  }

  const name = baseName(n);
  if (CRITICAL_FILES.has(name) && /^[a-z]:\/[^/]+$/.test(n)) {
    return blocked('Windows needs this file. Size is advice only, and it is never deleted.');
  }

  if (under(n, 'c:/windows') || /^[a-z]:\/windows(\/|$)/.test(n)) {
    return blocked('Windows itself is never deleted.');
  }
  if (/^[a-z]:\/program files( \(x86\))?(\/|$)/.test(n)) {
    return blocked('Program Files is never deleted.');
  }
  if (/^[a-z]:\/programdata\/microsoft(\/|$)/.test(n)) {
    return blocked('Windows shared data is never deleted.');
  }
  if (/^[a-z]:\/(system volume information|\$recycle\.bin|recovery|boot|efi|perflogs|documents and settings|config\.msi)(\/|$)/.test(n)) {
    return blocked('This is a protected system folder.');
  }

  if (/^[a-z]:\/users$/.test(n)) return rootOnly('The Users folder stays.');
  if (/^[a-z]:\/users\/[^/]+$/.test(n)) return rootOnly('The user folder stays. Things inside it can be reviewed one by one.');
  if (/^[a-z]:\/users\/[^/]+\/(desktop|documents|my documents|pictures|videos|music|downloads|favorites|links|contacts|searches|onedrive|appdata)$/.test(n)) {
    return rootOnly('This personal folder stays. What is inside it can be reviewed.');
  }
  if (/^[a-z]:\/users\/[^/]+\/appdata\/(local|locallow|roaming)$/.test(n)) {
    return rootOnly('This AppData folder stays. Caches inside it can be cleaned.');
  }

  for (const prefix of POSIX_PREFIXES) {
    if (under(n, prefix)) return blocked('This is a protected system folder.');
  }
  if (n === '/home' || n === '/users') return rootOnly('This folder stays.');
  if (ctx.home) {
    const h = normalize(ctx.home);
    if (h && n === h) return rootOnly('The home folder stays. Things inside it can be reviewed one by one.');
  }

  if (ctx.scanRoot) {
    const rel = relativeTo(ctx.scanRoot, n);
    if (rel === null) return blocked('That path is outside the drive you scanned.');
    if (rel === '') return blocked('The drive itself stays.');
    const parts = rel.split('/');
    if (TOP_BLOCKED.has(parts[0])) return blocked('This is a protected system folder.');
    if (parts[0] === 'users' && parts.length === 1) return rootOnly('The Users folder stays.');
    if (parts[0] === 'users' && parts.length === 2) return rootOnly('The user folder stays. Things inside it can be reviewed one by one.');
    if (parts[0] === 'users' && parts.length === 3 && PROFILE_FOLDERS.has(parts[2])) {
      return rootOnly('This personal folder stays. What is inside it can be reviewed.');
    }
    if (parts[0] === 'users' && parts.length === 4 && parts[2] === 'appdata' && ['local', 'locallow', 'roaming'].includes(parts[3])) {
      return rootOnly('This AppData folder stays. Caches inside it can be cleaned.');
    }
    if (CRITICAL_FILES.has(parts[0]) && parts.length === 1) {
      return blocked('Windows needs this file. Size is advice only, and it is never deleted.');
    }
  }

  return allowed();
}

module.exports = { inspect, TOP_BLOCKED, CRITICAL_FILES };
