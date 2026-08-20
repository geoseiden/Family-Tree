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

   The actual conversion lives in public/js/convert-core.js, which the
   browser upload page (/admin) also uses — so a file uploaded in
   the browser and a file converted here produce identical output.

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
const { convert } = require("../public/js/convert-core.js");

const INPUT = process.argv[2];
const TABLE = process.env.DTABLE_TABLE || "People";
const TITLE = process.env.TREE_TITLE || "Our Family Tree";

if (!INPUT) {
  console.error("Usage: node tools/dtable-to-json.js <file.dtable | unzipped-folder>");
  process.exit(1);
}

const ROOT = path.join(__dirname, "..");

/* Output goes to local/ at the repo root — deliberately OUTSIDE public/,
   which is the only directory that ever gets deployed. Real family data
   therefore cannot be published by a stray config, and it is gitignored so
   it cannot be committed either. Two independent locks, neither of which
   depends on remembering anything.

   This is the offline/backup path. To put data on the live site, upload the
   .dtable at /admin — and to preview it locally, `npm run dev` and upload it
   at http://localhost:8787/admin, which exercises the real code path.

   Set OUT_DIR to write somewhere else. */
const OUT_DIR = process.env.OUT_DIR
  ? path.resolve(process.env.OUT_DIR)
  : path.join(ROOT, "local");
const DATA_FILE = path.join(OUT_DIR, "people.json");
const PHOTO_DIR = path.join(OUT_DIR, "photos");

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

function main() {
  fs.mkdirSync(PHOTO_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });

  const { dir, cleanup } = prepareExtractDir();
  try {
    const jsonPath = findRootJson(dir);
    const data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));

    const result = convert({
      data,
      tableName: TABLE,
      title: TITLE,
      findPhoto: (base) => findFileByName(dir, base),
    });

    console.log(`Reading table "${result.stats.table}" with ${result.stats.rows} rows.`);

    // ---- diagnostic: show the first named row's decoded relationships ----
    const d = result.diagnostic;
    if (d) {
      console.log(`\n--- encoding check for: ${d.name} ---`);
      console.log("  father resolved ->", JSON.stringify(d.father));
      console.log("  mother resolved ->", JSON.stringify(d.mother));
      console.log("  spouse resolved ->", JSON.stringify(d.spouses));
      Object.keys(d.raw).forEach(k => {
        console.log(`  ${k} raw ->`, JSON.stringify(d.raw[k]));
      });
      console.log("----------------------------------------------------------\n");
    }

    // copy the photos the conversion resolved
    for (const ph of result.photos) {
      fs.copyFileSync(ph.source, path.join(PHOTO_DIR, ph.dest));
    }

    fs.writeFileSync(
      DATA_FILE,
      JSON.stringify({ title: result.title, people: result.people }, null, 2)
    );
    console.log(`Wrote ${result.people.length} people to ${path.relative(ROOT, DATA_FILE)}`);
    if (result.photos.length) {
      console.log(`Copied ${result.photos.length} photos into ${path.relative(ROOT, PHOTO_DIR)}/`);
    }

    result.warnings.forEach(w => console.warn("  ! " + w));

    console.log(
      "\nThis output is gitignored — serve the site locally to preview it.\n" +
      "To put it on the live site, upload the .dtable at https://<your-site>/admin."
    );
  } finally {
    if (cleanup) fs.rmSync(cleanup, { recursive: true, force: true });
  }
}

try { main(); }
catch (err) { console.error("\nERROR:", err.message); process.exit(1); }
