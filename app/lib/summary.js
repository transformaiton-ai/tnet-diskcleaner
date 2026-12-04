'use strict';

const { normalize } = require('./paths');
const { inspect } = require('./blocklist');
const { TYPE_LABELS } = require('./knowledge');
const { safeBundle } = require('./classify');

/**
 * Metadata only. Paths, sizes and labels. Never file contents.
 * This is what the user's own assistant (Claude Code, ChatGPT, Cursor) reads.
 */
function buildSummary(scan) {
  const folders = (scan.folders || []).slice().sort((a, b) => b.bytes - a.bytes).slice(0, 80).map((f) => ({
    path: f.path,
    bytes: f.bytes,
    files: f.files || 0,
    bucket: f.bucket,
    label: f.label,
    owner: f.owner || '',
    kind: f.kind || '',
    blocked: !!f.blocked,
  }));
  const largestFiles = (scan.largest || []).slice(0, 40).map((f) => ({
    path: f.path,
    bytes: f.bytes,
    ext: f.ext || '',
    type: f.type || '',
    ageDays: f.ageDays == null ? null : f.ageDays,
  }));
  const types = {};
  for (const [id, bytes] of Object.entries(scan.types || {})) {
    types[id] = { bytes, label: TYPE_LABELS[id] || id };
  }
  const bundle = safeBundle(scan.folders || []);
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    note: 'Metadata only. Names, sizes and labels. No file contents.',
    root: scan.root,
    drive: scan.drive || null,
    seenBytes: scan.bytes || 0,
    fileCount: scan.fileCount || 0,
    dirCount: scan.dirCount || 0,
    types,
    safeBytes: bundle.bytes,
    safeCount: bundle.count,
    folders,
    largestFiles,
  };
}

function clampReason(s) {
  return String(s || '').replace(/\s+/g, ' ').trim().slice(0, 500);
}

/**
 * Merge assistant notes onto folders.
 * The assistant can be more careful (review or keep).
 * It can call something safe only when the rules already did, or when it was review,
 * confidence is high, and the path is not protected.
 * It can never un-block a protected path.
 */
function applyRecommendations(folders, rec, ctx = {}) {
  const notes = {
    summary: '',
    applied: 0,
    ignored: 0,
  };
  if (!rec || typeof rec !== 'object') return { folders: folders || [], notes };
  notes.summary = clampReason(rec.summary);
  const items = Array.isArray(rec.items) ? rec.items : [];
  const byPath = new Map();
  for (const item of items) {
    if (!item || typeof item.path !== 'string') continue;
    byPath.set(normalize(item.path), item);
  }
  const next = (folders || []).map((folder) => {
    const hit = byPath.get(normalize(folder.path));
    if (!hit) return folder;
    const guard = inspect(folder.path, ctx);
    const wanted = hit.bucket;
    const confidence = Number.isFinite(hit.confidence) ? hit.confidence : 0.5;
    const reason = clampReason(hit.reason);
    if (guard.blocked || folder.blocked) {
      notes.ignored += wanted && wanted !== 'keep' ? 1 : 0;
      return { ...folder, bucket: 'keep', canDelete: false, ai: reason ? { reason, ignored: true } : folder.ai };
    }
    if (!['safe', 'review', 'keep'].includes(wanted)) {
      notes.ignored += 1;
      return reason ? { ...folder, ai: { reason, ignored: true } } : folder;
    }
    let bucket = folder.bucket;
    let accepted = false;
    if (wanted === 'keep' || wanted === 'review') {
      bucket = wanted;
      accepted = true;
    } else if (wanted === 'safe') {
      if (folder.bucket === 'safe') accepted = true;
      else if (folder.bucket === 'review' && confidence >= 0.85 && !guard.rootOnly && !folder.rootOnly) {
        bucket = 'safe';
        accepted = true;
      }
    }
    if (!accepted) notes.ignored += 1;
    else notes.applied += 1;
    const canDelete = bucket !== 'keep' && !guard.blocked && !guard.rootOnly && !folder.rootOnly;
    return {
      ...folder,
      bucket,
      canDelete,
      ai: { reason, ignored: !accepted, confidence },
    };
  });
  return { folders: next, notes };
}

function recommendationsTemplate() {
  return {
    version: 1,
    summary: 'One or two plain sentences about the drive.',
    items: [
      { path: 'C:\\full\\path', bucket: 'review', confidence: 0.9, reason: 'Why, in one sentence.' },
    ],
  };
}

module.exports = { buildSummary, applyRecommendations, recommendationsTemplate, clampReason };
