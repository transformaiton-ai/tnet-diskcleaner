'use strict';

const TYPE_LABELS = {
  video: 'Video',
  images: 'Images',
  installers: 'Installers',
  archives: 'Archives',
  vms: 'VMs and disk images',
  'dev-cache': 'Dev caches',
  'ai-cache': 'AI tool caches',
  'browser-cache': 'Browser caches',
  system: 'System',
  other: 'Everything else',
};
const TYPE_ORDER = ['vms', 'video', 'dev-cache', 'ai-cache', 'browser-cache', 'images', 'installers', 'archives', 'system', 'other'];

const main = document.getElementById('main');
const modal = document.getElementById('modal');
const scene = document.getElementById('scene');
const banner = document.getElementById('banner');
const driveEl = document.getElementById('drive');
const btnScan = document.getElementById('btnScan');
const btnPractice = document.getElementById('btnPractice');

let model = null;
const ui = { view: 'overview', mode: 'sunburst', drill: null, tour: 0, query: '', hover: null };

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) n = 0;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  if (i === 0) return `${Math.round(v)} ${units[i]}`;
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return `${v.toFixed(digits)} ${units[i]}`;
}
function base(p) {
  const s = String(p || '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return i >= 0 ? s.slice(i + 1) : s;
}
function insidePath(parent, child) {
  if (!parent || !child || child === parent) return false;
  const rest = child.slice(parent.length);
  return (child.startsWith(parent) && (rest.startsWith('/') || rest.startsWith('\\')));
}

function scanReady() {
  return model && model.scan && model.scan.tree && !model.scan.error;
}

function findNode(node, target) {
  if (!node) return null;
  if (node.path === target) return node;
  for (const child of node.children || []) {
    const hit = findNode(child, target);
    if (hit) return hit;
  }
  return null;
}

function currentNode() {
  if (!scanReady()) return null;
  if (!ui.drill) return model.scan.tree;
  return findNode(model.scan.tree, ui.drill) || model.scan.tree;
}

function tourItems() {
  if (!scanReady()) return [];
  const folders = model.scan.folders.filter((f) => f.bytes >= 1024 * 1024 && !f.rootOnly && !f.blocked && f.ruleId && f.ruleId !== 'blocklist');
  const items = folders.map((f) => ({ ...f, isFile: false }));
  for (const file of model.scan.largest || []) {
    if (!file.canDelete || file.bytes < 50 * 1024 * 1024) continue;
    if (items.some((folder) => !folder.isFile && insidePath(folder.path, file.path))) continue;
    items.push({ ...file, name: base(file.path), isFile: true, files: 1 });
  }
  items.sort((a, b) => b.bytes - a.bytes);
  return items.slice(0, 24);
}

function paintChrome() {
  if (!model) return;
  const ids = model.drives.map((d) => d.id).join('|');
  if (driveEl.dataset.ids !== ids) {
    driveEl.dataset.ids = ids;
    driveEl.innerHTML = model.drives.map((d) => `<option value="${esc(d.id)}">${esc(d.label)}</option>`).join('');
  }
  if (model.driveId && driveEl.value !== model.driveId) driveEl.value = model.driveId;
  btnScan.textContent = model.scanning ? 'Stop' : 'Scan';
  btnPractice.classList.toggle('on', !!model.dryRun);
  btnPractice.setAttribute('aria-pressed', model.dryRun ? 'true' : 'false');
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === ui.view));
  if (model.dryRun) {
    banner.hidden = false;
    banner.textContent = 'Practice mode is on. ALO will show every step and will not move or delete anything.';
  } else if (model.ai && model.ai.hasNotes && model.ai.notes && model.ai.notes.summary) {
    banner.hidden = false;
    banner.textContent = model.ai.notes.summary;
  } else {
    banner.hidden = true;
  }
}

function render() {
  paintChrome();
  if (ui.view === 'tour') main.innerHTML = tourHtml();
  else if (ui.view === 'restore') main.innerHTML = restoreHtml();
  else main.innerHTML = overviewHtml();
  if (ui.view === 'overview' && scanReady() && !model.scanning) drawViz();
}

