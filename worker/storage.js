/* ============================================================
   storage.js — where the private family data actually lives.

   Everything the Worker stores goes through this one adapter, so
   swapping R2 for Workers KV (or anything else later) is a change
   to this file plus one binding in wrangler.toml — nothing in the
   router or the admin page knows the difference.

   Layout inside the bucket / namespace:

     current                          -> { version, publishedAt, stats }
     versions/<id>/people.json        -> the converted data
     versions/<id>/photos/<file>      -> one object per photo
     settings                         -> { title, logo, updatedAt }
     branding/logo                    -> the uploaded logo image

   `settings` sits OUTSIDE the versions: the family name and logo
   are set on the admin page and survive every upload and rollback.

   Publishing is a pointer swap: a whole upload lands under a new
   version id, and only then does `current` start pointing at it.
   The site is therefore never half-updated, and rolling back is
   just pointing `current` at the previous id.
   ============================================================ */

export function createStore(env) {
  if (env.FT_BUCKET) return r2Store(env.FT_BUCKET);
  if (env.FT_KV) return kvStore(env.FT_KV);
  throw new Error(
    "No storage binding found. Add an [[r2_buckets]] binding named FT_BUCKET " +
    "(or a [[kv_namespaces]] binding named FT_KV) in wrangler.toml."
  );
}

/* ---------------------------------------------------------------- R2 */
function r2Store(bucket) {
  return {
    kind: "r2",

    async get(key) {
      const obj = await bucket.get(key);
      if (!obj) return null;
      return {
        body: obj.body,
        contentType: obj.httpMetadata?.contentType || "application/octet-stream",
        etag: obj.httpEtag,
        size: obj.size,
      };
    },

    async put(key, value, contentType) {
      await bucket.put(key, value, {
        httpMetadata: contentType ? { contentType } : undefined,
      });
    },

    async list(prefix) {
      const out = [];
      let cursor;
      do {
        const page = await bucket.list({ prefix, cursor });
        page.objects.forEach(o => out.push({ key: o.key, size: o.size, uploaded: o.uploaded }));
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return out;
    },

    async delete(keys) {
      // R2 deletes up to 1000 keys per call
      for (let i = 0; i < keys.length; i += 1000) {
        await bucket.delete(keys.slice(i, i + 1000));
      }
    },
  };
}

/* ---------------------------------------------------------------- KV */
function kvStore(ns) {
  return {
    kind: "kv",

    async get(key) {
      const r = await ns.getWithMetadata(key, { type: "stream" });
      if (!r || !r.value) return null;
      return {
        body: r.value,
        contentType: r.metadata?.contentType || "application/octet-stream",
        etag: r.metadata?.etag || null,
        size: r.metadata?.size ?? null,
      };
    },

    async put(key, value, contentType) {
      // KV needs a concrete body (no streams) and caps values at 25 MB
      const buf = value instanceof ArrayBuffer ? value
        : typeof value === "string" ? new TextEncoder().encode(value).buffer
        : await new Response(value).arrayBuffer();
      if (buf.byteLength > 25 * 1024 * 1024) {
        throw new Error(`"${key}" is ${(buf.byteLength / 1048576).toFixed(1)} MB — Workers KV caps a value at 25 MB. Use R2 for photos this large.`);
      }
      await ns.put(key, buf, {
        metadata: { contentType: contentType || "application/octet-stream", size: buf.byteLength },
      });
    },

    async list(prefix) {
      const out = [];
      let cursor;
      do {
        const page = await ns.list({ prefix, cursor });
        page.keys.forEach(k => out.push({ key: k.name, size: k.metadata?.size ?? null }));
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
      return out;
    },

    async delete(keys) {
      for (const k of keys) await ns.delete(k);
    },
  };
}

/* ------------------------------------------------- pointer + versions */

/* `current` changes rarely and is read on every page view, so hold it in
   isolate memory briefly. A stale read lasts at most CURRENT_TTL_MS after
   a publish, on that isolate only. */
const CURRENT_TTL_MS = 10_000;
let cached = { at: 0, value: null };

export async function readCurrent(store, { fresh = false } = {}) {
  const now = Date.now();
  if (!fresh && cached.value !== null && now - cached.at < CURRENT_TTL_MS) {
    return cached.value;
  }
  const obj = await store.get("current");
  let value = null;
  if (obj) {
    try { value = JSON.parse(await new Response(obj.body).text()); }
    catch (_) { value = null; }
  }
  cached = { at: now, value };
  return value;
}

export async function writeCurrent(store, pointer) {
  await store.put("current", JSON.stringify(pointer, null, 2), "application/json");
  cached = { at: Date.now(), value: pointer };
}

export async function listVersions(store) {
  const objects = await store.list("versions/");
  const byId = new Map();
  for (const o of objects) {
    const id = o.key.split("/")[1];
    if (!id) continue;
    const v = byId.get(id) || { id, objects: 0, bytes: 0 };
    v.objects++;
    v.bytes += o.size || 0;
    byId.set(id, v);
  }
  // version ids start with a sortable timestamp, so newest is last
  return [...byId.values()].sort((a, b) => (a.id < b.id ? 1 : -1));
}

export async function deleteVersion(store, id) {
  const objects = await store.list(`versions/${id}/`);
  if (objects.length) await store.delete(objects.map(o => o.key));
  return objects.length;
}

/* ------------------------------------------------------ site settings */

/* The name and logo shown in the top bar. Read on every page view and
   changed about once a year, so the same brief isolate-level cache the
   `current` pointer uses applies here too. */
const SETTINGS_KEY = "settings";
export const LOGO_KEY = "branding/logo";

const SETTINGS_TTL_MS = 10_000;
let cachedSettings = { at: 0, value: null };

export async function readSettings(store, { fresh = false } = {}) {
  const now = Date.now();
  if (!fresh && cachedSettings.value !== null && now - cachedSettings.at < SETTINGS_TTL_MS) {
    return cachedSettings.value;
  }
  const obj = await store.get(SETTINGS_KEY);
  let value = {};
  if (obj) {
    try { value = JSON.parse(await new Response(obj.body).text()) || {}; }
    catch (_) { value = {}; }
  }
  cachedSettings = { at: now, value };
  return value;
}

export async function writeSettings(store, settings) {
  await store.put(SETTINGS_KEY, JSON.stringify(settings, null, 2), "application/json");
  cachedSettings = { at: Date.now(), value: settings };
}
