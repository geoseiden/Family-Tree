/* ============================================================
   admin-edit.js — the "Edit people" view of /admin.

   The import view replaces the whole tree at once; this one is
   for the small corrections that follow: a wrong date, a newborn,
   a photo that finally turned up.

   How it works:

     • the live people.json is loaded into memory and edited there
     • photos upload the moment they are chosen (they have to live
       somewhere before the tree can point at them)
     • everything else is held until "Save changes", which writes
       the whole array back in one request

   Relationships are kept consistent as you go: a spouse link is
   written to both people, deleting someone scrubs every reference
   to them, and a person can never be their own ancestor because
   descendants are removed from the parent menus.

   It shares $, api, errorText, fmtSize and escapeHtml with
   admin.js, which the page loads first.
   ============================================================ */

const ED = {
  people: [],      // the working copy
  byId: {},
  selected: null,  // id
  loaded: false,
  dirty: false,
  title: "",
  filter: "",
};

const ED_SILHOUETTE =
  '<svg viewBox="0 0 24 24"><circle cx="12" cy="8.2" r="4.2"/>' +
  '<path d="M3.8 20.5c0-4.3 3.9-6.6 8.2-6.6s8.2 2.3 8.2 6.6z"/></svg>';

/* the plain text fields, in the order they appear in the form */
const ED_FIELDS = [
  { key: "name", label: "Full name", type: "text", wide: true },
  { key: "dob", label: "Date of birth", type: "date" },
  { key: "dateOfDeath", label: "Date of death", type: "date" },
  { key: "profession", label: "Profession", type: "text" },
  { key: "bloodGroup", label: "Blood group", type: "text" },
  { key: "phone", label: "Phone", type: "text" },
  { key: "address", label: "Address", type: "text", wide: true },
];

const ED_SPOUSE_STATUS = ["married", "engaged", "separated", "divorced"];

/* =========================================================
   switching between the two views
   ========================================================= */

function showView(view) {
  const edit = view === "edit";
  $("view-import").classList.toggle("hidden", edit);
  $("view-edit").classList.toggle("hidden", !edit);
  document.querySelectorAll(".viewtab").forEach(b =>
    b.classList.toggle("active", (b.dataset.view === "edit") === edit));
  document.body.classList.toggle("editing", edit);
  if (location.hash !== (edit ? "#edit" : "#import")) {
    history.replaceState(null, "", edit ? "#edit" : "#import");
  }
  if (edit) edLoad();
}

document.querySelectorAll(".viewtab").forEach(b =>
  b.addEventListener("click", () => showView(b.dataset.view)));
window.addEventListener("hashchange", () => showView(location.hash === "#edit" ? "edit" : "import"));

/* =========================================================
   loading
   ========================================================= */

async function edLoad() {
  if (ED.loaded) return;
  ED.loaded = true;            // one attempt per page load
  try {
    const d = await api("GET", "/api/admin/data");
    ED.title = d.title || "";
    ED.people = (d.people || []).map(edNormalize);
    edReindex();
    $("ed-loading").classList.add("hidden");
    $("ed-body").classList.remove("hidden");
    edRenderList();
    if (ED.people.length) edSelect(ED.people[0].id);
    else edRenderForm();
  } catch (err) {
    ED.loaded = false;
    $("ed-loading").textContent = "Could not load the tree: " + err.message;
  }
}

/* fill in anything an older export left out, so the form never sees undefined */
function edNormalize(p) {
  return {
    gender: "", photo: "", phone: "", address: "", dob: "", dateOfDeath: "",
    profession: "", bloodGroup: "", fatherId: null, motherId: null,
    isInLaw: false,
    ...p,
    spouses: Array.isArray(p.spouses)
      ? p.spouses.filter(s => s && s.id).map(s => ({ id: s.id, status: s.status || "married" }))
      : [],
  };
}

function edReindex() {
  ED.byId = {};
  ED.people.forEach(p => { ED.byId[p.id] = p; });
}

function edCurrent() { return ED.selected ? ED.byId[ED.selected] : null; }

/* =========================================================
   the people list
   ========================================================= */

function edYears(p) {
  const b = p.dob ? p.dob.slice(0, 4) : "";
  const d = p.dateOfDeath ? p.dateOfDeath.slice(0, 4) : "";
  if (b && d) return `${b} – ${d}`;
  if (b) return b;
  if (d) return `† ${d}`;
  return "";
}

function edAvatar(p) {
  return p.photo
    ? `<span class="av"><img src="${escapeHtml(p.photo)}" alt=""></span>`
    : `<span class="av">${ED_SILHOUETTE}</span>`;
}