function overviewHtml() {
  if (model.scanning) return progressHtml();
  if (!scanReady()) return heroHtml();
  const scan = model.scan;
  const drive = scan.drive || model.drives.find((d) => d.id === model.driveId) || null;
  const used = drive && drive.used != null ? drive.used : (drive && drive.total ? drive.total - drive.free : 0);
  const free = drive ? drive.free || 0 : 0;
  const total = used + free;
  const usedPct = total > 0 ? Math.max(2, Math.round((used / total) * 100)) : 0;
  const bundle = scan.bundle || { bytes: 0, count: 0, folders: [] };
  const top = (scan.tree.children || []).filter((c) => !c.rollup).sort((a, b) => b.bytes - a.bytes)[0];
  const line = bundle.bytes > 0
    ? `Definitely safe is ${formatBytes(bundle.bytes)}. The biggest thing I can see is ${top ? top.name : 'this drive'}.`
    : `The biggest thing I can see is ${top ? top.name : 'this drive'}. I will not touch Windows or Program Files.`;
  return `
    <div class="grid">
      <section class="card chart-card">
        <h2>What’s using space
          <span class="viz-toggle">
            <button type="button" data-act="viz" data-mode="sunburst" class="${ui.mode === 'sunburst' ? 'on' : ''}">Sunburst</button>
            <button type="button" data-act="viz" data-mode="treemap" class="${ui.mode === 'treemap' ? 'on' : ''}">Treemap</button>
            ${ui.drill ? '<button type="button" class="back" data-act="up">Back</button>' : ''}
          </span>
        </h2>
        <div class="chart-wrap">
          <div>
            ${ui.mode === 'sunburst' ? '<svg class="sun" id="sun" role="img" aria-label="Folders by size"></svg>' : '<div class="treemap" id="tree"></div>'}
            <div class="center-label" id="hoverline"><b>${esc(base(currentNode().path) || 'Drive')}</b><span>${esc(formatBytes(currentNode().bytes || 0))}</span></div>
          </div>
          <div class="legend" id="legend"></div>
        </div>
        <div class="coach"><img src="assets/alo.png" alt="ALO"><div class="bubble">${esc(line)}</div></div>
      </section>
      <section class="card safe">
        <h2>Definitely safe</h2>
        <strong>${esc(formatBytes(bundle.bytes))}</strong>
        <p>${bundle.count ? `${bundle.count} cache ${bundle.count === 1 ? 'folder' : 'folders'} that apps rebuild. Nothing else is in this pile.` : 'No regenerating cache stood out on this scan.'}</p>
        <div class="row-actions">
          <button class="btn" type="button" data-act="safe" ${bundle.count ? '' : 'disabled'}>Clean these</button>
        </div>
      </section>
      <section class="card">
        <h2>This drive</h2>
        <div class="used" title="Used and free"><i style="flex:${Math.max(usedPct, 1)}"></i><b style="flex:${Math.max(100 - usedPct, 1)}"></b></div>
        <div class="meter-key"><span>Used ${esc(formatBytes(used))}</span><span>Free ${esc(formatBytes(free))}</span></div>
        <p class="muted">I could read ${esc(formatBytes(scan.bytes))} in ${scan.fileCount.toLocaleString()} files.${scan.errors ? ` ${scan.errors.toLocaleString()} folders were locked.` : ''}</p>
        ${adviceHtml()}
      </section>
      <section class="card">
        <h2>By type</h2>
        <div class="types">${typeRows(scan)}</div>
      </section>
      <section class="card">
        <h2>Largest files</h2>
        <div class="files">${fileRows(scan)}</div>
      </section>
      <section class="card">
        <h2>Smarter notes</h2>
        <p class="muted">Your own assistant can read a summary of names and sizes, never the files, and write notes back. ALO picks them up here.</p>
        <button class="btn ghost" type="button" data-act="ai">Ask your assistant</button>
        ${model.ai && model.ai.hasNotes ? `<p class="muted">Notes applied: ${model.ai.notes.applied}. Left alone: ${model.ai.notes.ignored}.</p>` : ''}
      </section>
    </div>`;
}

function heroHtml() {
  const err = model.scan && model.scan.error;
  return `
    <section class="hero">
      <img class="mascot" src="assets/alo-full.png" alt="ALO, a friendly robot">
      <h1>${err ? 'I could not finish that look' : 'Let’s see what’s full'}</h1>
      <p class="lead">${err ? esc(err) : 'Pick a drive and I’ll map it with you. I only look at names and sizes. I never open your files, and nothing moves until you say so.'}</p>
      <button class="big-scan" type="button" data-act="scan">Scan this drive</button>
    </section>`;
}

