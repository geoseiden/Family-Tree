/* person.js — individual profile page */

function escapeHtml(s) {
  return (s || "").replace(/[&<>"']/g, c =>
    ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}

function qparam(name) {
  return new URLSearchParams(window.location.search).get(name);
}

function relChip(p, extra) {
  const mini = p.photo
    ? `<span class="mini"><img src="${p.photo}" alt="" style="width:100%;height:100%;object-fit:cover"></span>`
    : `<span class="mini-i">${SILHOUETTE}</span>`;
  return `<a class="rel-chip" href="person.html?id=${encodeURIComponent(p.id)}">
    ${mini}<span>${escapeHtml(p.name)}${extra ? ` <em style="color:var(--muted)">(${extra})</em>` : ""}</span>
  </a>`;
}

function relSection(title, chipsHtml) {
  if (!chipsHtml) return "";
  return `<div class="rel-section">
    <h2>${title}</h2>
    <div class="rel-list">${chipsHtml}</div>
  </div>`;
}

function detail(label, value) {
  if (!value) return "";
  return `<div class="detail"><div class="label">${label}</div><div class="value">${escapeHtml(value)}</div></div>`;
}

function render(p) {
  const root = document.getElementById("profile");

  const photo = p.photo
    ? `<span class="big-photo"><img src="${p.photo}" alt="" style="width:100%;height:100%;object-fit:cover"></span>`
    : `<div class="big-initials">${SILHOUETTE}</div>`;

  const badges = [];
  if (p.gender) badges.push(`<span class="badge">${p.gender}</span>`);
  if (p.bloodGroup) badges.push(`<span class="badge">Blood ${escapeHtml(p.bloodGroup)}</span>`);
  if (p.isInLaw) badges.push(`<span class="badge">married in</span>`);
  if (isDeceased(p)) badges.push(`<span class="badge">† deceased</span>`);

  const details = [
    detail("Born", fmtDate(p.dob)),
    detail("Died", fmtDate(p.dateOfDeath)),
    detail("Profession", p.profession),
    detail("Blood group", p.bloodGroup),
    detail("Phone", p.phone),
    detail("Address", p.address),
  ].join("");

  // relationships
  const parents = parentsOf(p).map(x => relChip(x)).join("");
  const spouses = spousesOf(p).map(x => relChip(x, spouseStatus(p, x.id))).join("");
  const children = childrenOf(p.id)
    .sort((a, b) => (a.dob || "").localeCompare(b.dob || ""))
    .map(x => relChip(x)).join("");
  const sibs = siblingsOf(p)
    .sort((a, b) => (a.dob || "").localeCompare(b.dob || ""))
    .map(x => {
      const half = (p.fatherId && x.fatherId === p.fatherId) &&
                   (p.motherId && x.motherId === p.motherId) ? "" : "half";
      return relChip(x, half);
    }).join("");

  root.innerHTML = `
    <p style="margin:0 0 14px;"><a href="list.html">← Back to all people</a></p>
    <div class="profile-head">
      ${photo}
      <div>
        <h1>${escapeHtml(p.name)}</h1>
        <div class="sub">${lifeSpan(p) || "&nbsp;"}</div>
        <div>${badges.join("")}</div>
      </div>
    </div>
    <div class="detail-grid">${details || `<div class="detail"><div class="value">No further details recorded.</div></div>`}</div>
    ${relSection("Parents", parents)}
    ${relSection("Spouse(s)", spouses)}
    ${relSection("Children", children)}
    ${relSection("Siblings", sibs)}
  `;
}

async function initPerson() {
  try {
    await Promise.all([loadPeople(), loadBranding()]);
    applyBranding(TREE_TITLE, "Profile");
    const p = getPerson(qparam("id"));
    if (!p) {
      document.getElementById("profile").innerHTML =
        `<div class="empty">Person not found. <a href="list.html">Back to list</a></div>`;
      return;
    }
    document.title = `${p.name} — ${brandingTitle(TREE_TITLE)}`;
    render(p);
  } catch (err) {
    document.getElementById("profile").innerHTML = `<div class="empty">${err.message}</div>`;
  }
}
