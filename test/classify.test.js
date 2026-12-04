'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyFolder, classifyFile, decorateFolder, safeBundle } = require('../app/lib/classify');
const { typeOf } = require('../app/lib/knowledge');
const { applyRecommendations, buildSummary } = require('../app/lib/summary');
const { driveAdvice } = require('../app/lib/advice');

const scanRoot = 'C:\\';
const now = Date.parse('2026-12-04T00:00:00Z');

function folder(p, bytes = 10_000_000) {
  return decorateFolder({ path: p, name: p.split(/[/\\]/).pop(), bytes, files: 3 }, { scanRoot, apps: [], now });
}

test('caches and temp are safe, and Windows is keep', () => {
  const temp = folder('C:\\Users\\Alex\\AppData\\Local\\Temp');
  assert.equal(temp.bucket, 'safe');
  assert.equal(temp.canDelete, true);
  assert.match(temp.blurb, /safe to clear/i);

  const npm = folder('C:\\Users\\Alex\\AppData\\Local\\npm-cache');
  assert.equal(npm.bucket, 'safe');
  assert.equal(npm.owner, 'npm');

  const pip = folder('C:\\Users\\Alex\\AppData\\Local\\pip\\Cache');
  assert.equal(pip.bucket, 'safe');

  const chrome = folder('C:\\Users\\Alex\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Cache');
  assert.equal(chrome.bucket, 'safe');
  assert.equal(chrome.kind, 'browser-cache');

  const claude = folder('C:\\Users\\Alex\\.claude\\cache');
  assert.equal(claude.bucket, 'safe');
  assert.equal(claude.kind, 'ai-cache');

  const cursor = folder('C:\\Users\\Alex\\AppData\\Roaming\\Cursor\\Cache');
  assert.equal(cursor.bucket, 'safe');

  const win = folder('C:\\Windows\\System32');
  assert.equal(win.bucket, 'keep');
  assert.equal(win.canDelete, false);
});

test('node_modules, docker disks and downloads are review; WSL disk and claude chats are keep', () => {
  assert.equal(folder('C:\\Users\\Alex\\Projects\\app\\node_modules').bucket, 'review');
  assert.equal(folder('C:\\Users\\Alex\\AppData\\Local\\Docker\\wsl\\data').bucket, 'review');
  assert.equal(folder('C:\\Users\\Alex\\Downloads').bucket, 'review');
  assert.equal(folder('C:\\Users\\Alex\\Downloads').canDelete, false);
  const wsl = folder('C:\\Users\\Alex\\AppData\\Local\\Packages\\CanonicalGroupLimited.Ubuntu\\LocalState\\ext4.vhdx');
  assert.equal(wsl.bucket, 'keep');
  assert.match(wsl.blurb, /Linux/);
  assert.equal(folder('C:\\Users\\Alex\\.claude\\projects').bucket, 'keep');
  assert.equal(folder('C:\\Users\\Alex\\AppData\\Roaming\\Cursor\\User').bucket, 'keep');
});

test('leftovers need the uninstall list and skip apps that are still installed', () => {
  const apps = [
    { name: 'Spotify', location: 'C:\\Users\\Alex\\AppData\\Roaming\\Spotify', publisher: 'Spotify AB' },
  ];
  const spotify = classifyFolder(
    { path: 'C:\\Users\\Alex\\AppData\\Roaming\\Spotify', name: 'Spotify', bytes: 50_000_000 },
    { scanRoot, apps, now },
  );
  assert.notEqual(spotify.ruleId, 'leftover');
  assert.equal(spotify.bucket, 'keep');

  const old = classifyFolder(
    { path: 'C:\\Users\\Alex\\AppData\\Local\\OldWidget', name: 'OldWidget', bytes: 80_000_000 },
    { scanRoot, apps, now },
  );
  assert.equal(old.ruleId, 'leftover');
  assert.equal(old.bucket, 'review');
  assert.match(old.blurb, /uninstall/i);

  const noList = classifyFolder(
    { path: 'C:\\Users\\Alex\\AppData\\Local\\OldWidget', name: 'OldWidget', bytes: 80_000_000 },
    { scanRoot, apps: [], now },
  );
  assert.notEqual(noList.ruleId, 'leftover');

  const nested = classifyFolder(
    { path: 'C:\\Users\\Alex\\AppData\\Local\\OldWidget\\cache', name: 'cache', bytes: 8_000_000 },
    { scanRoot, apps, now },
  );
  assert.notEqual(nested.ruleId, 'leftover');
});

