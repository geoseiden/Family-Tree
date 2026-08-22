/* ============================================================
   index.js — the Cloudflare Worker.

   Three jobs, in this order:

     1. Gate everything behind the family password (auth.js).
     2. Serve data/people.json and photos/* out of private storage
        (storage.js) instead of out of the repo.
     3. Serve everything else — the HTML/CSS/JS — straight from the
        static assets bundled at deploy time.

   That split is the whole point: the code comes from git, the
   family's actual data never does. GitHub only ever sees the
   fictional sample tree.

   `assets.run_worker_first = true` in wrangler.toml means this
   Worker sees every request before the asset server does, which
   is what lets the password gate cover static files too.
   ============================================================ */

import {
  createStore, readCurrent, writeCurrent, listVersions, deleteVersion,
  readSettings, writeSettings, LOGO_KEY,
} from "./storage.js";
import {
  authenticate, scopeForPassword, makeToken,
  sessionCookie, clearedCookie,
} from "./auth.js";

/** how many old uploads to keep around for rollback */
const KEEP_VERSIONS = 5;

/** the biggest logo we will accept — a top-bar icon, not a poster */
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

/** the biggest single photo the editor will accept (phone cameras are big) */
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

/** an edited tree cannot be endless — a guard against a runaway client */
const MAX_PEOPLE = 5000;

/** image types allowed for the logo */
const LOGO_TYPES = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp",
  "image/gif": "gif", "image/svg+xml": "svg",
};

/** paths reachable without a session */
const PUBLIC_PATHS = new Set(["/login", "/logout", "/login.html"]);

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env, ctx);
    } catch (err) {
      console.error("worker error:", err && err.stack || err);
      return json({ error: String(err && err.message || err) }, 500);
    }
  },
};

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;

  // ---- login / logout (the only doors that open without a session) ----
  if (path === "/login" && request.method === "POST") return handleLogin(request, env);
  if (path === "/logout") {
    return new Response(null, {
      status: 302,
      headers: { Location: "/login", "Set-Cookie": clearedCookie() },
    });
  }

  const scope = await authenticate(request, env);

  if (path === "/login") {
    // Already signed in? Skip the form — UNLESS this is a viewer who was sent
    // here because they need the admin password. Bouncing them onward would
    // put them straight back on the page that rejected them, forever.
    const needsAdmin = url.searchParams.get("need") === "admin";
    if (scope && !(needsAdmin && scope !== "admin")) {
      return Response.redirect(new URL(safeNext(url.searchParams.get("next")), url).toString(), 302);
    }
    return asset(request, env, "/login.html");
  }

  if (!scope && !PUBLIC_PATHS.has(path)) return denied(request, url);

  // ---- admin ----
  if (path === "/admin" || path === "/admin.html") {
    if (scope !== "admin") return denied(request, url, true);
    return asset(request, env, "/admin.html");
  }
  if (path.startsWith("/api/admin/")) {
    if (scope !== "admin") return json({ error: "Admin password required." }, 403);
    return adminApi(request, env, url);
  }

  // ---- the private data ----
  if (path === "/api/settings") return serveSettings(env);
  if (path === "/branding/logo") return serveLogo(request, env);
  if (path === "/data/people.json") return servePeople(request, env);
  if (path.startsWith("/photos/")) return servePhoto(request, env, path.slice("/photos/".length));

  // ---- everything else: the site itself ----
  const res = await asset(request, env);
  return withPrivateCache(res);
}

/* ------------------------------------------------------------ helpers */

function json(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra },
  });
}

function wantsHtml(request) {
  return (request.headers.get("Accept") || "").includes("text/html");
}

function denied(request, url, needsAdmin = false) {
  if (wantsHtml(request)) {
    const next = encodeURIComponent(url.pathname + url.search);
    const why = needsAdmin ? "&need=admin" : "";
    return Response.redirect(new URL(`/login?next=${next}${why}`, url).toString(), 302);
  }
  return json({ error: needsAdmin ? "Admin password required." : "Not signed in." }, 401);
}

/** fetch a file from the deployed static assets */
function asset(request, env, overridePath) {
  if (!overridePath) return env.ASSETS.fetch(request);
  const u = new URL(request.url);
  u.pathname = overridePath;
  u.search = "";
  return env.ASSETS.fetch(new Request(u.toString(), { headers: request.headers }));
}

