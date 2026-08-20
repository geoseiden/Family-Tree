/* list.js — searchable list of everyone */

function personCard(p) {
  const avatar = p.photo
    ? `<span class="avatar"><img src="${p.photo}" alt="" style="width:100%;height:100%;object-fit:cover"></span>`
    : `<div class="avatar-i">${SILHOUETTE}</div>`;
  const meta = [lifeSpan(p), p.profession, p.address].filter(Boolean).join(" · ");
  return `<a class="person-card" href="person.html?id=${encodeURIComponent(p.id)}">
    ${avatar}
    <div>
      <div class="pc-name">${escapeHtml(p.name)}</div>
      <div class="pc-meta">${escapeHtml(meta) || "&nbsp;"}</div>
    </div>
  </a>`;
}

function escapeHtml(s) {
  return (s || "").replace(/[&<>"']/g, c =>
    ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}

function render(items) {
  const grid = document.getElementById("grid");
  if (!items.length) {
    grid.innerHTML = `<div class="empty">No matching people.</div>`;
    return;
  }
  grid.innerHTML = items
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(personCard)
    .join("");
}

function applyFilter(q) {
  q = q.trim().toLowerCase();
  if (!q) return PEOPLE;
  return PEOPLE.filter(p =>
    [p.name, p.profession, p.address, p.bloodGroup, p.phone]
      .filter(Boolean)
      .some(v => v.toLowerCase().includes(q))
  );
}

async function initList() {
  try {
    await loadPeople();
    document.querySelectorAll(".brand-name").forEach(b => b.textContent = TREE_TITLE);
    document.getElementById("count-sub").textContent = `${PEOPLE.length} people recorded`;
    const box = document.getElementById("search");
    // prefill from ?q= (header search on other pages links here)
    const q = new URLSearchParams(location.search).get("q") || "";
    if (q) box.value = q;
    render(applyFilter(box.value));
    box.addEventListener("input", () => render(applyFilter(box.value)));
  } catch (err) {
    document.getElementById("grid").innerHTML = `<div class="empty">${err.message}</div>`;
  }
}
