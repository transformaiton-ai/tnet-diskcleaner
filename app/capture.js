'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { screen } = require('electron');

function sparse(file, size) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fd = fs.openSync(file, 'w');
  fs.ftruncateSync(fd, size);
  fs.closeSync(fd);
}

function buildFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tnet-diskcleaner-'));
  const c = path.join(root, 'C');
  const alex = path.join(c, 'Users', 'Alex');
  const GB = 1024 * 1024 * 1024;
  sparse(path.join(alex, 'AppData', 'Local', 'Temp', 'scratch-pile', 'note.txt'), 4096);
  sparse(path.join(alex, 'AppData', 'Local', 'Temp', 'setup.log'), Math.round(2.4 * GB));
  sparse(path.join(alex, 'AppData', 'Local', 'npm-cache', 'index.json'), Math.round(1.1 * GB));
  sparse(path.join(alex, 'AppData', 'Local', 'pip', 'Cache', 'wheels.bin'), Math.round(0.4 * GB));
  sparse(path.join(alex, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default', 'Cache', 'data.bin'), Math.round(0.8 * GB));
  sparse(path.join(alex, 'AppData', 'Roaming', 'Cursor', 'Cache', 'data.bin'), Math.round(0.35 * GB));
  sparse(path.join(alex, '.claude', 'cache', 'blob.bin'), Math.round(0.12 * GB));
  fs.mkdirSync(path.join(alex, '.claude', 'projects'), { recursive: true });
  fs.writeFileSync(path.join(alex, '.claude', 'projects', 'chat.txt'), 'hello');
  sparse(path.join(alex, 'Projects', 'app', 'node_modules', 'leftpad', 'index.js'), Math.round(1.8 * GB));
  sparse(path.join(alex, 'AppData', 'Local', 'Docker', 'wsl', 'data', 'ext4.vhdx'), 8 * GB);
  sparse(path.join(alex, 'AppData', 'Local', 'Packages', 'CanonicalGroupLimited.Ubuntu', 'LocalState', 'ext4.vhdx'), 4 * GB);
  sparse(path.join(alex, 'AppData', 'Local', 'OldWidget', 'left.dat'), Math.round(0.35 * GB));
  fs.mkdirSync(path.join(alex, 'AppData', 'Roaming', 'Spotify'), { recursive: true });
  fs.writeFileSync(path.join(alex, 'AppData', 'Roaming', 'Spotify', 'prefs'), '{}');
  const video = path.join(alex, 'Downloads', 'vacation.mp4');
  const setup = path.join(alex, 'Downloads', 'old-setup.exe');
  sparse(video, Math.round(3.2 * GB));
  sparse(setup, Math.round(0.6 * GB));
  const old = new Date('2023-04-01');
  fs.utimesSync(video, old, old);
  fs.utimesSync(setup, old, old);
  fs.mkdirSync(path.join(alex, 'Documents'), { recursive: true });
  fs.writeFileSync(path.join(alex, 'Documents', 'notes.txt'), 'keep me');
  sparse(path.join(c, 'Windows', 'System32', 'kernel.dat'), 6 * GB);
  sparse(path.join(c, 'Program Files', 'Photos', 'photos.exe'), 2 * GB);
  sparse(path.join(c, 'pagefile.sys'), Math.round(1.5 * GB));
  return {
    root: c,
    scratch: path.join(alex, 'AppData', 'Local', 'Temp', 'scratch-pile'),
    apps: [{ name: 'Spotify', location: path.join(alex, 'AppData', 'Roaming', 'Spotify'), publisher: 'Spotify AB' }],
  };
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function shot(win, dir, name) {
  await sleep(700);
  const image = await win.capturePage();
  const file = path.join(dir, `${name}.png`);
  fs.writeFileSync(file, image.toPNG());
  return file;
}

async function runCapture(ctx) {
  const { win, outDir, startScan, push, getManifest, saveManifest, executeCleanup, io } = ctx;
  fs.mkdirSync(outDir, { recursive: true });
  const fixture = buildFixture();
  const area = screen.getPrimaryDisplay().workAreaSize;
  win.setBounds({
    x: 0,
    y: 0,
    width: Math.min(1280, area.width),
    height: Math.min(860, area.height),
  });
  const pending = startScan(fixture.root, {
    apps: fixture.apps,
    drive: { id: fixture.root, label: 'C: Sample', total: 0, free: 0, kind: 'fixed' },
  });
  const started = Date.now();
  while (Date.now() - started < 15000) {
    const live = win.webContents.executeJavaScript('!!(window.disk)');
    await live;
    break;
  }
  let sawScan = false;
  const scanWatch = (async () => {
    const begin = Date.now();
    while (Date.now() - begin < 12000) {
      const scanning = await win.webContents.executeJavaScript('!!document.querySelector(".progress-card")');
      if (scanning) { sawScan = true; break; }
      await sleep(30);
    }
  })();
  await Promise.race([scanWatch, sleep(2500)]);
  if (sawScan) await shot(win, outDir, 'scanning');
  await pending;
  const readyAt = Date.now();
  while (Date.now() - readyAt < 8000) {
    const ready = await win.webContents.executeJavaScript('!!document.querySelector("svg.sun")');
    if (ready) break;
    await sleep(100);
  }
  await shot(win, outDir, 'overview');
  await win.webContents.executeJavaScript('window.__shot.tour(0)');
  await shot(win, outDir, 'tour');
  const backup = path.join(os.tmpdir(), 'tnet-diskcleaner-backup');
  const cleaned = await executeCleanup({
    items: [{ path: fixture.scratch, bytes: 4096, mtime: Date.now() }],
    mode: 'move',
    dest: backup,
    scanRoot: fixture.root,
    approved: true,
    dryRun: false,
    stamp: 'capture',
  }, io());
  const manifest = getManifest();
  manifest.items.push(...cleaned.results);
  saveManifest();
  push();
  await sleep(300);
  await win.webContents.executeJavaScript('window.__shot.view("restore")');
  await shot(win, outDir, 'restore');
  await win.webContents.executeJavaScript('window.__shot.shredder()');
  await shot(win, outDir, 'shredder');
  await win.webContents.executeJavaScript('window.__shot.celebrate()');
  await shot(win, outDir, 'celebrate');
  fs.writeFileSync(path.join(outDir, 'capture-ok.txt'), 'ok\n');
  const { app } = require('electron');
  app.exit(0);
}

module.exports = { runCapture, buildFixture };
