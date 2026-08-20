/* ============================================================
   data.js  —  shared data layer used by every page
   Loads data/people.json and derives all relationships.
   No build step, no dependencies. Plain browser globals.
   ============================================================ */

let PEOPLE = [];        // array of person records
let BY_ID = {};         // id -> person
let TREE_TITLE = "Family Tree";

/* Where the data comes from:

     • deployed  -> the Worker serves this URL out of private storage
                    (R2/KV), never out of the deployed files.
     • local     -> the fictional sample tree that ships in the repo.
                    To preview REAL data locally, run `npm run dev` and
                    upload your .dtable at http://localhost:8787/admin —
                    same code path as production. */
async function loadPeople() {
  const res = await fetch("data/people.json", { cache: "no-store" });
  if (!res.ok) throw new Error("Could not load data/people.json (" + res.status + ")");
  const json = await res.json();
  PEOPLE = json.people || [];
  TREE_TITLE = json.title || "Family Tree";
  reindex();
  return PEOPLE;
}

function reindex() {
  BY_ID = {};
  PEOPLE.forEach(p => { BY_ID[p.id] = p; });
}

function getPerson(id) { return id ? BY_ID[id] : null; }

/* ---- relationship derivations (everything is computed) ---- */

function childrenOf(id) {
  return PEOPLE.filter(p => p.fatherId === id || p.motherId === id);
}

function spousesOf(p) {
  return (p.spouses || [])
    .map(s => BY_ID[s.id])
    .filter(Boolean);
}

function spouseStatus(p, spouseId) {
  const s = (p.spouses || []).find(x => x.id === spouseId);
  return s ? s.status : "married";
}

function parentsOf(p) {
  return [p.fatherId, p.motherId].map(id => BY_ID[id]).filter(Boolean);
}

function siblingsOf(p) {
  return PEOPLE.filter(o =>
    o.id !== p.id &&
    ((p.fatherId && o.fatherId === p.fatherId) ||
     (p.motherId && o.motherId === p.motherId))
  );
}

/* Root ancestors: people with no parents recorded, who are not
   only-married-in (in-laws). The tree descends from these. */
function rootsOf() {
  return PEOPLE.filter(p => !p.fatherId && !p.motherId && !p.isInLaw);
}

/* ---- formatting helpers ---- */

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

function fmtDate(s) {
  if (!s) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return s;
  return `${parseInt(m[3],10)} ${MONTHS[parseInt(m[2],10)-1]} ${m[1]}`;
}

function lifeSpan(p) {
  const b = p.dob ? fmtDate(p.dob) : "";
  const d = p.dateOfDeath ? fmtDate(p.dateOfDeath) : "";
  if (!b && !d) return "";
  if (b && d) return `${b} – ${d}`;
  if (b) return `b. ${b}`;
  return `d. ${d}`;
}

function initials(name) {
  return (name || "?")
    .split(/\s+/)
    .slice(0, 2)
    .map(w => w[0] ? w[0].toUpperCase() : "")
    .join("");
}

function isDeceased(p) { return !!p.dateOfDeath; }

/* grey person placeholder (used wherever a photo is missing) */
const SILHOUETTE =
  '<svg viewBox="0 0 24 24"><circle cx="12" cy="8.2" r="4.2"/>' +
  '<path d="M3.8 20.5c0-4.3 3.9-6.6 8.2-6.6s8.2 2.3 8.2 6.6z"/></svg>';
