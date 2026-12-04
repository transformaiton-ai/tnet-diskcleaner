'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { emptyManifest, searchManifest, executeCleanup, executeRestore, nodeIo } = require('../app/lib/manifest');

function spyIo(real) {
  const calls = [];
  return {
    calls,
    exists: (p) => real.exists(p),
    trash: async (p) => { calls.push(['trash', p]); return real.trash(p); },
    move: async (a, b) => { calls.push(['move', a, b]); return real.move(a, b); },
    zip: async (a, b) => { calls.push(['zip', a, b]); return real.zip(a, b); },
    unzip: async (a, b) => { calls.push(['unzip', a, b]); return real.unzip(a, b); },
  };
}

test('search finds original path, backup path and action', () => {
  const manifest = {
    version: 1,
    items: [
      { originalPath: 'C:\\Users\\Alex\\AppData\\Local\\Temp\\a.bin', backupPath: 'D:\\Backup\\Temp\\a.bin', action: 'move', status: 'done' },
      { originalPath: 'C:\\Users\\Alex\\Downloads\\clip.mp4', backupPath: null, action: 'recycle', status: 'done' },
    ],
  };
  assert.equal(searchManifest(manifest, '').length, 2);
  assert.equal(searchManifest(manifest, 'clip.mp4').length, 1);
  assert.equal(searchManifest(manifest, 'backup').length, 1);
  assert.equal(searchManifest(manifest, 'recycle')[0].action, 'recycle');
  assert.equal(searchManifest(emptyManifest(), 'nope').length, 0);
});

test('dry-run and a missing approval touch nothing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tnet-dry-'));
  const scanRoot = dir;
  const target = path.join(dir, 'Users', 'Alex', 'AppData', 'Local', 'Temp');
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'junk.txt'), 'hello junk');
  const before = fs.readFileSync(path.join(target, 'junk.txt'), 'utf8');
  const io = spyIo(nodeIo());
  const item = { path: target, bytes: 10, mtime: Date.now() };

  const denied = await executeCleanup({ items: [item], mode: 'move', dest: path.join(dir, 'bak'), scanRoot, approved: false, dryRun: true }, io);
  assert.equal(denied.ok, false);
  assert.equal(denied.touched, false);
  assert.equal(denied.reason, 'approval-required');
  assert.equal(io.calls.length, 0);

  const practice = await executeCleanup({
    items: [item], mode: 'move', dest: path.join(dir, 'bak'), scanRoot, approved: true, dryRun: true,
  }, io);
  assert.equal(practice.ok, true);
  assert.equal(practice.touched, false);
  assert.equal(practice.results[0].status, 'dry-run');
  assert.equal(practice.results[0].dryRun, true);
  assert.ok(practice.results[0].backupPath);
  assert.equal(io.calls.length, 0);
  assert.equal(fs.readFileSync(path.join(target, 'junk.txt'), 'utf8'), before);

  const blocked = await executeCleanup({
    items: [{ path: 'C:\\Windows\\System32', bytes: 10 }],
    mode: 'recycle', scanRoot: 'C:\\', approved: true, dryRun: false,
  }, io);
  assert.equal(blocked.results[0].status, 'refused');
  assert.equal(io.calls.length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('backup records the manifest and restore puts the folder back', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tnet-man-'));
  const scanRoot = dir;
  const target = path.join(dir, 'Users', 'Alex', 'AppData', 'Local', 'npm-cache');
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'pack.json'), '{"name":"pack"}');
  const dest = path.join(dir, 'backup-drive');
  const io = nodeIo();
  const cleaned = await executeCleanup({
    items: [{ path: target, bytes: 18, mtime: Date.parse('2026-01-02T00:00:00Z') }],
    mode: 'move',
    dest,
    scanRoot,
    approved: true,
    dryRun: false,
    stamp: '2026-12-04',
  }, io);
  assert.equal(cleaned.touched, true);
  const entry = cleaned.results[0];
  assert.equal(entry.status, 'done');
  assert.equal(entry.action, 'move');
  assert.equal(entry.originalPath, target);
  assert.equal(entry.bytes, 18);
  assert.equal(entry.mtime, Date.parse('2026-01-02T00:00:00Z'));
  assert.ok(entry.backupPath.startsWith(dest));
  assert.equal(fs.existsSync(target), false);
  assert.equal(fs.readFileSync(path.join(entry.backupPath, 'pack.json'), 'utf8'), '{"name":"pack"}');

  const manifest = { version: 1, items: cleaned.results };
  const preview = await executeRestore(manifest, { ids: 'all', approved: true, dryRun: true }, io);
  assert.equal(preview.touched, false);
  assert.equal(fs.existsSync(target), false);

  const denied = await executeRestore(manifest, { ids: [entry.id], approved: false }, io);
  assert.equal(denied.reason, 'approval-required');
  assert.equal(fs.existsSync(target), false);

  const restored = await executeRestore(manifest, { ids: [entry.id], approved: true, dryRun: false }, io);
  assert.equal(restored.touched, true);
  assert.equal(restored.results[0].restore, 'done');
  assert.equal(fs.readFileSync(path.join(target, 'pack.json'), 'utf8'), '{"name":"pack"}');
  assert.equal(manifest.items[0].status, 'restored');

  const found = searchManifest(manifest, 'npm-cache');
  assert.equal(found.length, 1);
  assert.equal(found[0].backupPath, entry.backupPath);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('restore of a recycled item points at the Recycle Bin and does not invent a file', async () => {
  const manifest = {
    version: 1,
    items: [{
      id: 'r1', action: 'recycle', status: 'done', originalPath: 'C:\\Users\\A\\AppData\\Local\\Temp\\x',
      bytes: 4, mtime: null, backupPath: null, dryRun: false,
    }],
  };
  const io = spyIo(nodeIo());
  const result = await executeRestore(manifest, { ids: 'all', approved: true, dryRun: false }, io);
  assert.equal(result.touched, false);
  assert.equal(result.results[0].restore, 'needs-recycle-bin');
  assert.equal(io.calls.length, 0);
});