function progressHtml() {
  const p = model.progress || { files: 0, bytes: 0, percent: null, current: '' };
  const known = Number.isFinite(p.percent);
  return `
    <section class="progress-card">
      <img class="mascot" src="assets/alo-full.png" alt="ALO looking through folders">
      <h1>${known ? `${p.percent}%` : 'Looking…'}</h1>
      <p class="lead">I’m walking the folders now. Names and sizes only.</p>
      <div class="meter ${known ? '' : 'ind'}"><i style="width:${known ? p.percent : 40}%"></i></div>
      <div class="meter-key"><span>${(p.files || 0).toLocaleString()} files</span><span>${esc(formatBytes(p.bytes || 0))} seen</span></div>
      <div class="path-line"><b>${esc(base(p.current) || 'Starting')}</b></div>
    </section>`;
}

function adviceHtml() {
  const a = model.advice;
  if (!a) return '';
  const kind = a.media === 'ssd' ? 'SSD' : a.media === 'hdd' ? 'Hard disk' : 'Drive';
  return `
    <p><span class="badge keep">${esc(kind)}</span></p>
    <div class="advice">
      <p>${esc(a.optimize)}</p>
      <p>${esc(a.storageSense)}</p>
      <p>${esc(a.hiberfil)}</p>
      <p>${esc(a.pagefile)}</p>
      <div class="row-actions">
        <button class="btn ghost" type="button" data-act="opt" data-kind="drives">Optimize Drives</button>
        <button class="btn ghost" type="button" data-act="opt" data-kind="sense">Storage Sense</button>
      </div>
    </div>`;
}

function typeRows(scan) {
  const entries = TYPE_ORDER.map((id) => ({ id, bytes: (scan.types && scan.types[id]) || 0 })).filter((e) => e.bytes > 0);
  const max = entries.reduce((m, e) => Math.max(m, e.bytes), 1);
  if (!entries.length) return '<p class="muted">No files yet.</p>';
  return entries.map((e) => `
    <div class="type">
      <i class="swatch" style="background:${DiskViz.VIZ_COLORS[e.id] || '#46e3a0'}"></i>
      <div><div>${esc(TYPE_LABELS[e.id] || e.id)}</div><div class="bar"><i style="width:${Math.max(4, Math.round((e.bytes / max) * 100))}%;background:${DiskViz.VIZ_COLORS[e.id] || '#46e3a0'}"></i></div></div>
      <span>${esc(formatBytes(e.bytes))}</span>
    </div>`).join('');
}

function fileRows(scan) {
  const files = (scan.largest || []).slice(0, 6);
  if (!files.length) return '<p class="muted">No large files.</p>';
  return files.map((f) => `
    <button class="file" type="button" data-act="show" data-path="${esc(f.path)}">
      <span><b>${esc(base(f.path))}</b><span class="muted">${esc(f.label || TYPE_LABELS[f.type] || '')}</span></span>
      <span>${esc(formatBytes(f.bytes))}</span>
    </button>`).join('');
}

function tourHtml() {
  const items = tourItems();
  if (!items.length) {
    return `<section class="hero"><img class="mascot" src="assets/alo.png" alt=""><h1>Scan a drive first</h1><p class="lead">Then I’ll walk you through the big folders, one card at a time.</p></section>`;
  }
  ui.tour = Math.max(0, Math.min(ui.tour, items.length - 1));
  const item = items[ui.tour];
  const badge = item.bucket || 'keep';
  return `
    <article class="tour">
      <div class="alo-wrap">
        <img src="assets/alo-full.png" alt="ALO">
      </div>
      <div>
        <div class="countline">${ui.tour + 1} of ${items.length}</div>
        <div class="kicker">${esc(item.owner || 'Folder')}</div>
        <h2>${esc(item.label && item.label !== 'Folder' ? item.label : (item.name || 'Folder'))}</h2>
        <p class="path">${esc(item.path)}</p>
        <span class="badge ${esc(badge)}">${esc(badge)}</span>
        <p class="blurb">${esc(item.ai && item.ai.reason ? item.ai.reason : item.blurb)}</p>
        <p class="muted">${esc(formatBytes(item.bytes))}${item.files ? ` · ${item.files.toLocaleString()} files` : ''}</p>
        <div class="tour-actions">
          <button class="btn" type="button" data-act="keep">Keep</button>
          <button class="btn danger" type="button" data-act="delete" ${item.canDelete ? '' : 'disabled'}>Delete</button>
          <button class="btn gold" type="button" data-act="backup" ${item.canDelete ? '' : 'disabled'}>Back up then remove</button>
        </div>
      </div>
    </article>`;
}

