'use strict';

const path = require('path');

function looksWindows(p) {
  return /^[a-zA-Z]:[\\/]/.test(p) || p.includes('\\');
}

/** Lowercase, forward slashes, `..` resolved, no trailing slash (drive roots keep one). */
function normalize(p) {
  if (p == null) return '';
  const s = String(p).replace(/\0/g, '').trim();
  if (!s) return '';
  let n;
  if (looksWindows(s)) {
    n = path.win32.normalize(s.replace(/\//g, '\\'));
    if (/^[a-zA-Z]:$/.test(n)) n += '\\';
  } else {
    n = path.posix.normalize(s);
  }
  n = n.replace(/\\/g, '/').toLowerCase();
  if (n.length > 3) n = n.replace(/\/+$/, '');
  return n;
}

function relativeTo(root, target) {
  const r = normalize(root);
  const t = normalize(target);
  if (!r || !t) return null;
  if (t === r) return '';
  const prefix = r.endsWith('/') ? r : r + '/';
  if (!t.startsWith(prefix)) return null;
  return t.slice(prefix.length);
}

function inside(parent, child) {
  const rel = relativeTo(parent, child);
  return rel !== null && rel !== '';
}

function sameOrInside(parent, child) {
  return relativeTo(parent, child) !== null;
}

function baseName(p) {
  const n = normalize(p);
  if (!n || n.endsWith('/')) return '';
  const i = n.lastIndexOf('/');
  return i === -1 ? n : n.slice(i + 1);
}

function parentPath(p) {
  const n = normalize(p);
  const i = n.lastIndexOf('/');
  if (i <= 0) return '';
  const head = n.slice(0, i);
  if (/^[a-z]:$/.test(head)) return head + '/';
  return head;
}

module.exports = {
  normalize, relativeTo, inside, sameOrInside, baseName, parentPath, looksWindows,
};