/** gated content must never be stored in a shared cache */
function withPrivateCache(res) {
  const out = new Response(res.body, res);
  out.headers.set("Cache-Control", "private, max-age=300");
  out.headers.set("X-Robots-Tag", "noindex, nofollow");
  return out;
}

/* -------------------------------------------------------------- login */

async function handleLogin(request, env) {
  if (!env.SITE_PASSWORD && !env.ADMIN_PASSWORD) {
    return json({ error: "No passwords configured. Run: wrangler secret put SITE_PASSWORD" }, 500);
  }

  let password = "", next = "/";
  const ctype = request.headers.get("Content-Type") || "";
  if (ctype.includes("application/json")) {
    const body = await request.json().catch(() => ({}));
    password = body.password || "";
    next = body.next || "/";
  } else {
    const form = await request.formData();
    password = String(form.get("password") || "");
    next = String(form.get("next") || "/");
  }

  const scope = await scopeForPassword(env, password);
  if (!scope) {
    // a small, deliberate pause: makes guessing at the password expensive
    await new Promise(r => setTimeout(r, 600));
    if (ctype.includes("application/json")) return json({ error: "Wrong password." }, 401);
    return Response.redirect(new URL("/login?error=1", request.url).toString(), 302);
  }

  const target = safeNext(next);
  const cookie = sessionCookie(await makeToken(env, scope));

  if (ctype.includes("application/json")) {
    return json({ ok: true, scope, next: target }, 200, { "Set-Cookie": cookie });
  }
  return new Response(null, { status: 302, headers: { Location: target, "Set-Cookie": cookie } });
}

/* ------------------------------------------------ serving the branding */

/* The family name and logo, for the top bar of every page. Readable by
   anyone already signed in — it is not the data, just the letterhead. */
async function serveSettings(env) {
  const settings = await readSettings(createStore(env));
  return json({
    title: settings.title || "",
    // the ?v= stamp is what makes a newly uploaded logo appear at once
    logo: settings.logo ? `/branding/logo?v=${encodeURIComponent(settings.logo.updatedAt || "1")}` : null,
  }, 200, { "Cache-Control": "private, no-cache" });
}

async function serveLogo(request, env) {
  const store = createStore(env);
  const settings = await readSettings(store);
  if (!settings.logo) return new Response("Not found", { status: 404 });

  const obj = await store.get(LOGO_KEY);
  if (!obj) return new Response("Not found", { status: 404 });

  const etag = `"logo-${settings.logo.updatedAt || "1"}"`;
  if (request.headers.get("If-None-Match") === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag } });
  }
  return new Response(obj.body, {
    headers: {
      "Content-Type": settings.logo.contentType || obj.contentType,
      "Cache-Control": "private, max-age=86400",
      "X-Robots-Tag": "noindex, nofollow",
      // an SVG opened directly is a document, not just an image — sandbox it
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "X-Content-Type-Options": "nosniff",
      ETag: etag,
    },
  });
}

/* ---------------------------------------------------- serving the data */

async function servePeople(request, env) {
  const store = createStore(env);
  const current = await readCurrent(store);

  // nothing uploaded yet — fall back to the sample tree shipped in the repo
  if (!current?.version) return withPrivateCache(await asset(request, env));

  const obj = await store.get(`versions/${current.version}/people.json`);
  if (!obj) return withPrivateCache(await asset(request, env));

  const etag = `"${current.version}"`;
  if (request.headers.get("If-None-Match") === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag } });
  }
  return new Response(obj.body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-cache",
      "X-Robots-Tag": "noindex, nofollow",
      ETag: etag,
    },
  });
}

async function servePhoto(request, env, name) {
  if (!isSafePhotoName(name)) return new Response("Not found", { status: 404 });

  const store = createStore(env);
  const current = await readCurrent(store);
  if (current?.version) {
    const obj = await store.get(`versions/${current.version}/photos/${name}`);
    if (obj) {
      const etag = `"${current.version}-${name}"`;
      if (request.headers.get("If-None-Match") === etag) {
        return new Response(null, { status: 304, headers: { ETag: etag } });
      }
      return new Response(obj.body, {
        headers: {
          "Content-Type": obj.contentType,
          "Cache-Control": "private, max-age=86400",
          "X-Robots-Tag": "noindex, nofollow",
          ETag: etag,
        },
      });
    }
  }
  return withPrivateCache(await asset(request, env));
}