function restoreHtml() {
  const items = (model.manifest && model.manifest.items) || [];
  const q = ui.query.trim().toLowerCase();
  const shown = q ? items.filter((item) => `${item.originalPath} ${item.backupPath} ${item.action} ${item.status}`.toLowerCase().includes(q)) : items;
  const rows = shown.slice().reverse().map((item) => `
    <div class="item">
      <div>
        <b>${esc(base(item.originalPath))}</b>
        <div class="meta">${esc(item.action)} · ${esc(item.status)} · ${esc(formatBytes(item.bytes || 0))}${item.dryRun ? ' · practice' : ''}</div>
        <div class="meta">${esc(item.originalPath)}</div>
        ${item.backupPath ? `<div class="meta">Backup: ${esc(item.backupPath)}</div>` : ''}
        ${item.note ? `<div class="meta">${esc(item.note)}</div>` : ''}
      </div>
      <button class="btn ghost" type="button" data-act="restore-one" data-id="${esc(item.id)}" ${item.status === 'done' && item.backupPath && !item.dryRun ? '' : 'disabled'}>Restore</button>
    </div>`).join('');
  return `
    <section class="card">
      <h2>Restore</h2>
      <div class="restore-head">
        <input id="find" placeholder="Search the list" value="${esc(ui.query)}" aria-label="Search the restore list">
        <button class="btn" type="button" data-act="restore-all">Restore everything</button>
      </div>
      ${rows || '<p class="muted">Nothing has been moved yet. When you clean, every item is written here with its original path, size, date and backup location.</p>'}
    </section>`;
}

function drawViz() {
  const node = currentNode();
  if (!node) return;
  const handlers = {
    hover(item) {
      const line = document.getElementById('hoverline');
      if (!line) return;
      const shown = item || node;
      line.innerHTML = `<b>${esc(shown.name || base(shown.path) || 'Drive')}</b><span>${esc(formatBytes(shown.bytes || 0))}${shown.label ? ` · ${esc(shown.label)}` : ''}</span>`;
    },
    pick(item) {
      if (!item || item.rollup || !(item.children && item.children.length)) return;
      ui.drill = item.path;
      render();
    },
    size: formatBytes,
  };
  if (ui.mode === 'sunburst') {
    const svg = document.getElementById('sun');
    if (svg) DiskViz.renderSunburst(svg, node, handlers);
  } else {
    const host = document.getElementById('tree');
    if (host) DiskViz.renderTreemap(host, node, handlers);
  }
  const legend = document.getElementById('legend');
  if (!legend) return;
  const kids = (node.children || []).filter((c) => c.bytes > 0 && !c.rollup).slice(0, 8);
  legend.innerHTML = kids.map((kid) => `
    <button type="button" data-act="drill" data-path="${esc(kid.path)}">
      <i class="swatch" style="background:${DiskViz.vizColor(kid)}"></i>
      <span><b>${esc(kid.name)}</b><span>${esc(formatBytes(kid.bytes))}</span></span>
    </button>`).join('');
}

function ask(opts) {
  modal.hidden = false;
  modal.innerHTML = `
    <div class="dialog" role="dialog" aria-modal="true">
      <h3>${esc(opts.title)}</h3>
      <p>${esc(opts.body)}</p>
      <div class="row-actions">
        <button class="btn ghost" type="button" data-choice="no">${esc(opts.no || 'Cancel')}</button>
        ${opts.alt ? `<button class="btn ghost" type="button" data-choice="alt">${esc(opts.alt)}</button>` : ''}
        <button class="btn" type="button" data-choice="yes">${esc(opts.yes || 'Yes')}</button>
      </div>
    </div>`;
  return new Promise((resolve) => {
    modal.onclick = (e) => {
      const choice = e.target.closest('[data-choice]');
      if (!choice) return;
      modal.hidden = true;
      modal.onclick = null;
      resolve(choice.dataset.choice);
    };
  });
}

