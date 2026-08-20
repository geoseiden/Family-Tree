/* ============================================================
   auth.js — the password gate.

   The whole site is private, so every request except the login
   page itself must carry a valid session cookie. The cookie is a
   signed token, not a stored session: there is nothing to keep in
   a database, and nothing an attacker can forge without the key.

     token  =  <scope>.<expiry>.<HMAC-SHA256 of "scope.expiry">

   Two passwords, two scopes:
     SITE_PASSWORD   -> scope "view"   (see the tree)
     ADMIN_PASSWORD  -> scope "admin"  (see the tree AND upload)

   Both are Worker secrets — set with `wrangler secret put`, never
   committed. Changing either one invalidates every existing
   session, because the signing key is derived from them.
   ============================================================ */

const COOKIE = "ft_session";
const SESSION_DAYS = 30;
const enc = new TextEncoder();

/* Signing key. SESSION_SECRET is optional: without it we derive the key
   from the passwords, which conveniently means rotating a password also
   logs everyone out. */
async function signingKey(env) {
  const material = env.SESSION_SECRET ||
    `${env.SITE_PASSWORD || ""}|${env.ADMIN_PASSWORD || ""}|ft-session-v1`;
  return crypto.subtle.importKey(
    "raw", enc.encode(material), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
}

function b64url(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(key, message) {
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}

/* Compare without leaking where two strings first differ. Both sides are
   hashed with a fresh random key first, so lengths match and the raw
   values never drive the comparison. */
async function safeEqual(a, b) {
  const key = await crypto.subtle.importKey(
    "raw", crypto.getRandomValues(new Uint8Array(32)),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const [x, y] = await Promise.all([hmac(key, String(a)), hmac(key, String(b))]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

/* password -> scope, or null if it matches neither */
export async function scopeForPassword(env, password) {
  if (!password) return null;
  if (env.ADMIN_PASSWORD && await safeEqual(password, env.ADMIN_PASSWORD)) return "admin";
  if (env.SITE_PASSWORD && await safeEqual(password, env.SITE_PASSWORD)) return "view";
  return null;
}

export async function makeToken(env, scope) {
  const exp = Date.now() + SESSION_DAYS * 86400_000;
  const body = `${scope}.${exp}`;
  return `${body}.${await hmac(await signingKey(env), body)}`;
}

/* -> "view" | "admin" | null */
export async function verifyToken(env, token) {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [scope, exp, sig] = parts;
  if (scope !== "view" && scope !== "admin") return null;
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now()) return null;
  const expected = await hmac(await signingKey(env), `${scope}.${exp}`);
  return (await safeEqual(sig, expected)) ? scope : null;
}

export function readCookie(request, name = COOKIE) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

export function sessionCookie(token) {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

export function clearedCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

/* -> "view" | "admin" | null for the request in hand */
export async function authenticate(request, env) {
  return verifyToken(env, readCookie(request));
}