function isSafePhotoName(name) {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.(jpg|jpeg|png|webp|gif)$/i.test(name) && !name.includes("..");
}

/* --------------------------------------------------------- admin API */

async function adminApi(request, env, url) {
  const store = createStore(env);
  const path = url.pathname.slice("/api/admin/".length);
  const method = request.method;

  // POST /api/admin/upload/begin -> a fresh version id to upload into
  if (path === "upload/begin" && method === "POST") {
    return json({ id: newVersionId() });
  }

  // PUT /api/admin/upload/<id>/data
  let m = /^upload\/([A-Za-z0-9-]{8,64})\/data$/.exec(path);
  if (m && method === "PUT") {
    const text = await request.text();
    let parsed;
    try { parsed = JSON.parse(text); }
    catch (_) { return json({ error: "Uploaded data is not valid JSON." }, 400); }
    if (!parsed || !Array.isArray(parsed.people)) {
      return json({ error: 'Uploaded data has no "people" array.' }, 400);
    }
    await store.put(`versions/${m[1]}/people.json`, text, "application/json; charset=utf-8");
    return json({ ok: true, people: parsed.people.length });
  }

  // PUT /api/admin/upload/<id>/photo/<name>
  m = /^upload\/([A-Za-z0-9-]{8,64})\/photo\/(.+)$/.exec(path);
  if (m && method === "PUT") {
    const name = decodeURIComponent(m[2]);
    if (!isSafePhotoName(name)) return json({ error: `Rejected photo name: ${name}` }, 400);
    const bytes = await request.arrayBuffer();
    const type = request.headers.get("Content-Type") || "application/octet-stream";
    if (!type.startsWith("image/")) return json({ error: `Rejected non-image upload: ${type}` }, 400);
    await store.put(`versions/${m[1]}/photos/${name}`, bytes, type);
    return json({ ok: true, bytes: bytes.byteLength });
  }

  // POST /api/admin/upload/<id>/publish -> the pointer swap
  m = /^upload\/([A-Za-z0-9-]{8,64})\/publish$/.exec(path);
  if (m && method === "POST") {
    const id = m[1];
    const check = await store.get(`versions/${id}/people.json`);
    if (!check) return json({ error: "Nothing was uploaded for this version." }, 400);

    const body = await request.json().catch(() => ({}));
    await writeCurrent(store, {
      version: id,
      publishedAt: new Date().toISOString(),
      stats: body.stats || {},
    });

    // keep a few old uploads for rollback, bin the rest
    const versions = await listVersions(store);
    const stale = versions.filter(v => v.id !== id).slice(KEEP_VERSIONS - 1);
    for (const v of stale) await deleteVersion(store, v.id);

    return json({ ok: true, version: id, pruned: stale.map(v => v.id) });
  }

  // GET /api/admin/status
  if (path === "status" && method === "GET") {
    const current = await readCurrent(store, { fresh: true });
    const versions = await listVersions(store);
    return json({
      storage: store.kind,
      current,
      versions: versions.map(v => ({
        ...v,
        active: v.id === current?.version,
        when: readVersionDate(v.id),
      })),
    });
  }

  // POST /api/admin/activate  { id }  -> roll back / forward
  if (path === "activate" && method === "POST") {
    const body = await request.json().catch(() => ({}));
    const id = String(body.id || "");
    if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) return json({ error: "Bad version id." }, 400);
    const check = await store.get(`versions/${id}/people.json`);
    if (!check) return json({ error: "That version no longer exists." }, 404);

    // recover the counts from the version itself, so the admin page doesn't
    // report "? people" for everything that was rolled back to
    let stats = { rolledBack: true };
    try {
      const parsed = JSON.parse(await new Response(check.body).text());
      const photos = await store.list(`versions/${id}/photos/`);
      stats = { rolledBack: true, people: parsed.people?.length ?? 0, photos: photos.length };
    } catch (_) { /* counts are cosmetic — never fail a rollback over them */ }

    await writeCurrent(store, { version: id, publishedAt: new Date().toISOString(), stats });
    return json({ ok: true, version: id });
  }

  // ---- the editor ------------------------------------------------------
  // Unlike an import, editing does NOT create a version: it rewrites the
  // people.json of the version that is live, in place. Copying every photo
  // into a fresh version on each save would burn through the Worker's
  // subrequest budget, and an edit is a small correction, not a new tree.
  // The version list therefore stays a history of imports; the "Download a
  // backup" button is the safety net before a big edit.

  // GET /api/admin/data -> the tree as it is live right now
  if (path === "data" && method === "GET") {
    const current = await readCurrent(store, { fresh: true });
    let text = null, version = null;
    if (current?.version) {
      const obj = await store.get(`versions/${current.version}/people.json`);
      if (obj) { text = await new Response(obj.body).text(); version = current.version; }
    }
    if (text === null) {
      // nothing published yet — start from the sample tree the site is showing
      const res = await asset(request, env, "/data/people.json");
      text = res.ok ? await res.text() : '{"people":[]}';
    }
    let parsed;
    try { parsed = JSON.parse(text); } catch (_) { parsed = {}; }
    return json({
      version,
      source: version ? "live" : "sample",
      title: parsed.title || "",
      people: Array.isArray(parsed.people) ? parsed.people : [],
    });
  }

  // PUT /api/admin/data  { people, title } -> save the edited tree
  if (path === "data" && method === "PUT") {
    const body = await request.json().catch(() => null);
    if (!body || !Array.isArray(body.people)) {
      return json({ error: 'Expected a "people" array.' }, 400);
    }
    const problem = checkPeople(body.people);
    if (problem) return json({ error: problem }, 400);

    const id = await workingVersion(request, env, store);
    const payload = JSON.stringify({ title: body.title || "", people: body.people });
    await store.put(`versions/${id}/people.json`, payload, "application/json; charset=utf-8");

    const current = await readCurrent(store, { fresh: true });
    const photos = await store.list(`versions/${id}/photos/`);
    await writeCurrent(store, {
      version: id,
      // "live since" belongs to the import; an edit only adds "edited"
      publishedAt: current?.version === id ? current.publishedAt : new Date().toISOString(),
      editedAt: new Date().toISOString(),
      stats: { ...(current?.version === id ? current.stats : {}), people: body.people.length, photos: photos.length },
    });
    return json({ ok: true, version: id, people: body.people.length });
  }

  // PUT /api/admin/photo/<name> -> one photo, straight into the live version
  m = /^photo\/(.+)$/.exec(path);
  if (m && method === "PUT") {
    const name = decodeURIComponent(m[1]);
    if (!isSafePhotoName(name)) return json({ error: `Rejected photo name: ${name}` }, 400);
    const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (!type.startsWith("image/")) return json({ error: `That is not an image (${type || "no type"}).` }, 400);
    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength) return json({ error: "The image was empty." }, 400);
    if (bytes.byteLength > MAX_PHOTO_BYTES) {
      return json({ error: `That photo is ${(bytes.byteLength / 1048576).toFixed(1)} MB — keep it under 10 MB.` }, 413);
    }
    const id = await workingVersion(request, env, store);
    await store.put(`versions/${id}/photos/${name}`, bytes, type);
    return json({ ok: true, name, path: `photos/${name}`, bytes: bytes.byteLength });
  }

  // GET /api/admin/settings -> what the top bar currently shows
  if (path === "settings" && method === "GET") {
    const settings = await readSettings(store, { fresh: true });
    return json({
      title: settings.title || "",
      logo: settings.logo
        ? { url: `/branding/logo?v=${encodeURIComponent(settings.logo.updatedAt || "1")}`,
            contentType: settings.logo.contentType, bytes: settings.logo.bytes,
            updatedAt: settings.logo.updatedAt }
        : null,
    });
  }

  // PUT /api/admin/settings  { title }  -> rename the tree
  if (path === "settings" && method === "PUT") {
    const body = await request.json().catch(() => ({}));
    const title = String(body.title ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
    const settings = await readSettings(store, { fresh: true });
    await writeSettings(store, { ...settings, title, updatedAt: new Date().toISOString() });
    return json({ ok: true, title });
  }

  // PUT /api/admin/logo  (the image bytes) -> set the logo
  if (path === "logo" && method === "PUT") {
    const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (!LOGO_TYPES[type]) {
      return json({ error: `A logo must be a PNG, JPEG, WebP, GIF or SVG — got "${type || "nothing"}".` }, 400);
    }
    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength) return json({ error: "The logo file was empty." }, 400);
    if (bytes.byteLength > MAX_LOGO_BYTES) {
      return json({ error: `That logo is ${(bytes.byteLength / 1048576).toFixed(1)} MB — keep it under 2 MB.` }, 413);
    }
    await store.put(LOGO_KEY, bytes, type);
    const settings = await readSettings(store, { fresh: true });
    const updatedAt = new Date().toISOString();
    await writeSettings(store, {
      ...settings, updatedAt,
      logo: { contentType: type, bytes: bytes.byteLength, updatedAt },
    });
    return json({ ok: true, bytes: bytes.byteLength, url: `/branding/logo?v=${encodeURIComponent(updatedAt)}` });
  }

  // DELETE /api/admin/logo -> back to the built-in tree icon
  if (path === "logo" && method === "DELETE") {
    const settings = await readSettings(store, { fresh: true });
    await store.delete([LOGO_KEY]);
    await writeSettings(store, { ...settings, logo: null, updatedAt: new Date().toISOString() });
    return json({ ok: true });
  }

  // GET /api/admin/download -> the live people.json, for a local backup
  if (path === "download" && method === "GET") {
    const current = await readCurrent(store, { fresh: true });
    if (!current?.version) return json({ error: "Nothing published yet." }, 404);
    const obj = await store.get(`versions/${current.version}/people.json`);
    if (!obj) return json({ error: "Published data is missing." }, 404);
    return new Response(obj.body, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="people-${current.version}.json"`,
        "Cache-Control": "no-store",
      },
    });
  }

  return json({ error: `Unknown admin endpoint: ${method} ${url.pathname}` }, 404);
}

/* The version the editor writes into: the live one, or a brand-new one
   seeded with whatever the site is showing (the sample) if nothing has ever
   been published. Seeding first means the pointer never points at an empty
   version, so the site is consistent at every moment. */
async function workingVersion(request, env, store) {
  const current = await readCurrent(store, { fresh: true });
  if (current?.version) {
    const has = await store.get(`versions/${current.version}/people.json`);
    if (has) return current.version;
  }
  const id = newVersionId();
  const res = await asset(request, env, "/data/people.json");
  const text = res.ok ? await res.text() : '{"people":[]}';
  await store.put(`versions/${id}/people.json`, text, "application/json; charset=utf-8");
  let people = 0;
  try { people = (JSON.parse(text).people || []).length; } catch (_) {}
  await writeCurrent(store, {
    version: id,
    publishedAt: new Date().toISOString(),
    stats: { people, photos: 0, startedFromSample: true },
  });
  return id;
}

/* Enough validation to keep a broken client from writing a tree the site
   cannot render. Anything subtler is the editor's job. */
function checkPeople(people) {
  if (people.length > MAX_PEOPLE) return `That is ${people.length} people — the limit is ${MAX_PEOPLE}.`;
  const seen = new Set();
  for (const p of people) {
    if (!p || typeof p !== "object") return "One of the records is not an object.";
    const id = p.id;
    if (typeof id !== "string" || !id || id.length > 128 || id.includes("/")) {
      return `A person has an unusable id: ${JSON.stringify(id)}`;
    }
    if (seen.has(id)) return `Two people share the id "${id}".`;
    seen.add(id);
    if (typeof p.name !== "string" || !p.name.trim()) return `The person "${id}" has no name.`;
    if (p.name.length > 200) return `The name of "${id}" is too long.`;
    if (p.spouses !== undefined && !Array.isArray(p.spouses)) return `"${p.name}" has a malformed spouse list.`;
  }
  return null;
}

/* Only ever redirect to a path on this site — never to "//evil.com". */
function safeNext(next) {
  const n = String(next || "/");
  return n.startsWith("/") && !n.startsWith("//") ? n : "/";
}

/* version ids sort chronologically as plain strings: 20260820-143512-a1b2c3 */
function newVersionId() {
  const iso = new Date().toISOString();          // 2026-08-20T14:35:12.345Z
  const stamp = iso.slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 6);
  return `${stamp}-${rand}`;
}

function readVersionDate(id) {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(id);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
}