function showScene(kind, data) {
  scene.hidden = false;
  scene.classList.toggle('mid', !!(data && data.freeze));
  if (kind === 'shred') {
    scene.innerHTML = `
      <div class="stage" aria-hidden="true">
        <img class="walker" src="assets/alo.png" alt="">
        <i class="paper p1"></i><i class="paper p2"></i><i class="paper p3"></i>
        <div class="bin"><div class="lid"></div><div class="can"></div></div>
      </div>`;
    return;
  }
  const bytes = data && (data.dry ? data.planned : data.bytes) || 0;
  const title = data && data.dry ? `Practice: that would free ${formatBytes(bytes)}` : `You freed ${formatBytes(bytes)}`;
  const text = data && data.dry
    ? 'Nothing moved. Turn Practice off when you want ALO to do it for real.'
    : (data && data.mode === 'recycle'
      ? 'ALO carried it to the Recycle Bin. You can put it back from there.'
      : 'ALO moved it to the backup you picked. Restore can bring it back.');
  const bits = ['#5ce8ff', '#ffc65c', '#ff5b78', '#46e3a0', '#c084fc', '#3b86f0'];
  const confetti = Array.from({ length: 18 }, (_, i) => `<i style="left:${(i * 17) % 100}%;background:${bits[i % bits.length]};animation-delay:${(i % 6) * 0.12}s"></i>`).join('');
  scene.innerHTML = `
    <div class="yay">
      <div class="confetti">${confetti}</div>
      <img src="assets/alo-full.png" alt="ALO celebrating">
      <h2>${esc(title)}</h2>
      <p>${esc(text)}</p>
      <button class="btn" type="button" data-act="close-scene">Nice</button>
    </div>`;
}

async function playClean(result) {
  if (!result || result.reason === 'approval-required') return;
  if (result.dryRun || !result.touched) {
    showScene('yay', { dry: true, planned: result.planned || result.bytes, mode: result.mode });
    return;
  }
  showScene('shred', { freeze: false });
  await new Promise((r) => setTimeout(r, 2600));
  showScene('yay', { dry: false, bytes: result.bytes, mode: result.mode });
}

async function cleanItems(items, mode, dest) {
  const choice = await ask({
    title: mode === 'recycle' ? 'Move these to the Recycle Bin?' : 'Back these up, then remove them?',
    body: model.dryRun
      ? `Practice mode is on. I will list ${formatBytes(items.reduce((s, i) => s + (i.bytes || 0), 0))} and I will not touch the files.`
      : (mode === 'recycle'
        ? `This sends ${formatBytes(items.reduce((s, i) => s + (i.bytes || 0), 0))} to the Recycle Bin. I do not shred anything for good.`
        : `I’ll move them into ${dest} and write each one on the Restore list.`),
    yes: model.dryRun ? 'Show the practice' : (mode === 'recycle' ? 'Recycle Bin' : 'Back up'),
    no: 'Cancel',
  });
  if (choice !== 'yes') return null;
  return disk.clean({ approved: true, dryRun: !!model.dryRun, mode, dest: dest || '', items });
}

