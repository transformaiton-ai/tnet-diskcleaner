'use strict';

const {
  app, BrowserWindow, ipcMain, dialog, shell, clipboard, Menu, screen,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { scan } = require('./scanner');
const { safeBundle } = require('./lib/classify');
const { buildSummary, applyRecommendations } = require('./lib/summary');
const { driveAdvice } = require('./lib/advice');
const { emptyManifest, executeCleanup, executeRestore, nodeIo } = require('./lib/manifest');
const { listDrives, defaultDriveId, mediaType, systemFileSizes, loadInstalledApps, driveLetter } = require('./lib/system');

const tnet = require('./tnet').init({
  id: 'tnet-diskcleaner',
  name: 'TNet Disk Cleaner',
  description: 'See what is using a drive, clean safe caches, and restore anything',
  icon: { ico: path.join(__dirname, 'build', 'icon.ico'), png: path.join(__dirname, 'build', 'icon.png') },
});

const captureDir = (() => {
  const i = process.argv.indexOf('--capture');
  return i >= 0 ? process.argv[i + 1] : '';
})();

if (!tnet.uninstalling && !captureDir && !app.requestSingleInstanceLock()) app.quit();

let win = null;
let settings = { dryRun: false, bounds: null };
let manifest = emptyManifest();
let drives = [];
let driveId = '';
let apps = [];
let scanning = false;
let progress = null;
let scanResult = null;
let advice = null;
let recs = null;
let aiNotes = { summary: '', applied: 0, ignored: 0 };
let lastClean = null;
let scanToken = 0;
const signal = { cancelled: false };
let watcher = null;

function aiDir() {
  const dir = path.join(app.getPath('userData'), 'ai');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function summaryPath() { return path.join(aiDir(), 'scan-summary.json'); }
function recsPath() { return path.join(aiDir(), 'recommendations.json'); }

function loadSettings() {
  try {
    const raw = fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8');
    settings = { ...settings, ...JSON.parse(raw) };
  } catch { /* first run */ }
}
function saveSettings() {
  try { fs.writeFileSync(path.join(app.getPath('userData'), 'settings.json'), JSON.stringify(settings)); } catch { /* ignore */ }
}
function loadManifest() {
  try {
    const raw = fs.readFileSync(path.join(app.getPath('userData'), 'manifest.json'), 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    if (parsed && parsed.version === 1 && Array.isArray(parsed.items)) manifest = parsed;
  } catch { manifest = emptyManifest(); }
}
function saveManifest() {
  try {
    const file = path.join(app.getPath('userData'), 'manifest.json');
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2));
    fs.renameSync(tmp, file);
  } catch { /* ignore */ }
}

function reclassify() {
  if (!scanResult || !scanResult.baseFolders) return;
  const applied = applyRecommendations(scanResult.baseFolders, recs, { scanRoot: scanResult.root, home: os.homedir() });
  scanResult.folders = applied.folders;
  scanResult.bundle = safeBundle(applied.folders);
  aiNotes = applied.notes;
}

function readRecs() {
  try {
    const raw = fs.readFileSync(recsPath(), 'utf8');
    if (raw.length > 2_000_000) return;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== 1) return;
    recs = parsed;
    reclassify();
    push();
  } catch { /* not written yet */ }
}

function watchRecs() {
  try {
    if (watcher) watcher.close();
    watcher = fs.watch(aiDir(), { persistent: false }, (_e, name) => {
      if (name === 'recommendations.json') readRecs();
    });
  } catch { /* the folder is still usable without a watch */ }
}

function publishSummary() {
  if (!scanResult) return null;
  const summary = buildSummary(scanResult);
  fs.writeFileSync(summaryPath(), JSON.stringify(summary, null, 2));
  return summary;
}

function snapshot() {
  return {
    drives,
    driveId,
    dryRun: !!settings.dryRun,
    scanning,
    progress,
    scan: scanResult,
    manifest,
    advice,
    ai: {
      summaryPath: summaryPath(),
      recommendationsPath: recsPath(),
      notes: aiNotes,
      hasNotes: !!(recs && (aiNotes.summary || aiNotes.applied)),
    },
    lastClean,
    helpUrl: tnet.helpUrl,
    platform: process.platform,
  };
}

