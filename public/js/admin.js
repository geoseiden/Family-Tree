/* ============================================================
   admin.js — the /admin upload page.

   The important design decision lives here: the .dtable is
   unzipped and converted IN THE BROWSER, using the very same
   tools/convert-core.js that the Node CLI uses. The Worker only
   ever receives finished bytes and stores them.

   That keeps the Worker's CPU work near zero (so this works on
   the free plan no matter how big the export is), and it means
   you can publish from a phone, with no laptop and no Node.
   ============================================================ */

const $ = (id) => document.getElementById(id);

/** how many photos to upload at once — enough to be fast, few enough to be polite */
const UPLOAD_CONCURRENCY = 4;

let prepared = null;   // the converted result, waiting to be published

/* ------------------------------------------------------------ file input */

const drop = $("drop");
const fileInput = $("file");

drop.addEventListener("click", () => fileInput.click());
drop.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); }
});
["dragenter", "dragover"].forEach(ev =>
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach(ev =>
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => {
  const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if (f) handleFile(f);
});
fileInput.addEventListener("change", () => {
  if (fileInput.files[0]) handleFile(fileInput.files[0]);
});

/* ------------------------------------------------------- read + convert */

async function handleFile(file) {
  prepared = null;
  $("preview").classList.add("hidden");
  setDrop(file.name, "Reading and converting…");

  try {
    const zip = await FTZip.open(file);

    const rootName = FTConvert.pickRootJsonName(zip.entries.filter(e => !e.dir).map(e => e.name));
    if (!rootName) {
      throw new Error("No data JSON found inside this file. Is it really a SeaTable .dtable export?");
    }
    const data = JSON.parse(await zip.text(zip.find(rootName)));

    // basename -> zip entry, so convert-core can ask "does this image exist?"
    const photoIndex = new Map();
    for (const e of zip.entries) {
      if (!e.dir && !photoIndex.has(e.base)) photoIndex.set(e.base, e);
    }

    const result = FTConvert.convert({
      data,
      tableName: $("table").value.trim() || "People",
      title: brandingTitle("Our Family Tree"),
      findPhoto: (base) => photoIndex.get(base) || null,
    });

    prepared = { zip, result, fileName: file.name };
    showPreview(prepared);
    setDrop(file.name, "Converted — review it below, then publish.");
  } catch (err) {
    setDrop("Could not read that file", err.message);
    console.error(err);
  }
}

function setDrop(title, sub) {
  $("drop-title").textContent = title;
  $("drop-sub").textContent = sub;
}

function showPreview({ result, fileName }) {
  const bytes = result.photos.reduce((n, p) => n + (p.source.size || 0), 0);

  $("preview-file").textContent =
    `From ${fileName} — table "${result.stats.table}", ${result.stats.rows} rows read.`;
  $("n-people").textContent = result.stats.people;
  $("n-photos").textContent = result.stats.photos;
  $("n-links").textContent = result.stats.links;
  $("n-size").textContent = fmtSize(bytes);

  const warnBox = $("warnings");
  warnBox.innerHTML = "";
  if (result.warnings.length) {
    const shown = result.warnings.slice(0, 8);
    const extra = result.warnings.length - shown.length;
    warnBox.innerHTML =
      `<div class="warn"><strong>${result.warnings.length} thing${result.warnings.length === 1 ? "" : "s"} worth a look:</strong>` +
      `<ul>${shown.map(w => `<li>${escapeHtml(w)}</li>`).join("")}` +
      (extra > 0 ? `<li>…and ${extra} more.</li>` : "") +
      `</ul></div>`;
  }

  $("diagnostic").textContent = result.diagnostic
    ? JSON.stringify(result.diagnostic, null, 2)
    : "No named rows found.";

  $("status").textContent = "";
  $("status").className = "status";
  $("bar").classList.add("hidden");
  $("bar-fill").style.width = "0%";
  $("publish").disabled = false;
  $("publish").textContent = "Publish to the live site";
  $("preview").classList.remove("hidden");
  $("preview").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/* -------------------------------------------------------------- publish */

$("publish").addEventListener("click", async () => {
  if (!prepared) return;
  const { zip, result } = prepared;
  const btn = $("publish");
  btn.disabled = true;
  btn.textContent = "Publishing…";
  $("bar").classList.remove("hidden");

  try {
    const { id } = await api("POST", "/api/admin/upload/begin");

    // 1 — the data itself
    progress(0, result.photos.length + 1, "Uploading the tree data…");
    await api("PUT", `/api/admin/upload/${id}/data`, {
      title: result.title,
      people: result.people,
    });

    // 2 — the photos, a few at a time
    let done = 1;
    const total = result.photos.length + 1;
    await pool(result.photos, UPLOAD_CONCURRENCY, async (photo) => {
      const bytes = await zip.bytes(photo.source);
      const res = await fetch(`/api/admin/upload/${id}/photo/${encodeURIComponent(photo.dest)}`, {
        method: "PUT",
        headers: { "Content-Type": mimeFor(photo.dest) },
        body: bytes,
      });
      if (!res.ok) throw new Error(await errorText(res, `photo ${photo.dest}`));
      progress(++done, total, `Uploading photos… ${done - 1} of ${result.photos.length}`);
    });

    // 3 — the pointer swap that makes it all live at once
    progress(total, total, "Publishing…");
    await api("POST", `/api/admin/upload/${id}/publish`, { stats: result.stats });

    $("bar-fill").style.width = "100%";
    $("status").className = "status ok";
    $("status").textContent =
      `Published. ${result.stats.people} people and ${result.stats.photos} photos are live now.`;
    btn.textContent = "Published ✓";
    await loadStatus();
  } catch (err) {
    console.error(err);
    $("status").className = "status bad";
    $("status").textContent = err.message;
    btn.disabled = false;
    btn.textContent = "Try publishing again";
  }
});

function progress(done, total, label) {
  $("bar-fill").style.width = `${Math.round((done / total) * 100)}%`;
  $("status").className = "status";
  $("status").textContent = label;
}

/* run `worker` over items, at most `limit` in flight at a time */
async function pool(items, limit, worker) {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await worker(items[i], i);
    }
  });
  await Promise.all(runners);
}


