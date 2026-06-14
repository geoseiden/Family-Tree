#!/usr/bin/env node
/* ============================================================
   dtable-to-json.js
   Converts a SeaTable ".dtable" EXPORT FILE into the website's
   data/people.json (+ copies photos into photos/).

   This is fully decoupled from SeaTable: it reads a file you
   downloaded. No API token, no network, no lock-in.

   A .dtable file is a ZIP containing one root JSON file (all the
   table data) and an asset/ folder (images). This script unzips
   it, walks the People table, and writes the site data.

   Requires Node 18+. Uses the system `unzip` for .dtable files
   (or pass an already-unzipped folder to skip that).

   Usage:
     node tools/dtable-to-json.js  path/to/FamilyTree.dtable
     node tools/dtable-to-json.js  path/to/unzipped-folder/

   Optional env:
     DTABLE_TABLE   (default "People")
     TREE_TITLE     (default "Our Family Tree")
   ============================================================ */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const INPUT = process.argv[2];
const TABLE = process.env.DTABLE_TABLE || "People";
const TITLE = process.env.TREE_TITLE || "Our Family Tree";

if (!INPUT) {
  console.error("Usage: node tools/dtable-to-json.js <file.dtable | unzipped-folder>");
  process.exit(1);
}

const ROOT = path.join(__dirname, "..");
const DATA_FILE = path.join(ROOT, "data", "people.json");
const PHOTO_DIR = path.join(ROOT, "photos");

/* logical field keys (call sites read cell(row, FIELDS.phone)). The actual
   SeaTable column names are matched flexibly via FIELD_ALIASES below, so
   slightly different column names (case, "?", "(...)") still work. */
const FIELDS = {
  name: "name", photo: "photo", phone: "phone", address: "address",
  dob: "dob", dod: "dod", profession: "profession", blood: "blood",
  gender: "gender", inlaw: "inlaw", father: "father", mother: "mother",
  spouses: "spouses", order: "order",
};

/* accepted column-name variants per field, compared after normalising
   (lowercase, drop "(...)" and "?", collapse spaces) */
const FIELD_ALIASES = {
  name: ["name", "full name"],
  photo: ["photo", "picture", "image"],
  phone: ["phone", "phone number"],
  address: ["address"],
  dob: ["date of birth", "dob", "birth date", "born"],
  dod: ["date of death", "dod", "death date", "died"],
  profession: ["profession", "occupation"],
  blood: ["blood group", "blood"],
  gender: ["gender", "sex"],
  inlaw: ["married into family", "married in", "in-law", "inlaw"],
  father: ["father"],
  mother: ["mother"],
  spouses: ["spouses", "spouse"],
  order: ["order", "birth order", "order eldest to youngest"],
};

function normName(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/\(.*?\)/g, "")   // drop "(Eldest to youngest)" etc.
    .replace(/[?]/g, "")
    .trim()
    .replace(/\s+/g, " ");
}

/* ---------- unzip / locate the extracted folder ---------- */
function prepareExtractDir() {
  const stat = fs.statSync(INPUT);
  if (stat.isDirectory()) return { dir: INPUT, cleanup: null };

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ft-dtable-"));
  try {
    execFileSync("unzip", ["-o", "-q", INPUT, "-d", tmp]);
  } catch (e) {
    throw new Error(
      "Could not unzip the .dtable file. Make sure `unzip` is installed, " +
      "or unzip it yourself and pass the folder.\n" + e.message
    );
  }
  return { dir: tmp, cleanup: tmp };
}

/* recursively find the first file with a given basename */
function findFileByName(dir, base) {
  if (!fs.existsSync(dir)) return null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      const hit = findFileByName(full, base);
      if (hit) return hit;
    } else if (e.name === base) {
      return full;
    }
  }
  return null;
}

