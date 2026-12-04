'use strict';
/* Sunburst and treemap. No dependencies. */

const VIZ_COLORS = {
  video: '#ff5b78',
  images: '#ffc65c',
  installers: '#c084fc',
  archives: '#fb923c',
  vms: '#f472b6',
  'dev-cache': '#5ce8ff',
  'ai-cache': '#a78bfa',
  'browser-cache': '#3b86f0',
  system: '#7d8dab',
  other: '#46e3a0',
};

function vizColor(node) {
  if (node && node.kind && node.kind !== 'other') return VIZ_COLORS[node.kind] || VIZ_COLORS.other;
  const palette = ['#5ce8ff', '#3b86f0', '#46e3a0', '#ffc65c', '#ff5b78', '#c084fc', '#fb923c', '#f472b6', '#7dd3fc', '#a3e635'];
  const s = (node && node.name) || '';
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) >>> 0;
  return palette[h % palette.length];
}

function polar(cx, cy, r, a) {
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

function donut(cx, cy, r0, r1, a0, a1) {
  const span = a1 - a0;
  if (span <= 0.004) return '';
  const end = span >= Math.PI * 2 - 0.01 ? a0 + Math.PI * 2 - 0.01 : a1;
  const large = end - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = polar(cx, cy, r1, a0);
  const [x1, y1] = polar(cx, cy, r1, end);
  const [x2, y2] = polar(cx, cy, r0, end);
  const [x3, y3] = polar(cx, cy, r0, a0);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r1} ${r1} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)} L${x2.toFixed(2)} ${y2.toFixed(2)} A${r0} ${r0} 0 ${large} 0 ${x3.toFixed(2)} ${y3.toFixed(2)} Z`;
}

function kidList(node) {
  return (node.children || []).filter((c) => c && c.bytes > 0);
}

function renderSunburst(svg, node, handlers) {
  const w = 460;
  const h = 460;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.replaceChildren();
  if (!node) return;
  const cx = w / 2;
  const cy = h / 2;
  const maxR = 214;
  const inner = 52;
  const rings = 5;
  const thick = (maxR - inner) / rings;
  const ns = 'http://www.w3.org/2000/svg';

  function add(d, item, delay) {
    if (!d) return;
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', vizColor(item));
    path.setAttribute('fill-opacity', '0.92');
    path.setAttribute('stroke', '#070c17');
    path.setAttribute('stroke-width', '1.2');
    path.style.animationDelay = `${delay}ms`;
    path.classList.add('slice');
    path.addEventListener('mouseenter', () => handlers.hover(item));
    path.addEventListener('mouseleave', () => handlers.hover(null));
    path.addEventListener('click', () => handlers.pick(item));
    svg.appendChild(path);
  }

  function walk(item, depth, a0, a1, delay) {
    const kids = kidList(item);
    const sum = kids.reduce((s, c) => s + c.bytes, 0) || 1;
    const r0 = inner + depth * thick;
    let a = a0;
    let i = 0;
    for (const kid of kids) {
      const span = (a1 - a0) * (kid.bytes / sum);
      const deeper = kidList(kid);
      const leaf = !deeper.length || depth + 1 >= rings;
      const r1 = leaf ? maxR - 2 : r0 + thick - 3;
      if (depth < rings) add(donut(cx, cy, r0, r1, a, a + span), kid, Math.min(delay + i * 12, 220));
      if (!leaf) walk(kid, depth + 1, a, a + span, delay + 30);
      a += span;
      i += 1;
    }
  }

  walk(node, 0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2, 40);
  const hole = document.createElementNS(ns, 'circle');
  hole.setAttribute('cx', cx);
  hole.setAttribute('cy', cy);
  hole.setAttribute('r', inner - 6);
  hole.setAttribute('fill', '#0d1527');
  hole.setAttribute('stroke', 'rgba(92,232,255,.25)');
  svg.appendChild(hole);
}

function renderTreemap(host, node, handlers) {
  host.replaceChildren();
  const kids = kidList(node);
  const sum = kids.reduce((s, c) => s + c.bytes, 0) || 1;
  let x = 0;
  kids.forEach((kid, i) => {
    const frac = kid.bytes / sum;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'tile';
    el.style.flex = String(Math.max(frac, 0.04));
    el.style.background = vizColor(kid);
    el.style.animationDelay = `${i * 30}ms`;
    const name = document.createElement('b');
    name.textContent = kid.name || 'Folder';
    const sub = document.createElement('span');
    sub.textContent = handlers.size(kid.bytes);
    el.append(name, sub);
    el.addEventListener('mouseenter', () => handlers.hover(kid));
    el.addEventListener('click', () => handlers.pick(kid));
    host.appendChild(el);
    x += frac;
  });
  if (!kids.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No folders inside this one.';
    host.appendChild(empty);
  }
}

window.DiskViz = { renderSunburst, renderTreemap, vizColor, VIZ_COLORS };
