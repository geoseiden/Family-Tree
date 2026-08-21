/* ============================================================
   tree.js — zoomable / pannable family tree (no dependencies)
   Layout: descendant tree from root ancestors, spouses placed
   side-by-side, children centred under their parents.
   ============================================================ */

const SVG_NS = "http://www.w3.org/2000/svg";
const XHTML_NS = "http://www.w3.org/1999/xhtml";

// all geometry comes from CONFIG (js/config.js) so the design is global
const CARD_W = CONFIG.card.width;
const CARD_H = CONFIG.card.height;
const COUPLE_GAP = CONFIG.layout.coupleGap;   // gap between spouses in a couple
const SIB_GAP = CONFIG.layout.siblingGap;     // gap between sibling blocks
const ROW_GAP = CONFIG.layout.rowGap;         // vertical gap between generations
const ROW_H = CARD_H + ROW_GAP;

const pos = {};          // id -> {x, y, cx} (top-left x, top y, block centre)
const edges = [];        // {parent, child}
const placed = new Set();

let cursor = 0;          // running left edge while laying out

/* ---------- layout ---------- */

function blockMembers(id) {
  const p = getPerson(id);
  const spouses = spousesOf(p).filter(s => !placed.has(s.id));
  return [p, ...spouses];
}

function blockWidth(id) {
  const n = blockMembers(id).length;
  return n * CARD_W + (n - 1) * COUPLE_GAP;
}

function layout(id, depth) {
  if (placed.has(id)) return null;
  placed.add(id);

  const subtreeLeft = cursor;
  const bw = blockWidth(id);

  // children of this anchor (and of the spouses placed in this block)
  const members = blockMembers(id);
  members.forEach(m => placed.add(m.id)); // reserve spouses now

  let kids = [];
  members.forEach(m => {
    childrenOf(m.id).forEach(c => {
      if (!kids.includes(c.id) && !placed.has(c.id)) kids.push(c.id);
    });
  });
  kids.sort(sibCompare); // deterministic eldest→youngest order

  let cx;
  if (kids.length === 0) {
    const left = cursor;
    cursor = left + bw + SIB_GAP;
    cx = left + bw / 2;
  } else {
    const kres = kids.map(k => layout(k, depth + 1)).filter(Boolean);
    if (kres.length === 0) {
      const left = cursor;
      cursor = left + bw + SIB_GAP;
      cx = left + bw / 2;
    } else {
      const span = (kres[0].cx + kres[kres.length - 1].cx) / 2;
      let left = span - bw / 2;
      if (left < subtreeLeft) left = subtreeLeft;
      cursor = Math.max(cursor, left + bw + SIB_GAP);
      cx = left + bw / 2;
      kids.forEach(k => { if (pos[k]) edges.push({ parent: id, child: k }); });
    }
  }

  placeBlock(members, cx, depth);
  return { cx };
}

function placeBlock(members, cx, depth) {
  const bw = members.length * CARD_W + (members.length - 1) * COUPLE_GAP;
  const left = cx - bw / 2;
  const y = depth * ROW_H;
  members.forEach((m, i) => {
    pos[m.id] = { x: left + i * (CARD_W + COUPLE_GAP), y, cx };
  });
  // remember couple links for connector drawing
  members.forEach((m, i) => {
    if (i > 0) coupleLinks.push([members[i - 1].id, m.id]);
  });
}

const coupleLinks = [];

/* order siblings: explicit Order field, then birth date, then name */
function sibCompare(aId, bId) {
  const a = getPerson(aId), b = getPerson(bId);
  const ao = (a.order ?? null), bo = (b.order ?? null);
  if (ao !== null && bo !== null && ao !== bo) return ao - bo;
  if (ao !== null && bo === null) return -1;
  if (ao === null && bo !== null) return 1;
  const ad = a.dob || "", bd = b.dob || "";
  if (ad && bd && ad !== bd) return ad < bd ? -1 : 1;
  if (ad && !bd) return -1;
  if (!ad && bd) return 1;
  return (a.name || "").localeCompare(b.name || "");
}

/* ---------- rendering ---------- */

let viewport, svg;
let scale = 1, tx = 0, ty = 0;

