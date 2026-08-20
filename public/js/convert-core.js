/* ============================================================
   convert-core.js — the SeaTable → people.json conversion, with
   zero environment assumptions.

   It takes an already-parsed .dtable root JSON plus an index of
   which image files exist, and returns the finished people array
   and the list of photos to copy. It never touches the filesystem
   or the network, so BOTH of these use the exact same logic:

     • tools/dtable-to-json.js  (Node CLI  — reads a real .dtable)
     • js/admin.js             (browser   — reads the upload)

   Loads as a CommonJS module in Node and as a plain <script>
   (global `FTConvert`) in the browser. No build step, as ever.
   ============================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.FTConvert = factory();
})(typeof self !== "undefined" ? self : globalThis, function () {

  /* logical field keys (call sites read cell(row, "phone")). The actual
     SeaTable column names are matched flexibly via FIELD_ALIASES below, so
     slightly different column names (case, "?", "(...)") still work. */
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

  /* =====================================================================
     ADAPTERS — the two SeaTable encodings the docs don't fully pin down.
     If a real export decodes wrong, these are the only spots to adjust.
     The conversion returns a diagnostic of the first row so we can verify.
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

  /* the basename an image cell points at, as it appears in the asset folder */
  function photoBasename(ref) {
    try {
      return decodeURIComponent(ref.split("?")[0].split("/").pop());
    } catch (_) {
      return ref.split("?")[0].split("/").pop();
    }
  }

  /* Pick the root data JSON out of a list of paths inside the .dtable.
     SeaTable's data file is always content.json — never forms.json etc. */
  function pickRootJsonName(names) {
    const top = names.filter(n => !n.includes("/") && /\.json$/i.test(n));
    const preferred = top.find(n => n.toLowerCase() === "content.json") || top[0];
    if (preferred) return preferred;
    // some exports nest one level (a single folder inside)
    const nested = names.filter(n =>
      /\.json$/i.test(n) &&
      n.split("/").length === 2 &&
      !/^assets?\//i.test(n)
    );
    return nested.find(n => /\/content\.json$/i.test(n)) || nested[0] || null;
  }

  /**
   * Convert a parsed .dtable root JSON into the website's data.
   *
   * @param {object}   opts.data        parsed root JSON of the export
   * @param {string}   opts.tableName   table to read (default "People")
   * @param {string}   opts.title       tree title for people.json
   * @param {function} opts.findPhoto   (basename) => sourceRef | null
   *                                    Return anything truthy that lets the
   *                                    caller fetch the bytes later (a path,
   *                                    a zip entry name…), or null if missing.
   * @returns {{ title, people, photos, warnings, diagnostic, stats }}
   */
  function convert(opts) {
    const data = opts.data;
    const tableName = opts.tableName || "People";
    const title = opts.title || "Our Family Tree";
    const findPhoto = opts.findPhoto || (() => null);

    const warnings = [];
    const photos = [];   // { personId, source, dest }

    const tables = data.tables || [];
    const table = tables.find(t => t.name === tableName) || tables[0];
    if (!table) throw new Error("No tables found in the export.");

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

    // ---- diagnostic: the first named row's decoded relationships ----
    let diagnostic = null;
    const sample = rows.find(r => txt(cell(r, "name")));
    if (sample) {
      diagnostic = {
        name: txt(cell(sample, "name")),
        father: resolveLink("father", sample),
        mother: resolveLink("mother", sample),
        spouses: resolveLink("spouses", sample),
        raw: {},
      };
      ["gender", "blood", "photo"].forEach(k => {
        const c = colFor(k);
        diagnostic.raw[k] = c ? sample[c.key] : undefined;
      });
    }

    const people = [];
    let linkHits = 0;
    const linkColsPresent = !!(colFor("father") || colFor("spouses"));
    let missingPhotos = 0;

    for (const row of rows) {
      const id = row._id;
      const name = txt(cell(row, "name"));
      if (!name) { warnings.push(`Skipped row ${id} with no name.`); continue; }

      // photo
      let photo = "";
      const ref = decodeImageRef(cell(row, "photo"));
      if (ref) {
        const base = photoBasename(ref);
        const source = findPhoto(base);
        if (source) {
          const dest = `${id}.${extFromRef(ref)}`;
          photos.push({ personId: id, source, dest });
          photo = `photos/${dest}`;
        } else {
          missingPhotos++;
          warnings.push(`Image file not found in the export for ${name}: ${base}`);
        }
      }

      const fathers = resolveLink("father", row);
      const mothers = resolveLink("mother", row);
      const spouseIds = resolveLink("spouses", row);
      linkHits += fathers.length + mothers.length + spouseIds.length;

      const person = {
        id,
        name,
        gender: decodeSelect(colFor("gender"), cell(row, "gender")).toLowerCase(),
        photo,
        phone: txt(cell(row, "phone")),
        address: txt(cell(row, "address")),
        dob: isoDate(cell(row, "dob")),
        dateOfDeath: isoDate(cell(row, "dod")),
        profession: txt(cell(row, "profession")),
        bloodGroup: decodeSelect(colFor("blood"), cell(row, "blood")),
        fatherId: fathers[0] || null,
        motherId: mothers[0] || null,
        spouses: spouseIds.map(sid => ({ id: sid, status: "married" })),
        isInLaw: !!cell(row, "inlaw"),
      };
      const ord = Number(cell(row, "order"));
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

    if (linkColsPresent && linkHits === 0 && people.length > 1) {
      warnings.push(
        "Father/Mother/Spouses columns exist but NO links were decoded — the " +
        "link encoding in this export differs from the assumed one. Send the " +
        "encoding check to the developer to finalise decodeLink()."
      );
    }

    return {
      title,
      people,
      photos,
      warnings,
      diagnostic,
      stats: {
        table: table.name,
        rows: rows.length,
        people: people.length,
        photos: photos.length,
        missingPhotos,
        links: linkHits,
      },
    };
  }

  return { convert, pickRootJsonName, normName, extFromRef, photoBasename };
});