function edRenderList() {
  const q = ED.filter.trim().toLowerCase();
  const rows = ED.people
    .filter(p => !q || (p.name || "").toLowerCase().includes(q))
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));

  const list = $("ed-list");
  if (!rows.length) {
    list.innerHTML = `<div class="ed-empty">${ED.people.length ? "Nobody matches that." : "No one in the tree yet."}</div>`;
    return;
  }
  list.innerHTML = rows.map(p =>
    `<button type="button" class="ed-row${p.id === ED.selected ? " active" : ""}" data-id="${escapeHtml(p.id)}">
       ${edAvatar(p)}
       <span><span class="nm">${escapeHtml(p.name || "(no name)")}</span><br>
       <span class="yr">${edYears(p)}</span></span>
     </button>`).join("");
}

$("ed-list").addEventListener("click", (e) => {
  const row = e.target.closest(".ed-row");
  if (row) edSelect(row.dataset.id);
});

$("ed-search").addEventListener("input", (e) => {
  ED.filter = e.target.value;
  edRenderList();
});

function edSelect(id) {
  ED.selected = id;
  edRenderList();
  edRenderForm();
}

/* =========================================================
   the form
   ========================================================= */

/* everyone who descends from `id` — they can never be its parent */
function edDescendants(id) {
  const out = new Set();
  const walk = (pid) => {
    ED.people.forEach(c => {
      if ((c.fatherId === pid || c.motherId === pid) && !out.has(c.id)) {
        out.add(c.id);
        walk(c.id);
      }
    });
  };
  walk(id);
  return out;
}

function edPersonOptions(selectedId, excluded) {
  const opts = ['<option value="">— nobody —</option>'];
  ED.people
    .filter(p => !excluded.has(p.id))
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""))
    .forEach(p => {
      const y = edYears(p);
      opts.push(`<option value="${escapeHtml(p.id)}"${p.id === selectedId ? " selected" : ""}>` +
                `${escapeHtml(p.name || "(no name)")}${y ? ` (${y})` : ""}</option>`);
    });
  return opts.join("");
}

function edField(f, p) {
  const v = p[f.key] == null ? "" : String(p[f.key]);
  return `<div class="ed-field${f.wide ? " wide" : ""}">
    <label for="ed-f-${f.key}">${f.label}</label>
    <input id="ed-f-${f.key}" type="${f.type}" data-field="${f.key}" value="${escapeHtml(v)}">
  </div>`;
}

function edRenderForm() {
  const form = $("ed-form");
  const p = edCurrent();
  if (!p) {
    form.innerHTML = `<p class="hint">Pick someone on the left, or add a new person.</p>`;
    return;
  }

  const blocked = edDescendants(p.id);
  blocked.add(p.id);
  const spouseIds = new Set(p.spouses.map(s => s.id));

  const spouseRows = p.spouses.map(s => {
    const other = ED.byId[s.id];
    return `<div class="ed-spouse">
      <span class="who">${escapeHtml(other ? other.name : s.id)}</span>
      <select data-spouse="${escapeHtml(s.id)}">
        ${ED_SPOUSE_STATUS.map(st =>
          `<option value="${st}"${st === s.status ? " selected" : ""}>${st}</option>`).join("")}
      </select>
      <button type="button" class="btn-ghost" data-action="spouse-remove" data-id="${escapeHtml(s.id)}">Remove</button>
    </div>`;
  }).join("");

  const addable = ED.people.filter(x => x.id !== p.id && !spouseIds.has(x.id));

  form.innerHTML = `
    <div class="ed-head">
      <div>
        <div class="ed-photo" id="ed-photo" tabindex="0" role="button" aria-label="Choose a photo">
          ${p.photo ? `<img src="${escapeHtml(p.photo)}" alt="">` : ED_SILHOUETTE}
        </div>
        <div class="ed-photo-actions">
          <button type="button" class="btn-ghost" data-action="photo">${p.photo ? "Replace" : "Add photo"}</button>
          ${p.photo ? `<button type="button" class="btn-ghost" data-action="photo-clear">Remove</button>` : ""}
        </div>
      </div>
      <div style="flex:1 1 260px">
        <div class="ed-grid">
          ${ED_FIELDS.map(f => edField(f, p)).join("")}
          <div class="ed-field">
            <label for="ed-f-gender">Gender</label>
            <select id="ed-f-gender" data-field="gender">
              <option value=""${!p.gender ? " selected" : ""}>— not recorded —</option>
              <option value="male"${p.gender === "male" ? " selected" : ""}>male</option>
              <option value="female"${p.gender === "female" ? " selected" : ""}>female</option>
            </select>
          </div>
          <div class="ed-field">
            <label for="ed-f-order">Birth order among siblings</label>
            <input id="ed-f-order" type="number" min="1" step="1" data-field="order"
                   value="${p.order ? String(p.order) : ""}" placeholder="optional">
          </div>
          <label class="ed-check">
            <input type="checkbox" data-field="isInLaw"${p.isInLaw ? " checked" : ""}>
            Married into the family
          </label>
        </div>
      </div>
    </div>

    <div class="ed-section">
      <h3>Parents</h3>
      <div class="ed-grid">
        <div class="ed-field">
          <label for="ed-f-father">Father</label>
          <select id="ed-f-father" data-field="fatherId">${edPersonOptions(p.fatherId, blocked)}</select>
        </div>
        <div class="ed-field">
          <label for="ed-f-mother">Mother</label>
          <select id="ed-f-mother" data-field="motherId">${edPersonOptions(p.motherId, blocked)}</select>
        </div>
      </div>
    </div>

    <div class="ed-section">
      <h3>Spouses</h3>
      <div class="ed-spouses">${spouseRows || `<p class="hint" style="margin:0">No spouse recorded.</p>`}</div>
      ${addable.length ? `<div class="ed-spouse">
        <select id="ed-add-spouse" style="flex:1 1 180px">
          <option value="">Add a spouse…</option>
          ${addable.sort((a, b) => (a.name || "").localeCompare(b.name || ""))
            .map(x => `<option value="${escapeHtml(x.id)}">${escapeHtml(x.name || "(no name)")}</option>`).join("")}
        </select>
        <button type="button" class="btn-ghost" data-action="spouse-add">Add</button>
      </div>` : ""}
    </div>

    <div class="ed-footer">
      <span class="hint" style="margin:0">Children are derived from whoever names this person as a parent.</span>
      <button type="button" class="btn-ghost ed-danger" data-action="delete">Delete this person</button>
    </div>
  `;
}