/* ============================================================
   name + logo

   These are site settings, not tree data: they live under their
   own key in storage, apply the moment they are saved, and are
   untouched by uploads and rollbacks.
   ============================================================ */

const logoBox = $("logo-box");
const logoFile = $("logo-file");
let logoPresent = false;   // is a custom logo currently set?

function showLogo(url) {
  logoPresent = !!url;
  const img = $("logo-img"), ph = $("logo-placeholder");
  if (url) {
    img.src = url;
    img.classList.remove("hidden");
    ph.classList.add("hidden");
  } else {
    img.removeAttribute("src");
    img.classList.add("hidden");
    ph.classList.remove("hidden");
  }
  $("logo-remove").classList.toggle("hidden", !url);
}

function identityStatus(text, kind = "") {
  const el = $("identity-status");
  el.className = "status" + (kind ? " " + kind : "");
  el.textContent = text;
}

async function loadIdentity() {
  try {
    const s = await api("GET", "/api/admin/settings");
    $("site-title").value = s.title || "";
    showLogo(s.logo ? s.logo.url : null);
  } catch (err) {
    identityStatus(err.message, "bad");
  }
}

/* repaint this page's own top bar, so a rename is visible immediately */
async function refreshTopBar() {
  await loadBranding();
  applyBranding("Family Tree", "Upload");
}

$("save-identity").addEventListener("click", async () => {
  const btn = $("save-identity");
  btn.disabled = true;
  identityStatus("Saving…");
  try {
    await api("PUT", "/api/admin/settings", { title: $("site-title").value });
    await refreshTopBar();
    identityStatus("Saved — every page shows this name now.", "ok");
  } catch (err) {
    identityStatus(err.message, "bad");
  }
  btn.disabled = false;
});

$("logo-pick").addEventListener("click", () => logoFile.click());
logoBox.addEventListener("click", () => logoFile.click());
logoBox.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); logoFile.click(); }
});
["dragenter", "dragover"].forEach(ev =>
  logoBox.addEventListener(ev, (e) => { e.preventDefault(); logoBox.classList.add("over"); }));
["dragleave", "drop"].forEach(ev =>
  logoBox.addEventListener(ev, (e) => { e.preventDefault(); logoBox.classList.remove("over"); }));