document.getElementById('btnScan').onclick = () => {
  if (model && model.scanning) disk.cancel();
  else disk.scan(driveEl.value);
};
document.getElementById('btnPractice').onclick = () => disk.setDryRun(!(model && model.dryRun));
document.getElementById('btnMin').onclick = () => disk.minimize();
document.getElementById('btnClose').onclick = () => disk.close();
document.body.addEventListener('click', async (e) => {
  const tab = e.target.closest('.tabs button');
  if (tab) { ui.view = tab.dataset.view; render(); return; }
  const btn = e.target.closest('[data-act]');
  if (!btn || !model) return;
  const act = btn.dataset.act;
  if (act === 'scan') disk.scan(driveEl.value);
  if (act === 'viz') { ui.mode = btn.dataset.mode; render(); }
  if (act === 'up') {
    const node = currentNode();
    ui.drill = node && node.path !== model.scan.root ? parentOf(node.path) : null;
    if (ui.drill === model.scan.root) ui.drill = null;
    render();
  }
  if (act === 'drill') { ui.drill = btn.dataset.path; render(); }
  if (act === 'show') disk.showItem(btn.dataset.path);
  if (act === 'close-scene') { scene.hidden = true; scene.innerHTML = ''; }
  if (act === 'keep') { ui.tour += 1; const n = tourItems().length; if (ui.tour >= n) ui.tour = 0; render(); }
  if (act === 'ai') {
    const info = await disk.askAi();
    if (!info || !info.ok) return;
    await ask({
      title: 'Ask your assistant',
      body: `I copied a note to the clipboard and saved names and sizes to ${info.summaryPath}. Tell Claude Code or ChatGPT: Analyze my TNet Disk Cleaner scan. They write notes to ${info.recommendationsPath}. I never send file contents.`,
      yes: 'Got it',
      no: 'Close',
    });
  }
  if (act === 'safe') {
    const folders = (model.scan.bundle && model.scan.bundle.folders) || [];
    if (!folders.length) return;
    const items = folders.map((f) => ({ path: f.path, bytes: f.bytes, mtime: f.mtime || null }));
    let mode = 'recycle';
    let dest = '';
    if (!model.dryRun) {
      const how = await ask({
        title: `Clean ${formatBytes(model.scan.bundle.bytes)}?`,
        body: 'These are caches and temporary files. Apps build them again. Pick the Recycle Bin, or back them up first.',
        yes: 'Recycle Bin',
        alt: 'Back up first',
        no: 'Cancel',
      });
      if (how === 'no') return;
      if (how === 'alt') {
        dest = await disk.pickFolder();
        if (!dest) return;
        mode = 'move';
      }
    }
    const result = await cleanItems(items, mode, dest);
    if (result) await playClean(result);
  }
  if (act === 'delete' || act === 'backup') {
    const item = tourItems()[ui.tour];
    if (!item || !item.canDelete) return;
    let dest = '';
    if (act === 'backup') {
      dest = await disk.pickFolder();
      if (!dest) return;
    }
    const result = await cleanItems([{ path: item.path, bytes: item.bytes, mtime: item.mtime || null }], act === 'delete' ? 'recycle' : 'move', dest);
    if (result) {
      ui.tour += 1;
      render();
      await playClean(result);
    }
  }
  if (act === 'opt') {
    const kind = btn.dataset.kind;
    const text = kind === 'sense'
      ? (model.advice ? model.advice.storageSense : 'Open Storage Sense?')
      : (model.advice ? model.advice.optimize : 'Open Optimize Drives?');
    const choice = await ask({
      title: kind === 'sense' ? 'Open Storage Sense?' : 'Open Optimize Drives?',
      body: `${text} I only open Windows’ own screen after you say so. I do not change the drive myself.`,
      yes: 'Open it',
      no: 'Not now',
    });
    if (choice !== 'yes') return;
    const res = await disk.optimize({ kind, approved: true });
    if (res && !res.ok && res.reason && res.reason !== 'approval-required') {
      await ask({ title: 'Not on this computer', body: res.reason, yes: 'OK', no: 'Close' });
    }
  }
  if (act === 'restore-one' || act === 'restore-all') {
    const ids = act === 'restore-all' ? 'all' : [btn.dataset.id];
    const choice = await ask({
      title: act === 'restore-all' ? 'Put everything back?' : 'Put this one back?',
      body: model.dryRun
        ? 'Practice mode is on, so I will not move the backup.'
        : 'I move the backup back to its original path. If something is already there, I leave both alone.',
      yes: 'Restore',
      no: 'Cancel',
    });
    if (choice !== 'yes') return;
    await disk.restore({ ids, approved: true, dryRun: !!model.dryRun });
    render();
  }
});

function parentOf(p) {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  if (i <= 0) return p;
  let parent = p.slice(0, i);
  if (/^[A-Za-z]:$/.test(parent)) parent += '\\';
  return parent;
}

main.addEventListener('input', (e) => {
  if (e.target.id === 'find') {
    ui.query = e.target.value;
    const start = e.target.selectionStart;
    render();
    const again = document.getElementById('find');
    if (again) { again.focus(); again.selectionStart = again.selectionEnd = start; }
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !modal.hidden) { modal.hidden = true; }
});

if (window.disk) {
  disk.onState((s) => {
    const root = s.scan && s.scan.root;
    const prev = model && model.scan && model.scan.root;
    model = s;
    if (root && root !== prev) { ui.drill = null; ui.tour = 0; ui.view = 'overview'; }
    if (s.scanning) ui.view = 'overview';
    render();
  });
  disk.ready();
}

if (new URLSearchParams(location.search).has('capture')) {
  window.__shot = {
    view(name) { ui.view = name; ui.tour = 0; render(); },
    tour(i) { ui.view = 'tour'; ui.tour = i || 0; render(); },
    shredder() { showScene('shred', { freeze: true }); },
    celebrate(bytes) { showScene('yay', { dry: false, bytes: bytes || (model.scan && model.scan.bundle && model.scan.bundle.bytes) || 0, mode: 'move' }); },
  };
}