/* ---- typing into any field writes straight into the working copy ---- */
$("ed-form").addEventListener("input", (e) => {
  const el = e.target;
  const p = edCurrent();
  if (!p) return;

  if (el.dataset.spouse) {                       // a spouse's status dropdown
    edSetSpouseStatus(p, el.dataset.spouse, el.value);
    return;
  }
  const key = el.dataset.field;
  if (!key) return;

  if (el.type === "checkbox") {
    p[key] = el.checked;
  } else if (key === "order") {
    const n = Number(el.value);
    if (Number.isFinite(n) && n > 0) p.order = n; else delete p.order;
  } else if (key === "fatherId" || key === "motherId") {
    p[key] = el.value || null;
  } else {
    p[key] = el.value;
  }

  if (key === "name") edRenderList();
  edDirty(true);
});

/* ---- the buttons inside the form ---- */
$("ed-form").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-action]");
  const p = edCurrent();
  if (!p) return;

  if (!btn) {
    if (e.target.closest("#ed-photo")) $("ed-photo-file").click();
    return;
  }
  const action = btn.dataset.action;

  if (action === "photo") {
    $("ed-photo-file").click();

  } else if (action === "photo-clear") {
    p.photo = "";
    edDirty(true); edRenderForm(); edRenderList();

  } else if (action === "spouse-add") {
    const sel = $("ed-add-spouse");
    if (sel && sel.value) { edLinkSpouse(p, sel.value); edDirty(true); edRenderForm(); }

  } else if (action === "spouse-remove") {
    edUnlinkSpouse(p, btn.dataset.id);
    edDirty(true); edRenderForm();

  } else if (action === "delete") {
    edDeletePerson(p);
  }
});

$("ed-form").addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.id === "ed-photo") {
    e.preventDefault();
    $("ed-photo-file").click();
  }
});

/* =========================================================
   relationships — always written to both people
   ========================================================= */

function edLinkSpouse(p, otherId) {
  const other = ED.byId[otherId];
  if (!other || other.id === p.id) return;
  if (!p.spouses.find(s => s.id === other.id)) p.spouses.push({ id: other.id, status: "married" });
  if (!other.spouses.find(s => s.id === p.id)) other.spouses.push({ id: p.id, status: "married" });
}

function edUnlinkSpouse(p, otherId) {
  p.spouses = p.spouses.filter(s => s.id !== otherId);
  const other = ED.byId[otherId];
  if (other) other.spouses = other.spouses.filter(s => s.id !== p.id);
}

