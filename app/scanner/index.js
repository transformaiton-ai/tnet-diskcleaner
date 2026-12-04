'use strict';
/*
 * Fast drive scan: split the top of the tree into jobs and walk them on worker
 * threads with synchronous filesystem calls. A single recursive walk on the
 * main thread cannot keep up with a whole Windows drive.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');
const { decorateFolder, classifyFile, classifyFolder, safeBundle } = require('../lib/classify');
const { typeOf } = require('../lib/knowledge');

const WORKER = path.join(__dirname, 'worker.js');

function listSubdirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((ent) => ent.isDirectory() && !ent.isSymbolicLink())
      .map((ent) => path.join(dir, ent.name));
  } catch {
    return [];
  }
}

function planJobs(root) {
  const subs = listSubdirs(root);
  if (!subs.length) return [{ path: root, recurse: true, baseDepth: 0 }];
  // One extra split when the root is a single folder (a user profile, a sample drive)
  // so the heavy children run side by side. Deeper than that, each worker walks its own tree.
  if (subs.length === 1) {
    const only = subs[0];
    const inner = listSubdirs(only);
    if (inner.length > 1 && inner.length <= 48) {
      return [
        { path: root, recurse: false, baseDepth: 0 },
        { path: only, recurse: false, baseDepth: 1 },
        ...inner.map((p) => ({ path: p, recurse: true, baseDepth: 2 })),
      ];
    }
  }
  if (subs.length > 48) return [{ path: root, recurse: true, baseDepth: 0 }];
  return [
    { path: root, recurse: false, baseDepth: 0 },
    ...subs.map((p) => ({ path: p, recurse: true, baseDepth: 1 })),
  ];
}

function mergeTypes(into, extra) {
  for (const [k, v] of Object.entries(extra || {})) into[k] = (into[k] || 0) + v;
}

function mergeLargest(into, extra) {
  into.push(...(extra || []));
  into.sort((a, b) => b.bytes - a.bytes);
  if (into.length > 40) into.length = 40;
}

function placeNode(nodes, node) {
  if (!node) return;
  const existing = nodes.get(node.path);
  if (!existing) {
    nodes.set(node.path, {
      name: node.name,
      path: node.path,
      bytes: node.bytes || 0,
      files: node.files || 0,
      children: node.children ? node.children.slice() : [],
      rollup: !!node.rollup,
    });
    return;
  }
  existing.bytes += node.bytes || 0;
  existing.files += node.files || 0;
  if (node.children) existing.children.push(...node.children);
}

function buildTree(root, nodes) {
  const rootNode = nodes.get(root) || {
    name: path.basename(root) || root, path: root, bytes: 0, files: 0, children: [],
  };
  if (!rootNode.children) rootNode.children = [];
  const byParent = new Map();
  for (const node of nodes.values()) {
    if (node.path === root) continue;
    const parent = path.dirname(node.path);
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(node);
  }
  const seen = new Set();
  function attach(node) {
    if (!node || seen.has(node.path)) return;
    seen.add(node.path);
    if (!node.children) node.children = [];
    const have = new Set(node.children.map((c) => c.path));
    const added = [];
    for (const kid of byParent.get(node.path) || []) {
      if (have.has(kid.path)) continue;
      node.children.push(kid);
      added.push(kid);
    }
    if (added.length) {
      node.bytes = (node.bytes || 0) + added.reduce((s, c) => s + (c.bytes || 0), 0);
      node.files = (node.files || 0) + added.reduce((s, c) => s + (c.files || 0), 0);
    }
    node.children.sort((a, b) => b.bytes - a.bytes);
    for (const child of node.children) attach(child);
  }
  attach(rootNode);
  return rootNode;
}

function runJob(job, cancel) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER, {
      workerData: {
        path: job.path,
        recurse: job.recurse,
        baseDepth: job.baseDepth,
        cancel,
      },
    });
    let settled = false;
    worker.on('message', (msg) => {
      if (msg.type === 'progress') {
        job.onProgress && job.onProgress(msg);
      } else if (msg.type === 'done') {
        settled = true;
        resolve(msg);
        worker.terminate().catch(() => {});
      }
    });
    worker.on('error', (err) => {
      if (!settled) reject(err);
    });
    worker.on('exit', (code) => {
      if (!settled && code !== 0) reject(new Error(`Scanner stopped (${code})`));
    });
  });
}

async function mapPool(jobs, limit, cancel, onProgress) {
  const results = new Array(jobs.length);
  let next = 0;
  const totals = { files: 0, dirs: 0, bytes: 0, errors: 0, current: '' };
  const partials = jobs.map(() => ({ files: 0, dirs: 0, bytes: 0, errors: 0 }));

  function emit(index, msg) {
    partials[index] = { files: msg.files || 0, dirs: msg.dirs || 0, bytes: msg.bytes || 0, errors: msg.errors || 0 };
    const sum = partials.reduce((acc, p) => ({
      files: acc.files + p.files,
      dirs: acc.dirs + p.dirs,
      bytes: acc.bytes + p.bytes,
      errors: acc.errors + p.errors,
    }), { files: 0, dirs: 0, bytes: 0, errors: 0 });
    totals.files = sum.files;
    totals.dirs = sum.dirs;
    totals.bytes = sum.bytes;
    totals.errors = sum.errors;
    totals.current = msg.current || totals.current;
    if (onProgress) onProgress({ ...totals });
  }

  const flag = new Int32Array(cancel);
  async function workerLoop() {
    while (next < jobs.length) {
      if (Atomics.load(flag, 0) === 1) return;
      const index = next;
      next += 1;
      const job = jobs[index];
      job.onProgress = (msg) => emit(index, msg);
      try {
        results[index] = await runJob(job, cancel);
        emit(index, results[index]);
      } catch (err) {
        results[index] = { error: err.message, files: 0, dirs: 0, bytes: 0, errors: 1, types: {}, largest: [], dirIndex: [], node: null };
        emit(index, results[index]);
      }
    }
  }

  const n = Math.max(1, Math.min(limit, jobs.length));
  await Promise.all(Array.from({ length: n }, () => workerLoop()));
  return { results, totals };
}

function paintTree(node, ctx) {
  if (!node || node.rollup) return;
  const info = classifyFolder(node, ctx);
  node.kind = info.kind;
  node.bucket = info.bucket;
  node.label = info.label;
  node.blurb = info.blurb;
  for (const child of node.children || []) paintTree(child, ctx);
}

function readStatfs(root) {
  try {
    const s = fs.statfsSync(root);
    const total = Number(s.blocks) * Number(s.bsize);
    const free = Number(s.bavail) * Number(s.bsize);
    return { total, free, used: Math.max(0, total - free) };
  } catch {
    return null;
  }
}

/**
 * @param {string} root directory to scan
 * @param {{onProgress?: Function, signal?: {cancelled?: boolean}, apps?: Array, now?: number, home?: string}} [opts]
 */
