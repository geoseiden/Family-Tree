# SeaTable setup (data entry for the family tree)

The family enters data through a **SeaTable form**; you pull it into the website
by exporting the base and uploading that file. SeaTable's free plan (10,000
rows) is plenty. You do this setup once; the family only ever uses the form
link.

---

## 1. Create the base and the "People" table

1. Sign up free at [seatable.com](https://seatable.com) (or use `cloud.seatable.io`).
2. Create a new **Base** → call it e.g. *Family Tree*.
3. Rename the first table to **`People`**.
4. Create these columns **with exactly these names and types** (the converter
   matches on these names):

| Column name | Column type | Notes |
|-------------|-------------|-------|
| `Name` | Text | Required. |
| `Photo` | Image | One photo per person. |
| `Phone` | Text | |
| `Address` | Long text | |
| `Date of birth` | Date | Format `YYYY-MM-DD`. |
| `Date of death` | Date | Blank = living. |
| `Profession` | Text | |
| `Blood group` | Single select | A+, A-, B+, B-, AB+, AB-, O+, O- |
| `Gender` | Single select | male, female, other |
| `Married into family` | Checkbox | Tick for spouses who married in. |
| `Father` | **Link to other records → People** | Limit to **1** linked record. |
| `Mother` | **Link to other records → People** | Limit to **1** linked record. |
| `Spouses` | **Link to other records → People** | Allow **multiple**. |
| `Order` | Number | *Optional* — sibling order (1,2,3…) when birth dates are unknown. |

> `Father`, `Mother`, `Spouses` all link **to the People table itself**. That
> self-link is what gives the form a searchable list of people already added.

---

## 2. Build the form

1. In the table, add a **Form** (top bar → views → **＋ Form**, or the Forms area).
2. Add all the columns above to the form; make only `Name` required.
3. For `Father` / `Mother` / `Spouses`, the form shows a **search box of existing
   people** — exactly the auto-filling dropdown you want.
4. Publish the form and copy its **public link** → send it to the family.

**Tell the family:** enter the **oldest generation first**, so parents already
exist in the Father/Mother search box when their children are added. Pick people
from the list — never type a name twice.

---

## 3. Export the base as a `.dtable` file

No API token needed — the website is built from a downloaded **export file**, so
nothing in the pipeline is tied to SeaTable's servers.

1. Open the base → base name menu (top-left) → **Export → Export as DTABLE**.
2. Save the resulting `YourBase.dtable` file (it's a ZIP containing all the data
   **and the photos**).

> A `.dtable` keeps links by row-id (no duplicate-name problems) and bundles the
> images, so one file carries everything.

---

## 4. Publish the export

### If the site is on Cloudflare (recommended)

1. Open **`https://your-site/admin`** and sign in with the admin password.
2. Drag the `.dtable` file onto the page.
3. It is unzipped and converted **in your browser**, then shows you what it
   found — people, photos, relationships, and any warnings — *before* anything
   is sent.
4. Press **Publish to the live site**.

That's the whole loop. Nothing to install, nothing to commit, and it works from
a phone. Publishing is atomic, so the tree is never half-updated, and the last
five uploads stay available to roll back to.

Re-run it any time the family adds people: export a fresh `.dtable`, drop it on
`/admin`, publish.

> **Check the "Encoding check" panel** the first time. If Father/Mother/Spouses
> come back empty for someone who *does* have relatives, send that panel's
> contents to the developer so the link decoder can be matched to your export.

### Offline alternative (command line)

From the project folder (Node 18+; needs the `unzip` command, standard on
Linux/macOS):

```bash
TREE_TITLE="Our Family Tree" \
node tools/dtable-to-json.js  path/to/YourBase.dtable
```

(You can also unzip the file yourself and pass the **folder** instead of the
`.dtable`.)

This writes `local/people.json` and `local/photos/` — a gitignored folder
outside `public/`, so real family data can't be committed or deployed by
mistake. It prints the same "first-row encoding check".

It runs the identical conversion code as the upload page
(`public/js/convert-core.js`), so both produce the same output.

---

## Notes & limits

- **Free plan:** 10,000 rows + 2 GB storage per base — far more than a family tree
  needs. Photos count toward the 2 GB (the site itself stays light — the converter
  pulls resized copies).
- **Marriage status** (married/divorced/widowed): SeaTable links can't store a
  per-link status, so everyone exports as `married`. Ask the developer if you need
  this (it needs a small extra table + converter tweak).
- **Photos** travel inside the `.dtable` (in its `asset/images/` folder); the
  converter copies them into `photos/`. The site still works without photos
  (it shows initials).
- **Nothing is tied to SeaTable.** The website is built only from the export file.
  If you ever switch tools (Airtable/Baserow export the same way), only the small
  converter changes — the site and the `people.json` format stay identical.
- **Privacy.** On the Cloudflare setup the whole site sits behind a family
  password, and the data lives in private storage that the git repo never sees.
  See [../docs/DEPLOY.md](../docs/DEPLOY.md).