function edSetSpouseStatus(p, otherId, status) {
  const mine = p.spouses.find(s => s.id === otherId);
  if (mine) mine.status = status;
  const other = ED.byId[otherId];
  const theirs = other && other.spouses.find(s => s.id === p.id);
  if (theirs) theirs.status = status;
  edDirty(true);
}

function edDeletePerson(p) {
  const kids = ED.people.filter(c => c.fatherId === p.id || c.motherId === p.id).length;
  const warn = kids
    ? `\n\n${kids} ${kids === 1 ? "person lists" : "people list"} them as a parent — that link will be cleared.`
    : "";
  if (!confirm(`Delete ${p.name || "this person"} from the tree?${warn}`)) return;

  ED.people = ED.people.filter(x => x.id !== p.id);
  ED.people.forEach(x => {
    if (x.fatherId === p.id) x.fatherId = null;
    if (x.motherId === p.id) x.motherId = null;
    x.spouses = x.spouses.filter(s => s.id !== p.id);
  });
  edReindex();
  ED.selected = ED.people.length ? ED.people[0].id : null;
  edDirty(true);
  edRenderList();
  edRenderForm();
}

/* =========================================================
   adding a person
   ========================================================= */

$("ed-add").addEventListener("click", () => {
  const person = edNormalize({ id: edNewId(), name: "" });
  ED.people.push(person);
  edReindex();
  ED.filter = "";
  $("ed-search").value = "";
  edSelect(person.id);
  edDirty(true);
  const nameBox = document.getElementById("ed-f-name");
  if (nameBox) nameBox.focus();
});

function edNewId() {
  const rnd = (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "") : String(Math.random()).slice(2))
    .slice(0, 12);
  return `ft${rnd}`;
}

/* =========================================================
   photos — uploaded the moment they are picked
   ========================================================= */

$("ed-photo-file").addEventListener("change", async () => {
  const file = $("ed-photo-file").files[0];
  if (file) await edUploadPhoto(file);
  $("ed-photo-file").value = "";   // let the same file be chosen again
});

const ED_PHOTO_EXT = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
};

async function edUploadPhoto(file) {
  const p = edCurrent();
  if (!p) return;
  const ext = ED_PHOTO_EXT[file.type];
  if (!ext) { edStatus("Photos must be a JPEG, PNG, WebP or GIF.", "bad"); return; }

  // a fresh name every time, so a replaced photo is never served from a cache
  const stem = String(p.id).replace(/[^A-Za-z0-9]/g, "").slice(0, 40) || "person";
  const name = `${stem}-${edNewId().slice(2, 8)}.${ext}`;

  edStatus(`Uploading ${file.name}…`);
  try {
    const res = await fetch(`/api/admin/photo/${encodeURIComponent(name)}`, {
      method: "PUT",
      headers: { "Content-Type": file.type },
      body: file,
    });
    if (!res.ok) throw new Error(await errorText(res, "the photo"));
    const body = await res.json();
    p.photo = body.path;
    edDirty(true);
    edRenderForm();
    edRenderList();
    edStatus(`Photo uploaded (${fmtSize(body.bytes)}) — save to attach it.`, "ok");
  } catch (err) {
    edStatus(err.message, "bad");
  }
}

/* =========================================================
   saving
   ========================================================= */

function edDirty(on) {
  ED.dirty = on;
  $("ed-dirty").textContent = on ? "Unsaved changes" : "No unsaved changes";
  $("ed-save").disabled = !on;
}

function edStatus(text, kind = "") {
  const el = $("ed-status");
  el.className = "status" + (kind ? " " + kind : "");
  el.textContent = text;
}

$("ed-save").addEventListener("click", async () => {
  const nameless = ED.people.filter(p => !String(p.name || "").trim());
  if (nameless.length) {
    edStatus(`${nameless.length} ${nameless.length === 1 ? "person has" : "people have"} no name — fill that in first.`, "bad");
    if (nameless[0]) edSelect(nameless[0].id);
    return;
  }

  const btn = $("ed-save");
  btn.disabled = true;
  edStatus("Saving…");
  try {
    ED.people.forEach(p => { p.name = p.name.trim(); });
    const r = await api("PUT", "/api/admin/data", { people: ED.people, title: ED.title });
    edDirty(false);
    edStatus(`Saved — ${r.people} people are live.`, "ok");
    loadStatus();          // the "What's live right now" panel just changed
  } catch (err) {
    btn.disabled = false;
    edStatus(err.message, "bad");
  }
});

window.addEventListener("beforeunload", (e) => {
  if (!ED.dirty) return;
  e.preventDefault();
  e.returnValue = "";
});

/* open on whichever view the URL asks for */
showView(location.hash === "#edit" ? "edit" : "import");