/* find the root data JSON (a *.json at the top level, not inside asset/) */
function findRootJson(dir) {
  const top = fs.readdirSync(dir, { withFileTypes: true });
  const jsons = top.filter(e => e.isFile() && e.name.toLowerCase().endsWith(".json"));
  // SeaTable's data file is always content.json — never pick forms.json etc.
  const preferred = jsons.find(e => e.name.toLowerCase() === "content.json") || jsons[0];
  if (preferred) return path.join(dir, preferred.name);
  // some exports nest one level (a single folder inside)
  for (const e of top) {
    if (e.isDirectory() && e.name !== "asset" && e.name !== "assets") {
      const inner = findRootJson(path.join(dir, e.name));
      if (inner) return inner;
    }
  }
  throw new Error("No root JSON found inside the .dtable. Is this a valid export?");
}

/* =====================================================================
   ADAPTERS — the two SeaTable encodings the docs don't fully pin down.
   If a real export decodes wrong, these are the only spots to adjust.
   The script prints a diagnostic of the first row so we can verify.
   ===================================================================== */

/* link cell -> array of linked row ids */
function decodeLink(cell) {
  if (!cell) return [];
  const arr = Array.isArray(cell) ? cell : [cell];
  return arr
    .map(x => (typeof x === "string" ? x : x && (x.row_id || x._id || x.id)))
    .filter(Boolean);
}

/* single-select cell -> display text (stored value may be an option id) */
function decodeSelect(col, val) {
  if (val == null || val === "") return "";
  const opts = col && col.data && col.data.options;
  if (Array.isArray(opts)) {
    const o = opts.find(o => o.id === val || o.name === val);
    if (o) return o.name;
  }
  return String(val);
}

/* image cell -> first image url/path string */
function decodeImageRef(cell) {
  if (!cell) return null;
  const arr = Array.isArray(cell) ? cell : [cell];
  if (!arr.length) return null;
  const first = arr[0];
  if (typeof first === "string") return first;
  return first && (first.url || first.path) ? (first.url || first.path) : null;
}
/* ===================================================================== */

/* plain text from a cell — long-text cells are objects like {text, preview, …} */
function txt(v) {
  if (v == null) return "";
  if (typeof v === "object") return String(v.text != null ? v.text : "").trim();
  return String(v).trim();
}

function isoDate(v) {
  if (!v) return "";
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v));
  return m ? m[1] : "";
}
function extFromRef(ref) {
  const m = /\.(png|jpe?g|webp|gif)(\?|$)/i.exec(ref);
  return m ? m[1].toLowerCase().replace("jpeg", "jpg") : "jpg";
}