logoBox.addEventListener("drop", (e) => {
  const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if (f) uploadLogo(f);
});
logoFile.addEventListener("change", () => {
  if (logoFile.files[0]) uploadLogo(logoFile.files[0]);
});

async function uploadLogo(file) {
  if (!file.type.startsWith("image/")) {
    identityStatus("That is not an image file.", "bad");
    return;
  }
  identityStatus(`Uploading ${file.name}…`);
  try {
    const res = await fetch("/api/admin/logo", {
      method: "PUT",
      headers: { "Content-Type": file.type },
      body: file,
    });
    if (!res.ok) throw new Error(await errorText(res, "the logo"));
    const body = await res.json();
    showLogo(body.url);
    await refreshTopBar();
    identityStatus(`Logo set (${fmtSize(body.bytes)}).`, "ok");
  } catch (err) {
    identityStatus(err.message, "bad");
  }
  logoFile.value = "";   // let the same file be picked again after a failure
}

$("logo-remove").addEventListener("click", async () => {
  if (!logoPresent) return;
  identityStatus("Removing…");
  try {
    await api("DELETE", "/api/admin/logo");
    showLogo(null);
    await refreshTopBar();
    identityStatus("Back to the built-in tree icon.", "ok");
  } catch (err) {
    identityStatus(err.message, "bad");
  }
});

/* ------------------------------------------------------- live status */

async function loadStatus() {
  try {
    const s = await api("GET", "/api/admin/status");
    const table = $("versions");
    const tbody = table.querySelector("tbody");
    tbody.innerHTML = "";

    if (!s.current?.version) {
      $("current-line").textContent =
        `Nothing uploaded yet — the site is showing the sample family. Storage: ${s.storage.toUpperCase()}.`;
      table.classList.add("hidden");
      return;
    }

    const st = s.current.stats || {};
    $("current-line").textContent =
      `Live since ${fmtWhen(s.current.publishedAt)} — ` +
      `${st.people ?? "?"} people, ${st.photos ?? "?"} photos. ` +
      (s.current.editedAt ? `Edited ${fmtWhen(s.current.editedAt)}. ` : "") +
      `Storage: ${s.storage.toUpperCase()}.`;

    s.versions.forEach(v => {
      const tr = document.createElement("tr");
      tr.innerHTML =
        `<td>${fmtWhen(v.when)} ${v.active ? '<span class="pill">live</span>' : ""}</td>` +
        `<td>${v.objects} file${v.objects === 1 ? "" : "s"} · ${fmtSize(v.bytes)}</td>` +
        `<td style="text-align:right"></td>`;
      if (!v.active) {
        const b = document.createElement("button");
        b.className = "btn-ghost";
        b.textContent = "Roll back to this";
        b.addEventListener("click", async () => {
          b.disabled = true;
          b.textContent = "Switching…";
          try {
            await api("POST", "/api/admin/activate", { id: v.id });
            await loadStatus();
loadIdentity();
refreshTopBar();
          } catch (err) {
            b.disabled = false;
            b.textContent = "Failed — retry";
            console.error(err);
          }
        });
        tr.lastElementChild.appendChild(b);
      }
      tbody.appendChild(tr);
    });
    table.classList.remove("hidden");
  } catch (err) {
    $("current-line").textContent = "Could not load the current status: " + err.message;
  }
}

/* ------------------------------------------------------------- plumbing */

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(await errorText(res, path));
  return res.json();
}

async function errorText(res, what) {
  if (res.status === 401 || res.status === 403) {
    return "Your session expired — reload the page and sign in again.";
  }
  const body = await res.json().catch(() => null);
  return (body && body.error) || `${what} failed (HTTP ${res.status}).`;
}

function mimeFor(name) {
  const ext = name.split(".").pop().toLowerCase();
  return {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
    webp: "image/webp", gif: "image/gif",
  }[ext] || "image/jpeg";
}

/* "0.0 MB" reads as nothing at all — show whichever unit has real digits */
function fmtSize(bytes) {
  if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + " MB";
  if (bytes >= 1024) return Math.round(bytes / 1024) + " KB";
  return bytes + " B";
}

function fmtWhen(iso) {
  if (!iso) return "unknown";
  const d = new Date(iso);
  return isNaN(d) ? iso : d.toLocaleString(undefined, {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

loadStatus();
loadIdentity();
refreshTopBar();
