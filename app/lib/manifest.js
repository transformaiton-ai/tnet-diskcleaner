'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { inspect } = require('./blocklist');
const { relativeTo } = require('./paths');

function emptyManifest() {
  return { version: 1, items: [] };
}

function makeId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function searchManifest(manifest, query) {
  const items = (manifest && manifest.items) || [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return items.slice();
  return items.filter((item) => [item.originalPath, item.backupPath, item.action, item.status, item.note]
    .some((v) => String(v || '').toLowerCase().includes(q)));
}

function plannedBackup(destRoot, originalPath, scanRoot, stamp) {
  let rel = '';
  if (scanRoot && originalPath) {
    const raw = path.relative(scanRoot, originalPath);
    if (raw && !raw.startsWith('..') && !path.isAbsolute(raw)) rel = raw;
  }
  if (!rel) rel = path.basename(originalPath || 'item');
  const safe = rel.replace(/^[a-zA-Z]:/, (m) => m[0]).replace(/[:*?"<>|]/g, '_');
  return path.join(destRoot, 'TNet-DiskCleaner', stamp, safe);
}

function refuse(item, reason) {
  return {
    id: item.id || makeId(),
    at: new Date().toISOString(),
    action: item.action || '',
    originalPath: item.path || item.originalPath,
    bytes: item.bytes || 0,
    mtime: item.mtime || null,
    backupPath: null,
    status: 'refused',
    dryRun: false,
    note: reason,
  };
}

/**
 * Nothing is touched unless approved is true.
 * Dry-run still requires approval, and then it only describes the plan.
 */
async function executeCleanup(request, io) {
  const items = (request && request.items) || [];
  const mode = request && request.mode;
  const approved = !!(request && request.approved);
  const dryRun = !!(request && request.dryRun);
  const scanRoot = request && request.scanRoot;
  const dest = request && request.dest;
  if (!approved) {
    return { ok: false, touched: false, reason: 'approval-required', results: [] };
  }
  if (!['recycle', 'move', 'zip'].includes(mode)) {
    return { ok: false, touched: false, reason: 'bad-mode', results: [] };
  }
  if ((mode === 'move' || mode === 'zip') && !dest) {
    return { ok: false, touched: false, reason: 'backup-folder-required', results: [] };
  }
  const stamp = (request && request.stamp) || new Date().toISOString().replace(/[:.]/g, '-');
  const results = [];
  let touched = false;
  for (const raw of items) {
    const item = {
      path: raw.path || raw.originalPath,
      bytes: Number(raw.bytes) || 0,
      mtime: raw.mtime || null,
    };
    const guard = inspect(item.path, { scanRoot, home: request.home });
    if (!item.path || guard.blocked || guard.rootOnly || !guard.canDelete) {
      results.push(refuse(item, guard.reason || 'This path cannot be deleted.'));
      continue;
    }
    if (scanRoot && relativeTo(scanRoot, item.path) == null) {
      results.push(refuse(item, 'That path is outside the drive you scanned.'));
      continue;
    }
    const backupPath = mode === 'recycle' ? null : plannedBackup(dest, item.path, scanRoot, stamp);
    const record = {
      id: makeId(),
      at: new Date().toISOString(),
      action: mode,
      originalPath: item.path,
      bytes: item.bytes,
      mtime: item.mtime,
      backupPath,
      status: dryRun ? 'dry-run' : 'done',
      dryRun,
      note: dryRun ? 'Practice only. Nothing was moved.' : '',
    };
    if (dryRun) {
      results.push(record);
      continue;
    }
    try {
      if (!io || !io.exists(item.path)) {
        record.status = 'failed';
        record.note = 'Already gone.';
        results.push(record);
        continue;
      }
      if (mode === 'recycle') {
        await io.trash(item.path);
      } else if (mode === 'move') {
        await io.move(item.path, backupPath);
      } else {
        const zipPath = backupPath.endsWith('.zip') ? backupPath : `${backupPath}.zip`;
        await io.zip(item.path, zipPath);
        record.backupPath = zipPath;
      }
      touched = true;
      results.push(record);
    } catch (e) {
      record.status = 'failed';
      record.note = e && e.message ? e.message : 'Could not finish that one.';
      record.backupPath = null;
      results.push(record);
    }
  }
  return { ok: true, touched, dryRun, reason: '', results };
}

async function executeRestore(manifest, request, io) {
  const approved = !!(request && request.approved);
  const dryRun = !!(request && request.dryRun);
  if (!approved) return { ok: false, touched: false, reason: 'approval-required', results: [] };
  const all = (manifest && manifest.items) || [];
  const ids = request && request.ids;
  const chosen = ids === 'all'
    ? all.filter((item) => item.status === 'done')
    : all.filter((item) => ids && ids.includes(item.id));
  const results = [];
  let touched = false;
  for (const item of chosen) {
    if (item.action === 'recycle' || !item.backupPath) {
      results.push({ ...item, status: dryRun ? 'dry-run' : item.status, restore: 'needs-recycle-bin', note: 'This went to the Recycle Bin. Restore it from there.' });
      continue;
    }
    if (item.status === 'restored') {
      results.push({ ...item, restore: 'already', note: 'Already restored.' });
      continue;
    }
    if (item.status !== 'done') {
      results.push({ ...item, restore: 'skipped', note: 'Nothing was moved for this one.' });
      continue;
    }
    if (dryRun) {
      results.push({ ...item, restore: 'dry-run', note: 'Practice only. Nothing was moved.' });
      continue;
    }
    try {
      if (!io.exists(item.backupPath)) {
        results.push({ ...item, restore: 'missing', note: 'The backup is not there anymore.' });
        continue;
      }
      if (io.exists(item.originalPath)) {
        results.push({ ...item, restore: 'blocked', note: 'Something is already at the original path. I left both alone.' });
        continue;
      }
      if (item.action === 'zip' || item.backupPath.endsWith('.zip')) await io.unzip(item.backupPath, item.originalPath);
      else await io.move(item.backupPath, item.originalPath);
      item.status = 'restored';
      item.restoredAt = new Date().toISOString();
      touched = true;
      results.push({ ...item, restore: 'done', note: 'Put back.' });
    } catch (e) {
      results.push({ ...item, restore: 'failed', note: e && e.message ? e.message : 'Could not restore.' });
    }
  }
  return { ok: true, touched, dryRun, reason: '', results };
}

function nodeIo(fsMod = fs, extra = {}) {
  return {
    exists: (p) => fsMod.existsSync(p),
    trash: extra.trash || ((p) => { throw new Error(`No Recycle Bin here: ${p}`); }),
    move(from, to) {
      fsMod.mkdirSync(path.dirname(to), { recursive: true });
      try {
        fsMod.renameSync(from, to);
      } catch (e) {
        if (e && (e.code === 'EXDEV' || e.code === 'EPERM')) {
          fsMod.cpSync(from, to, { recursive: true });
          fsMod.rmSync(from, { recursive: true, force: true });
        } else throw e;
      }
    },
    zip(from, destZip) {
      const dest = destZip.endsWith('.zip') ? destZip : `${destZip}.zip`;
      fsMod.mkdirSync(path.dirname(dest), { recursive: true });
      const parent = path.dirname(from);
      const base = path.basename(from);
      execFileSync('tar', ['-a', '-cf', dest, '-C', parent, base], { stdio: 'ignore' });
      if (!fsMod.existsSync(dest) || fsMod.statSync(dest).size <= 0) throw new Error('Backup zip was empty.');
      fsMod.rmSync(from, { recursive: true, force: true });
    },
    unzip(zipPath, originalPath) {
      const parent = path.dirname(originalPath);
      fsMod.mkdirSync(parent, { recursive: true });
      execFileSync('tar', ['-xf', zipPath, '-C', parent], { stdio: 'ignore' });
      if (!fsMod.existsSync(originalPath)) throw new Error('Restore did not put the item back.');
    },
  };
}

module.exports = {
  emptyManifest, makeId, searchManifest, plannedBackup, executeCleanup, executeRestore, nodeIo,
};
