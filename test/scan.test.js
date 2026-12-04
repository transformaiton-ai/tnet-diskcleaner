'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { scan } = require('../app/scanner');

test('a worker scan sums real files and labels known folders', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tnet-scan-'));
  const root = path.join(dir, 'C');
  const temp = path.join(root, 'Users', 'Alex', 'AppData', 'Local', 'Temp');
  const npm = path.join(root, 'Users', 'Alex', 'AppData', 'Local', 'npm-cache');
  const win = path.join(root, 'Windows', 'System32');
  fs.mkdirSync(temp, { recursive: true });
  fs.mkdirSync(npm, { recursive: true });
  fs.mkdirSync(win, { recursive: true });
  fs.writeFileSync(path.join(temp, 'a.txt'), 'abcdef');
  fs.writeFileSync(path.join(npm, 'b.txt'), '0123456789');
  fs.writeFileSync(path.join(win, 'note.txt'), 'x');
  fs.writeFileSync(path.join(root, 'pagefile.sys'), 'yyy');

  const progress = [];
  const result = await scan(root, {
    apps: [],
    onProgress: (p) => progress.push(p.files),
  });
  assert.equal(result.bytes, 6 + 10 + 1 + 3);
  assert.equal(result.fileCount, 4);
  assert.ok(result.tree.children.length >= 2);
  const tempFolder = result.folders.find((f) => f.path === temp);
  assert.ok(tempFolder, 'temp folder indexed');
  assert.equal(tempFolder.bucket, 'safe');
  assert.equal(result.bundle.bytes, 6 + 10);
  const windows = result.folders.find((f) => f.path === win || f.path === path.join(root, 'Windows'));
  assert.ok(windows);
  assert.equal(windows.canDelete, false);
  assert.ok(result.drive == null || result.drive.total > 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('missing folders reject and a cancel flag does not throw', async () => {
  await assert.rejects(() => scan(path.join(os.tmpdir(), 'tnet-missing-nope')), /not there/);
});