function buildTree() {
  svg = document.getElementById("tree-svg");
  viewport = document.createElementNS(SVG_NS, "g");
  viewport.setAttribute("id", "viewport");
  svg.innerHTML = "";
  svg.appendChild(viewport);

  // reset layout state
  Object.keys(pos).forEach(k => delete pos[k]);
  edges.length = 0; coupleLinks.length = 0; placed.clear(); cursor = 0;

  const roots = rootsOf();
  if (roots.length === 0 && PEOPLE.length) {
    // fallback: no clear root, use first person
    layout(PEOPLE[0].id, 0);
  }
  roots.forEach(r => { if (!placed.has(r.id)) layout(r.id, 0); });

  // any unplaced people (e.g. cousin-marriage cycles) -> drop into a row
  PEOPLE.forEach(p => {
    if (!placed.has(p.id)) layout(p.id, 0);
  });

  drawConnectors();
  drawCards();
  openingView();
}

function drawConnectors() {
  const g = document.createElementNS(SVG_NS, "g");
  g.setAttribute("class", "connectors");

  const SP = CONFIG.connectors.spouse, PR = CONFIG.connectors.parent;
  const badges = []; // marriage badges drawn last, on top of lines

  // couple links (horizontal, mid height) + marriage-ring badge
  coupleLinks.forEach(([a, b]) => {
    const pa = pos[a], pb = pos[b];
    if (!pa || !pb) return;
    const y = pa.y + CARD_H / 2;
    line(g, pa.x + CARD_W, y, pb.x, y, SP.color, SP.width);
    badges.push([(pa.x + CARD_W + pb.x) / 2, y]);
  });

  // parent -> children links (orthogonal through a bus line) with junction dots
  const byParent = {};
  edges.forEach(e => {
    (byParent[e.parent] = byParent[e.parent] || []).push(e.child);
  });
  Object.keys(byParent).forEach(parentId => {
    const pp = pos[parentId];
    if (!pp) return;
    const startX = pp.cx;
    const startY = pp.y + CARD_H;
    const busY = startY + ROW_GAP / 2;
    // drop from the couple's midpoint to the bus
    line(g, startX, startY, startX, busY, PR.color, PR.width);
    byParent[parentId].forEach(childId => {
      const cp = pos[childId];
      if (!cp) return;
      const childX = cp.cx;
      line(g, startX, busY, childX, busY, PR.color, PR.width);
      line(g, childX, busY, childX, cp.y, PR.color, PR.width);
      dot(g, childX, busY);           // junction dot at each child branch
    });
    if (byParent[parentId].length > 1) dot(g, startX, busY); // parent split point
  });

  badges.forEach(([x, y]) => marriageBadge(g, x, y));
  viewport.appendChild(g);
}

/* A colour of "auto" (the default) means "leave it to the stylesheet",
   which is what lets the lines follow the light/dark theme with no
   redraw. Any real colour in CONFIG is set as an attribute and wins. */
function paint(el, attr, color) {
  if (color && color !== "auto") el.setAttribute(attr, color);
}

function line(g, x1, y1, x2, y2, color, w) {
  const l = document.createElementNS(SVG_NS, "line");
  l.setAttribute("x1", x1); l.setAttribute("y1", y1);
  l.setAttribute("x2", x2); l.setAttribute("y2", y2);
  paint(l, "stroke", color);
  l.setAttribute("stroke-width", w);
  l.setAttribute("stroke-linecap", "round");
  g.appendChild(l);
}

function dot(g, x, y) {
  const D = CONFIG.connectors.dot;
  const c = document.createElementNS(SVG_NS, "circle");
  c.setAttribute("cx", x); c.setAttribute("cy", y); c.setAttribute("r", D.r);
  c.setAttribute("class", "junction");
  paint(c, "fill", D.color);
  g.appendChild(c);
}

/* two interlocking rings on a card-coloured badge — the marriage symbol */
function marriageBadge(g, x, y) {
  const M = CONFIG.connectors.marriage;
  const bg = document.createElementNS(SVG_NS, "circle");
  bg.setAttribute("cx", x); bg.setAttribute("cy", y); bg.setAttribute("r", M.r);
  bg.setAttribute("class", "marriage-bg");
  paint(bg, "fill", M.bg);
  bg.setAttribute("stroke-width", "1");
  g.appendChild(bg);
  const off = 3.4, rr = 4.6;
  [-off, off].forEach(dx => {
    const r = document.createElementNS(SVG_NS, "circle");
    r.setAttribute("cx", x + dx); r.setAttribute("cy", y); r.setAttribute("r", rr);
    r.setAttribute("fill", "none");
    r.setAttribute("class", "marriage-ring");
    paint(r, "stroke", M.ring);
    r.setAttribute("stroke-width", "1.6");
    g.appendChild(r);
  });
}