function main() {
  fs.mkdirSync(PHOTO_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });

  const { dir, cleanup } = prepareExtractDir();
  try {
    const jsonPath = findRootJson(dir);
    const data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    const tables = data.tables || [];
    const table = tables.find(t => t.name === TABLE) || tables[0];
    if (!table) throw new Error("No tables found in the export.");
    console.log(`Reading table "${table.name}" with ${(table.rows || []).length} rows.`);

    // normalised column name -> column; resolve fields through their aliases
    const colByNorm = {};
    (table.columns || []).forEach(c => { colByNorm[normName(c.name)] = c; });
    const colFor = (field) => {
      for (const alias of (FIELD_ALIASES[field] || [field])) {
        if (colByNorm[alias]) return colByNorm[alias];
      }
      return null;
    };
    const cell = (row, field) => {
      const c = colFor(field);
      return c ? row[c.key] : undefined;
    };

    const rows = table.rows || [];

    // ---- relationships live in the top-level `links` section, keyed by
    // each link column's link_id (NOT inside the rows). For a row R:
    //   - a forward column (Father/Mother/Spouse) -> table2_table1_map[R]
    //   - the auto reverse column ("Family Tree Core") -> table1_table2_map[R]
    const linksById = {};
    (data.links || []).forEach(L => { if (L && L._id) linksById[L._id] = L; });
    const resolveLink = (field, row) => {
      const col = colFor(field);
      const linkId = col && col.data && col.data.link_id;
      const L = linkId && linksById[linkId];
      if (L) {
        const back = !!(col.data && col.data.is_linked_back);
        const map = back ? (L.table1_table2_map || {}) : (L.table2_table1_map || {});
        return (map[row._id] || []).slice();
      }
      return decodeLink(cell(row, field)); // fallback: inline cell (older exports)
    };

    // ---- diagnostic: show the first named row's decoded relationships ----
    const sample = rows.find(r => txt(cell(r, FIELDS.name)));
    if (sample) {
      console.log(`\n--- encoding check for: ${txt(cell(sample, FIELDS.name))} ---`);
      console.log("  father resolved ->", JSON.stringify(resolveLink("father", sample)));
      console.log("  mother resolved ->", JSON.stringify(resolveLink("mother", sample)));
      console.log("  spouse resolved ->", JSON.stringify(resolveLink("spouses", sample)));
      ["gender", "blood", "photo"].forEach(k => {
        const c = colFor(k);
        console.log(`  ${k} raw ->`, JSON.stringify(c ? sample[c.key] : undefined));
      });
      console.log("----------------------------------------------------------\n");
    }

    const people = [];
    let linkHits = 0, linkColsPresent = !!(colFor("father") || colFor("spouses"));

    for (const row of rows) {
      const id = row._id;
      const name = txt(cell(row, FIELDS.name));
      if (!name) { console.warn(`  ! skipping row ${id} with no name`); continue; }

      // photo
      let photo = "";
      const ref = decodeImageRef(cell(row, FIELDS.photo));
      if (ref) {
        const base = decodeURIComponent(ref.split("?")[0].split("/").pop());
        const src = findFileByName(dir, base);
        if (src) {
          const dest = `${id}.${extFromRef(ref)}`;
          fs.copyFileSync(src, path.join(PHOTO_DIR, dest));
          photo = `photos/${dest}`;
        } else {
          console.warn(`  ! image file not found in asset folder for ${id}: ${base}`);
        }
      }

      const fathers = resolveLink("father", row);
      const mothers = resolveLink("mother", row);
      const spouseIds = resolveLink("spouses", row);
      linkHits += fathers.length + mothers.length + spouseIds.length;

      const person = {
        id,
        name,
        gender: decodeSelect(colFor("gender"), cell(row, FIELDS.gender)).toLowerCase(),
        photo,
        phone: txt(cell(row, FIELDS.phone)),
        address: txt(cell(row, FIELDS.address)),
        dob: isoDate(cell(row, FIELDS.dob)),
        dateOfDeath: isoDate(cell(row, FIELDS.dod)),
        profession: txt(cell(row, FIELDS.profession)),
        bloodGroup: decodeSelect(colFor("blood"), cell(row, FIELDS.blood)),
        fatherId: fathers[0] || null,
        motherId: mothers[0] || null,
        spouses: spouseIds.map(sid => ({ id: sid, status: "married" })),
        isInLaw: !!cell(row, FIELDS.inlaw),
      };
      const ord = Number(cell(row, FIELDS.order));
      if (Number.isFinite(ord) && ord > 0) person.order = ord; // 0/blank = unset
      people.push(person);
    }

    // symmetric spouses + drop dangling links
    const byId = {};
    people.forEach(p => { byId[p.id] = p; });
    people.forEach(p => p.spouses.forEach(s => {
      const o = byId[s.id];
      if (o && !o.spouses.find(x => x.id === p.id)) o.spouses.push({ id: p.id, status: s.status });
    }));
    people.forEach(p => {
      if (p.fatherId && !byId[p.fatherId]) p.fatherId = null;
      if (p.motherId && !byId[p.motherId]) p.motherId = null;
      p.spouses = p.spouses.filter(s => byId[s.id]);
    });

    fs.writeFileSync(DATA_FILE, JSON.stringify({ title: TITLE, people }, null, 2));
    console.log(`Wrote ${people.length} people to ${path.relative(ROOT, DATA_FILE)}`);

    if (linkColsPresent && linkHits === 0 && people.length > 1) {
      console.warn(
        "\n⚠  Father/Mother/Spouses columns exist but NO links were decoded.\n" +
        "   The link-cell encoding in your export differs from the assumed one.\n" +
        "   Send the 'first-row encoding check' output above to finalize decodeLink()."
      );
    }
  } finally {
    if (cleanup) fs.rmSync(cleanup, { recursive: true, force: true });
  }
}

try { main(); }
catch (err) { console.error("\nERROR:", err.message); process.exit(1); }