let pushTimer = null;
function push() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    if (win && !win.isDestroyed()) win.webContents.send('state', snapshot());
  }, 80);
}

function io() {
  const base = nodeIo(fs, {
    trash: (p) => shell.trashItem(p),
  });
  return base;
}

async function refreshDrives() {
  try { drives = await listDrives(); } catch { drives = []; }
  if (!driveId) driveId = defaultDriveId(drives);
  if (drives.length && !drives.some((d) => d.id === driveId)) driveId = drives[0].id;
}

async function refreshAdvice() {
  const sizes = systemFileSizes(driveId);
  let media = 'unknown';
  try { media = await mediaType(driveId); } catch { media = 'unknown'; }
  advice = driveAdvice({ media, ...sizes });
  push();
}

async function startScan(id, extra = {}) {
  if (scanning) return;
  if (extra.apps) apps = extra.apps;
  if (extra.drive) drives = [extra.drive, ...drives.filter((d) => d.id !== extra.drive.id)];
  const target = id || driveId;
  if (!target) return;
  driveId = target;
  scanning = true;
  progress = { files: 0, dirs: 0, bytes: 0, errors: 0, current: '', percent: 0 };
  signal.cancelled = false;
  const token = ++scanToken;
  push();
  const drive = drives.find((d) => d.id === target);
  const used = drive && drive.total ? Math.max(0, drive.total - drive.free) : 0;
  try {
    if (!apps.length && process.platform === 'win32') {
      apps = await loadInstalledApps();
    }
    const result = await scan(target, {
      apps,
      home: os.homedir(),
      driveBytes: used,
      signal,
      onProgress: (p) => {
        if (token !== scanToken) return;
        progress = p;
        push();
      },
    });
    if (token !== scanToken) return;
    result.baseFolders = result.folders.map((f) => ({ ...f }));
    scanResult = result;
    reclassify();
    try { publishSummary(); } catch { /* still show the scan */ }
    progress = { ...progress, percent: 100, bytes: result.bytes, files: result.fileCount };
  } catch (e) {
    if (token === scanToken) scanResult = { error: e.message || 'The scan stopped.', root: target };
  } finally {
    if (token === scanToken) scanning = false;
    push();
  }
}