function drawCards() {
  PEOPLE.forEach(p => {
    const pp = pos[p.id];
    if (!pp) return;
    const fo = document.createElementNS(SVG_NS, "foreignObject");
    fo.setAttribute("x", pp.x);
    fo.setAttribute("y", pp.y);
    fo.setAttribute("width", CARD_W);
    fo.setAttribute("height", CARD_H);

    const div = document.createElementNS(XHTML_NS, "div");
    div.setAttribute("class", "node-card");
    div.onclick = () => { window.location.href = "person.html?id=" + encodeURIComponent(p.id); };

    const C = CONFIG.card;
    const avatar = (C.showPhoto && p.photo)
      ? `<img class="node-photo" src="${p.photo}" alt="">`
      : `<div class="node-silhouette">${SILHOUETTE}</div>`;
    const dates = C.showDates ? cardDates(p) : "";
    div.innerHTML =
      `<span class="card-badge">${BADGE_ICON}</span>` +
      `<div class="avatar-ring">${avatar}</div>` +
      `<div class="node-name">${escapeHtml(p.name)}</div>` +
      (dates ? `<div class="node-dates">${dates}</div>` : "");

    fo.appendChild(div);
    viewport.appendChild(fo);
  });
}

function escapeHtml(s) {
  return (s || "").replace(/[&<>"']/g, c =>
    ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}

/* small member icon top-right of each card */
const BADGE_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" stroke-linejoin="round">' +
  '<circle cx="12" cy="8" r="3.2"/><path d="M5.5 20a6.5 6.5 0 0 1 13 0"/></svg>';

/* card date line: "1940 - 2005" or "1968 - Living" */
function cardDates(p) {
  const b = p.dob ? p.dob.slice(0, 4) : "";
  if (p.dateOfDeath) return `${b || "?"} - ${p.dateOfDeath.slice(0, 4)}`;
  if (b) return `${b} - Living`;
  return "";
}

/* ---------- pan / zoom ---------- */

function applyTransform() {
  viewport.setAttribute("transform", `translate(${tx},${ty}) scale(${scale})`);
}

/* ---- smooth animated transitions for button actions ---- */
let animRAF = null;
function stopAnim() { if (animRAF) { cancelAnimationFrame(animRAF); animRAF = null; } }

function animateTo(tTx, tTy, tScale, ms = 320) {
  stopAnim();
  const sTx = tx, sTy = ty, sScale = scale;
  const t0 = performance.now();
  const ease = p => 1 - Math.pow(1 - p, 3); // easeOutCubic
  const frame = now => {
    const p = Math.min(1, (now - t0) / ms);
    const e = ease(p);
    tx = sTx + (tTx - sTx) * e;
    ty = sTy + (tTy - sTy) * e;
    scale = sScale + (tScale - sScale) * e;
    applyTransform();
    animRAF = p < 1 ? requestAnimationFrame(frame) : null;
  };
  animRAF = requestAnimationFrame(frame);
}

function fitToScreen(animate = false) {
  const xs = [], ys = [];
  Object.values(pos).forEach(p => {
    xs.push(p.x, p.x + CARD_W);
    ys.push(p.y, p.y + CARD_H);
  });
  if (!xs.length) return;
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const w = maxX - minX, h = maxY - minY;
  const rect = svg.getBoundingClientRect();
  const pad = 60;
  let s = Math.min((rect.width - pad) / w, (rect.height - pad) / h, 1);
  s = isFinite(s) && s > 0 ? s : 1;
  const targetTx = (rect.width - w * s) / 2 - minX * s;
  const targetTy = 40 - minY * s;
  if (animate) {
    animateTo(targetTx, targetTy, s, 480);
  } else {
    stopAnim();
    scale = s; tx = targetTx; ty = targetTy;
    applyTransform();
  }
}

/* ---- the view the page opens on ---- */

/* The head of the tree: topmost row, and within it the leftmost person.
   A blood relative is preferred over a spouse who married in, so we land
   on the ancestor rather than on the card sitting beside them. */
function topPerson() {
  const placedIds = Object.keys(pos);
  if (!placedIds.length) return null;
  const minY = Math.min(...placedIds.map(id => pos[id].y));
  const topRow = placedIds.filter(id => pos[id].y === minY)
                          .sort((a, b) => pos[a].x - pos[b].x);
  const byId = id => PEOPLE.find(p => p.id === id);
  return topRow.find(id => !(byId(id) || {}).isInLaw) || topRow[0];
}

/* Centre one person horizontally and park them `topOffset` down the screen. */
function focusPerson(id, s, animate = false) {
  const p = pos[id];
  if (!p) { fitToScreen(animate); return; }
  const view = (CONFIG && CONFIG.openView) || {};
  s = Math.min(2.5, Math.max(0.08, s || view.zoom || 1));
  const rect = svg.getBoundingClientRect();
  const offset = typeof view.topOffset === "number" ? view.topOffset : 0.28;
  const targetTx = rect.width / 2 - (p.x + CARD_W / 2) * s;
  const targetTy = rect.height * offset - (p.y + CARD_H / 2) * s;
  if (animate) {
    animateTo(targetTx, targetTy, s, 480);
  } else {
    stopAnim();
    scale = s; tx = targetTx; ty = targetTy;
    applyTransform();
  }
}

function openingView() {
  const view = (CONFIG && CONFIG.openView) || {};
  const head = view.focusTop === false ? null : topPerson();
  if (head) focusPerson(head);
  else fitToScreen();
}

function setupPanZoom() {
  const wrap = document.getElementById("tree-wrap");
  let dragging = false, lastX = 0, lastY = 0;

  // don't start a drag (and don't steal the click) when pressing a control
  const onControls = e => e.target.closest(".tree-top-left, .tree-top-right");

  wrap.addEventListener("pointerdown", e => {
    if (onControls(e)) return;
    stopAnim();                       // a press cancels any running animation
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    wrap.classList.add("dragging");
    wrap.setPointerCapture(e.pointerId);
  });
  wrap.addEventListener("pointermove", e => {
    if (!dragging) return;
    tx += e.clientX - lastX;
    ty += e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    applyTransform();
  });
  const stop = e => { dragging = false; wrap.classList.remove("dragging"); };
  wrap.addEventListener("pointerup", stop);
  wrap.addEventListener("pointercancel", stop);

  wrap.addEventListener("wheel", e => {
    e.preventDefault();
    stopAnim();
    const rect = svg.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoomAt(mx, my, factor);
  }, { passive: false });

  // pinch zoom (two pointers)
  const pointers = new Map();
  let pinchDist = 0;
  wrap.addEventListener("pointerdown", e => { if (!onControls(e)) pointers.set(e.pointerId, e); });
  wrap.addEventListener("pointermove", e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, e);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (pinchDist) {
        const rect = svg.getBoundingClientRect();
        const mx = (a.clientX + b.clientX) / 2 - rect.left;
        const my = (a.clientY + b.clientY) / 2 - rect.top;
        zoomAt(mx, my, d / pinchDist);
      }
      pinchDist = d;
    }
  });
  const clearP = e => { pointers.delete(e.pointerId); pinchDist = 0; };
  wrap.addEventListener("pointerup", clearP);
  wrap.addEventListener("pointercancel", clearP);
}

