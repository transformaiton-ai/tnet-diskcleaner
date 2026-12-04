'use strict';
/*
 * One slice of a drive. Sync filesystem calls run on this thread, so a pool of
 * workers is not stuck behind Node's four shared libuv threads.
 */
const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const { folderRule, typeOf, extOf } = require('../lib/knowledge');
const { parentPath } = require('../lib/paths');

const cancel = new Int32Array(workerData.cancel);
const LARGE_KEEP = 40;
const INDEX_BYTES = 50 * 1024 * 1024;

let files = 0;
let dirs = 0;
let bytes = 0;
let errors = 0;
let lastPost = 0;
let current = '';
const types = Object.create(null);
const largest = [];
const dirIndex = [];

function cancelled() {
  return Atomics.load(cancel, 0) === 1;
}

function postProgress(force) {
  const now = Date.now();
  if (!force && now - lastPost < 200) return;
  lastPost = now;
  parentPort.postMessage({ type: 'progress', files, dirs, bytes, errors, current });
}

function considerLarge(filePath, size, mtime) {
  if (size <= 0) return;
  const row = { path: filePath, bytes: size, mtime: mtime || null, ext: extOf(filePath), type: typeOf(filePath) };
  if (largest.length < LARGE_KEEP) {
    largest.push(row);
    largest.sort((a, b) => a.bytes - b.bytes);
    return;
  }
  if (size <= largest[0].bytes) return;
  largest[0] = row;
  largest.sort((a, b) => a.bytes - b.bytes);
}

function addType(filePath, size) {
  const id = typeOf(filePath);
  types[id] = (types[id] || 0) + size;
}

function maybeIndex(node, depth) {
  const rule = folderRule(node.path);
  const parentRule = folderRule(parentPath(node.path));
  const marker = rule && (!parentRule || parentRule.id !== rule.id);
  const keep = marker || depth <= 1 || node.bytes >= INDEX_BYTES;
  if (!keep) return;
  let mtime = null;
  try { mtime = fs.statSync(node.path).mtimeMs; } catch { /* unreadable */ }
  dirIndex.push({
    path: node.path,
    name: node.name,
    bytes: node.bytes,
    files: node.files,
    depth,
    mtime,
    marker: !!marker,
  });
}

function list(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    errors += 1;
    return null;
  }
}

function fileSize(filePath) {
  try {
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) return null;
    return st;
  } catch {
    errors += 1;
    return null;
  }
}

function consumeFile(frame, filePath) {
  const st = fileSize(filePath);
  if (!st) return;
  frame.bytes += st.size;
  frame.files += 1;
  files += 1;
  bytes += st.size;
  addType(filePath, st.size);
  considerLarge(filePath, st.size, st.mtimeMs);
  if (files % 1500 === 0) {
    current = filePath;
    postProgress(false);
  }
}

function walk(start, recurse, baseDepth) {
  const rootFrame = {
    path: start,
    name: path.basename(start) || start,
    depth: baseDepth,
    entries: null,
    i: 0,
    bytes: 0,
    files: 0,
    childNodes: [],
  };
  const stack = [rootFrame];
  let rootNode = null;
  while (stack.length) {
    if (cancelled()) return { cancelled: true };
    const frame = stack[stack.length - 1];
    if (frame.entries == null) {
      dirs += 1;
      current = frame.path;
      const entries = list(frame.path);
      frame.entries = entries || [];
      if (!recurse) {
        for (const ent of frame.entries) {
          if (ent.isSymbolicLink() || ent.isDirectory()) continue;
          if (!ent.isFile()) continue;
          consumeFile(frame, path.join(frame.path, ent.name));
        }
        frame.entries = [];
        frame.i = 0;
      }
    }
    if (frame.i >= frame.entries.length) {
      stack.pop();
      const node = {
        name: frame.name,
        path: frame.path,
        bytes: frame.bytes,
        files: frame.files,
        children: frame.childNodes,
      };
      maybeIndex(node, frame.depth);
      if (!stack.length) rootNode = node;
      else {
        const parent = stack[stack.length - 1];
        parent.bytes += frame.bytes;
        parent.files += frame.files;
        if (frame.depth < baseDepth + 6) parent.childNodes.push(node);
      }
      continue;
    }
    const ent = frame.entries[frame.i];
    frame.i += 1;
    if (!ent || ent.isSymbolicLink()) continue;
    const child = path.join(frame.path, ent.name);
    if (ent.isDirectory()) {
      stack.push({
        path: child,
        name: ent.name,
        depth: frame.depth + 1,
        entries: null,
        i: 0,
        bytes: 0,
        files: 0,
        childNodes: [],
      });
    } else if (ent.isFile()) {
      consumeFile(frame, child);
    }
  }
  return { node: rootNode };
}

function prune(node, depth) {
  if (!node || !node.children || !node.children.length) return;
  node.children.sort((a, b) => b.bytes - a.bytes);
  if (depth >= 4) {
    node.children = node.children.slice(0, 8).map((c) => ({ name: c.name, path: c.path, bytes: c.bytes, files: c.files, children: [] }));
    return;
  }
  if (node.children.length > 18) {
    const rest = node.children.slice(17);
    const keep = node.children.slice(0, 17);
    keep.push({
      name: 'Other',
      path: `${node.path}\u0000other`,
      bytes: rest.reduce((s, c) => s + c.bytes, 0),
      files: rest.reduce((s, c) => s + (c.files || 0), 0),
      children: [],
      rollup: true,
    });
    node.children = keep;
  }
  for (const child of node.children) {
    if (!child.rollup) prune(child, depth + 1);
  }
}

const { path: start, recurse, baseDepth } = workerData;
const walked = walk(start, recurse !== false, baseDepth || 0);
if (walked.node) prune(walked.node, 0);
postProgress(true);
parentPort.postMessage({
  type: 'done',
  cancelled: !!walked.cancelled,
  node: walked.node,
  files,
  dirs,
  bytes,
  errors,
  types,
  largest,
  dirIndex,
});