test('old installers and stale downloads are review, system files are not', () => {
  const old = classifyFile(
    { path: 'C:\\Users\\Alex\\Downloads\\setup.exe', bytes: 90_000_000, mtime: Date.parse('2024-01-01') },
    { scanRoot, now },
  );
  assert.equal(old.bucket, 'review');
  assert.equal(old.label, 'Old installer');
  assert.equal(old.canDelete, true);

  const video = classifyFile(
    { path: 'C:\\Users\\Alex\\Downloads\\vacation.mp4', bytes: 2_000_000_000, mtime: Date.parse('2020-01-01') },
    { scanRoot, now },
  );
  assert.equal(video.bucket, 'review');
  assert.equal(video.label, 'Old download');

  const page = classifyFile({ path: 'C:\\pagefile.sys', bytes: 8_000_000_000 }, { scanRoot, now });
  assert.equal(page.bucket, 'keep');
  assert.equal(page.canDelete, false);
});

test('file types follow the folder before the extension', () => {
  assert.equal(typeOf('C:\\Users\\Alex\\AppData\\Local\\npm-cache\\tarball.tgz'), 'dev-cache');
  assert.equal(typeOf('C:\\Users\\Alex\\.claude\\cache\\blob.bin'), 'ai-cache');
  assert.equal(typeOf('C:\\Users\\Alex\\Videos\\film.mkv'), 'video');
  assert.equal(typeOf('C:\\Users\\Alex\\Pictures\\cat.png'), 'images');
  assert.equal(typeOf('C:\\Users\\Alex\\Disks\\win.iso'), 'vms');
  assert.equal(typeOf('C:\\Windows\\System32\\notepad.exe'), 'system');
});

test('the safe bundle sums top-level caches once', () => {
  const folders = [
    folder('C:\\Users\\Alex\\AppData\\Local\\Temp', 3_000_000_000),
    folder('C:\\Users\\Alex\\AppData\\Local\\Temp\\sub', 500_000_000),
    folder('C:\\Users\\Alex\\AppData\\Local\\npm-cache', 1_500_000_000),
    folder('C:\\Users\\Alex\\Projects\\app\\node_modules', 900_000_000),
    folder('C:\\Windows', 20_000_000_000),
  ];
  const bundle = safeBundle(folders);
  assert.equal(bundle.count, 2);
  assert.equal(bundle.bytes, 4_500_000_000);
});

test('assistant notes cannot unprotect Windows and can only mark safe with confidence', () => {
  const folders = [
    folder('C:\\Windows\\System32', 100),
    folder('C:\\Users\\Alex\\Projects\\app\\node_modules', 100),
    folder('C:\\Users\\Alex\\AppData\\Local\\Temp', 100),
  ];
  const { folders: next, notes } = applyRecommendations(folders, {
    summary: 'Caches are fine. Leave Windows alone.',
    items: [
      { path: 'C:\\Windows\\System32', bucket: 'safe', confidence: 0.99, reason: 'no' },
      { path: 'C:\\Users\\Alex\\Projects\\app\\node_modules', bucket: 'safe', confidence: 0.2, reason: 'too unsure' },
      { path: 'C:\\Users\\Alex\\AppData\\Local\\Temp', bucket: 'keep', confidence: 1, reason: 'you said you need this temp' },
    ],
  }, { scanRoot });
  assert.equal(next[0].bucket, 'keep');
  assert.equal(next[0].canDelete, false);
  assert.equal(next[1].bucket, 'review');
  assert.equal(next[2].bucket, 'keep');
  assert.ok(notes.applied >= 1);

  const brave = applyRecommendations([folders[1]], {
    items: [{ path: folders[1].path, bucket: 'safe', confidence: 0.9, reason: 'The project is gone.' }],
  }, { scanRoot });
  assert.equal(brave.folders[0].bucket, 'safe');
  assert.equal(brave.folders[0].canDelete, true);
  assert.match(brave.folders[0].ai.reason, /gone/);
});

test('the summary is metadata only', () => {
  const summary = buildSummary({
    root: 'C:\\',
    bytes: 100,
    fileCount: 2,
    folders: [folder('C:\\Users\\Alex\\AppData\\Local\\npm-cache', 40)],
    largest: [{ path: 'C:\\Users\\Alex\\Videos\\a.mp4', bytes: 70, ext: 'mp4', type: 'video', ageDays: 3 }],
    types: { video: 70 },
    drive: { total: 1000, free: 400, used: 600 },
  });
  assert.equal(summary.version, 1);
  assert.match(summary.note, /No file contents/);
  assert.equal(summary.folders[0].path.includes('npm-cache'), true);
  assert.equal(JSON.stringify(summary).includes('contents of'), false);
  const advice = driveAdvice({ media: 'ssd', hiberfilBytes: 6_000_000_000, pagefileBytes: 4_000_000_000 });
  assert.match(advice.optimize, /TRIM/);
  assert.match(advice.hiberfil, /will not delete/);
  assert.match(driveAdvice({ media: 'hdd' }).optimize, /defragment/);
});