function zoomAt(mx, my, factor) {
  const newScale = Math.min(2.5, Math.max(0.08, scale * factor));
  const k = newScale / scale;
  tx = mx - (mx - tx) * k;
  ty = my - (my - ty) * k;
  scale = newScale;
  applyTransform();
}

function zoomButton(factor) {
  const rect = svg.getBoundingClientRect();
  const mx = rect.width / 2, my = rect.height / 2;
  const newScale = Math.min(2.5, Math.max(0.08, scale * factor));
  const k = newScale / scale;
  animateTo(mx - (mx - tx) * k, my - (my - ty) * k, newScale, 260);
}

/* ---------- boot ---------- */

async function initTree() {
  try {
    await Promise.all([loadPeople(), loadBranding()]);
    applyBranding(TREE_TITLE);
    setupPanZoom();
    buildTree();
    window.addEventListener("resize", () => applyTransform());
    document.getElementById("zoom-in").onclick = () => zoomButton(1.2);
    document.getElementById("zoom-out").onclick = () => zoomButton(1 / 1.2);
    const vft = document.getElementById("view-full-tree");
    if (vft) vft.onclick = () => fitToScreen(true);
    const hs = document.getElementById("header-search");
    if (hs) hs.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        const q = hs.value.trim();
        window.location.href = "list.html" + (q ? "?q=" + encodeURIComponent(q) : "");
      }
    });
  } catch (err) {
    document.getElementById("tree-wrap").innerHTML =
      `<div class="empty">${err.message}<br><br>
       If you opened this file directly, run a local server instead
       (see README) — browsers block data loading from file://.</div>`;
  }
}