function createWindow() {
  const b = settings.bounds;
  const wa = screen.getPrimaryDisplay().workArea;
  const bounds = b && b.width > 400 ? b : {
    width: Math.min(1240, wa.width - 40),
    height: Math.min(820, wa.height - 40),
    x: wa.x + Math.max(20, Math.round((wa.width - 1240) / 2)),
    y: wa.y + Math.max(16, Math.round((wa.height - 820) / 2)),
  };
  win = new BrowserWindow({
    ...bounds,
    minWidth: 960,
    minHeight: 640,
    frame: false,
    backgroundColor: '#070c17',
    show: false,
    title: tnet.name,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  tnet.guardWindow(win);
  const query = captureDir ? { capture: '1' } : {};
  win.loadFile(path.join(__dirname, 'web', 'index.html'), { query });
  win.once('ready-to-show', () => win.show());
  const saveBounds = () => {
    if (!win || win.isDestroyed() || win.isMinimized()) return;
    settings.bounds = win.getBounds();
    saveSettings();
  };
  win.on('move', saveBounds);
  win.on('resize', saveBounds);
  win.on('closed', () => { win = null; });
}

function assistantPrompt() {
  return [
    'Analyze my TNet Disk Cleaner scan.',
    `The metadata summary is at: ${summaryPath()}`,
    'Follow AGENTS.md in github.com/transformaiton-ai/tnet-diskcleaner.',
    `Write recommendations.json to: ${recsPath()}`,
    'Do not open the files named in the summary, and do not include file contents.',
  ].join(' ');
}

ipcMain.on('ready', () => push());
ipcMain.on('win-minimize', () => win && win.minimize());
ipcMain.on('win-close', () => win && win.close());

ipcMain.handle('scan', (_e, id) => { startScan(id); return true; });
ipcMain.handle('cancel', () => { signal.cancelled = true; scanToken += 1; scanning = false; push(); return true; });
ipcMain.handle('dry-run', (_e, on) => { settings.dryRun = !!on; saveSettings(); push(); return settings.dryRun; });
ipcMain.handle('pick-folder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return '';
  return r.filePaths[0];
});
function pathInside(root, target) {
  if (!root || !target) return false;
  const rel = path.relative(root, target);
  return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

ipcMain.handle('show-item', (_e, target) => {
  if (typeof target !== 'string' || !target) return false;
  const allowed = (scanResult && pathInside(scanResult.root, target))
    || manifest.items.some((item) => item.backupPath && pathInside(item.backupPath, target));
  if (!allowed || !fs.existsSync(target)) return false;
  shell.showItemInFolder(target);
  return true;
});
ipcMain.handle('ai-export', () => {
  const summary = publishSummary();
  const prompt = assistantPrompt();
  if (summary) clipboard.writeText(prompt);
  push();
  return { ok: !!summary, summaryPath: summaryPath(), recommendationsPath: recsPath(), prompt };
});
ipcMain.handle('clean', guarded(async (_e, body) => {
  const req = body || {};
  const result = await executeCleanup({
    items: Array.isArray(req.items) ? req.items : [],
    mode: req.mode,
    dest: req.dest,
    approved: !!req.approved,
    dryRun: !!(req.dryRun || settings.dryRun),
    scanRoot: scanResult && scanResult.root,
    home: os.homedir(),
  }, io());
  if (result.results && result.results.length) {
    manifest.items.push(...result.results);
    saveManifest();
  }
  const done = (result.results || []).filter((r) => r.status === 'done');
  lastClean = {
    ok: result.ok,
    dryRun: !!result.dryRun || !!settings.dryRun,
    touched: !!result.touched,
    reason: result.reason || '',
    bytes: done.reduce((s, r) => s + (r.bytes || 0), 0),
    count: done.length,
    planned: (result.results || []).filter((r) => r.status === 'dry-run').reduce((s, r) => s + (r.bytes || 0), 0),
    mode: req.mode,
  };
  push();
  return lastClean;
}));
ipcMain.handle('restore', guarded(async (_e, body) => {
  const req = body || {};
  const result = await executeRestore(manifest, {
    ids: req.ids,
    approved: !!req.approved,
    dryRun: !!(req.dryRun || settings.dryRun),
  }, io());
  if (result.touched) saveManifest();
  else if ((result.results || []).some((r) => r.status === 'restored')) saveManifest();
  push();
  return result;
}));
ipcMain.handle('optimize', async (_e, body) => {
  const req = body || {};
  if (!req.approved) return { ok: false, reason: 'approval-required' };
  if (process.platform !== 'win32') {
    return { ok: false, reason: 'That one is a Windows setting. This computer does not have it.' };
  }
  if (req.kind === 'sense') {
    await shell.openExternal('ms-settings:storagepolicies');
    return { ok: true, opened: 'Storage Sense' };
  }
  const child = spawn('dfrgui.exe', [], { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
  return { ok: true, opened: 'Optimize Drives', drive: driveLetter(driveId) };
});

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

if (!tnet.uninstalling) {
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    loadSettings();
    loadManifest();
    tnet.ensureShortcut();
    await refreshDrives();
    refreshAdvice();
    watchRecs();
    readRecs();
    createWindow();
    if (captureDir) {
      const { runCapture } = require('./capture');
      win.webContents.once('did-finish-load', () => {
        runCapture({
          win, outDir: captureDir, startScan, push, getManifest: () => manifest, saveManifest, executeCleanup, io,
        }).catch((e) => {
          try { fs.writeFileSync(path.join(captureDir, 'capture-error.txt'), String(e && e.stack || e)); } catch { /* ignore */ }
          app.exit(1);
        });
      });
    }
  });
}

app.on('window-all-closed', () => app.quit());

let pendingWrites = 0;
function guarded(fn) { return async (...args) => { pendingWrites++; try { return await fn(...args); } finally { pendingWrites--; } }; }

require('./updater.cjs').install(() => win, () => scanning || pendingWrites > 0)