async function scan(root, opts = {}) {
  const started = Date.now();
  const abs = path.resolve(root);
  if (!fs.existsSync(abs)) {
    const err = new Error('That folder is not there.');
    err.code = 'ENOENT';
    throw err;
  }
  const stat = fs.statSync(abs);
  if (!stat.isDirectory()) {
    const err = new Error('Pick a drive or a folder.');
    err.code = 'ENOTDIR';
    throw err;
  }
  const cancelBuf = new SharedArrayBuffer(4);
  const cancel = new Int32Array(cancelBuf);
  const jobs = planJobs(abs);
  const workers = Math.max(2, Math.min(8, os.cpus().length || 2));
  let timer = null;
  if (opts.signal) {
    timer = setInterval(() => {
      if (opts.signal.cancelled) Atomics.store(cancel, 0, 1);
    }, 150);
  }
  let packed;
  try {
    packed = await mapPool(jobs, workers, cancelBuf, (totals) => {
      const drive = opts.driveBytes;
      const percent = drive > 0 ? Math.min(99, Math.round((totals.bytes / drive) * 100)) : null;
      opts.onProgress && opts.onProgress({ ...totals, percent, jobs: jobs.length });
    });
  } finally {
    if (timer) clearInterval(timer);
  }
  const { results, totals } = packed;
  const types = {};
  const largest = [];
  const dirIndex = [];
  const nodes = new Map();
  let cancelled = Atomics.load(cancel, 0) === 1;
  for (const result of results) {
    if (!result) continue;
    if (result.cancelled) cancelled = true;
    mergeTypes(types, result.types);
    mergeLargest(largest, result.largest);
    if (result.dirIndex) dirIndex.push(...result.dirIndex);
    if (result.node) placeNode(nodes, result.node);
  }
  const tree = buildTree(abs, nodes);
  tree.bytes = Math.max(tree.bytes || 0, totals.bytes);
  const ctx = { scanRoot: abs, apps: opts.apps || [], now: opts.now || Date.now(), home: opts.home };
  paintTree(tree, ctx);
  const seen = new Set();
  const folders = [];
  const sortedIndex = dirIndex.sort((a, b) => b.bytes - a.bytes);
  for (const entry of sortedIndex) {
    const key = entry.path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (folders.length >= 800 && !entry.marker) continue;
    if (folders.length >= 1200) break;
    folders.push(decorateFolder(entry, ctx));
  }
  folders.sort((a, b) => b.bytes - a.bytes);
  const files = largest.map((file) => ({ ...file, ...classifyFile(file, ctx), path: file.path, bytes: file.bytes }));
  const bundle = safeBundle(folders);
  const drive = readStatfs(abs);
  return {
    root: abs,
    startedAt: started,
    finishedAt: Date.now(),
    cancelled,
    bytes: totals.bytes,
    fileCount: totals.files,
    dirCount: totals.dirs,
    errors: totals.errors,
    jobs: jobs.length,
    types,
    tree,
    folders,
    largest: files,
    bundle,
    drive,
    typeOfSample: typeOf(abs),
  };
}

module.exports = { scan, planJobs, readStatfs };
