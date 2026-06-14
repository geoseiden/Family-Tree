# 🌳 Family Tree

> 🤖 **Built entirely with [Claude](https://claude.com/claude-code) (Anthropic's Claude Opus).**
> The full website, the data model, the SeaTable converter, and this documentation
> were designed and written with Claude.

A lightweight, **fully static** family-tree website. No backend, no database, no
build step, no dependencies, no monthly cost. All the data lives in a single
JSON file, and the whole site can be hosted **free forever** on GitHub Pages.

It's designed so a **non-technical family** can contribute data through an online
form, while the site itself stays simple, fast, and self-contained.

![Family tree screenshot](docs/screenshot.png)

---

## ✨ Features

- **Zoomable / pannable tree** — drag to move, scroll or pinch to zoom, smooth
  animated zoom buttons, "View Full Tree" to fit everything on screen.
- **Searchable member list** + an **individual profile page** for every person.
- **Relationships are computed, not entered** — give each person a father,
  mother and spouse, and siblings, cousins, grandparents, aunts/uncles, etc. are
  all derived automatically.
- **Marriage links & multi-generation layout** rendered with clean connectors.
- **Photos**, dates, profession, blood group, address, phone — all optional.
- **One JSON file** is the single source of truth.
- **Modular design** — restyle every card and connector from one config file.
- **Zero dependencies** — plain HTML/CSS/JS. Works by just opening a web server.

---

## 🧱 Tech stack

Plain **HTML + CSS + vanilla JavaScript**. No frameworks, no npm install, no
bundler. The optional data converter (`tools/dtable-to-json.js`) is a single
Node.js script that uses only built-in modules.

---

## 📁 Project structure

```
.
├── index.html            # Zoomable / pannable tree (the "Overview" page)
├── list.html             # Searchable member list
├── person.html           # Individual profile page (person.html?id=…)
├── css/
│   └── style.css         # All styling + the colour theme (CSS variables)
├── js/
│   ├── config.js         # 🎛  Global design knobs (card size, colours, lines)
│   ├── data.js           # Loads people.json + derives relationships
│   ├── tree.js           # Tree layout, rendering, pan/zoom
│   ├── list.js           # Member-list page
│   └── person.js         # Profile page
├── data/
│   └── people.json       # ⭐ THE data — every person + their links
├── photos/               # Photo image files (referenced from people.json)
├── tools/
│   ├── dtable-to-json.js # Converts a SeaTable export → people.json
│   └── SEATABLE_SETUP.md # How to collect data with a SeaTable form
└── docs/screenshot.png
```

---

## 🚀 Quick start (run it locally)

Because the site loads `data/people.json` with `fetch()`, browsers block that
over the `file://` protocol — so serve it with any tiny static server:

```bash
# Python (already installed on most machines)
python3 -m http.server 8000
```

Then open **http://localhost:8000**. That's it — the bundled sample family
(the fictional *Bennett Family*) loads immediately.

> Any static server works (`npx serve`, VS Code "Live Server", etc.). You only
> need a server for local preview; on GitHub Pages it's already HTTP.

---

## 🧠 How it works

Everything is generated from **`data/people.json`**. Each person is one record:

```json
{
  "id": "p7",
  "name": "Michael Bennett",
  "gender": "male",
  "photo": "photos/p7.jpg",
  "phone": "",
  "address": "Riverton",
  "dob": "1982-01-30",
  "dateOfDeath": "",
  "profession": "Architect",
  "bloodGroup": "O+",
  "fatherId": "p3",
  "motherId": "p4",
  "spouses": [{ "id": "p8", "status": "married" }],
  "isInLaw": false
}
```

| Field | Meaning |
|-------|---------|
| `id` | Unique id. Links reference it (never names) → no duplicate-name problems. |
| `name` | The only field that's really required. |
| `gender` | `male` / `female` / `other` — drives son/daughter & brother/sister labels. |
| `photo` | Path to an image in `photos/`, or empty (a silhouette is shown). |
| `phone`, `address`, `dob`, `dateOfDeath`, `profession`, `bloodGroup` | All optional. `dateOfDeath` empty = living. |
| `fatherId`, `motherId` | The person's parents, by `id` (or `null`). |
| `spouses` | List of `{ id, status }` (`married` / `divorced` / `widowed`). |
| `isInLaw` | `true` for someone who married into the family. |
| `order` *(optional)* | A number to order siblings left→right when birth dates are missing. |

**The golden rule:** you only ever record **father, mother, and spouse**.
Every other relationship (siblings, cousins, grandparents, descendants…) is
calculated by the code.

---

## ✍️ Entering your own data

You have two options.

### Option A — Edit `data/people.json` by hand (simplest for developers)

Open the file, copy a record, change the values, and make sure parent/spouse
`id`s point at real people. Refresh the page. Done.

### Option B — A SeaTable form (best for a non-technical family)

If the family will enter their own data, give them an online **SeaTable form**
where Father / Mother / Spouse are **dropdowns of people already added** (so
links stay clean). They never touch code; you periodically export and convert.

Full step-by-step is in **[tools/SEATABLE_SETUP.md](tools/SEATABLE_SETUP.md)**.
In short:

1. The family fills a SeaTable form (link you share).
2. You export the SeaTable base as a **`.dtable`** file (one ZIP containing all
   the data **and** the photos).
3. Convert it into the website:
   ```bash
   node tools/dtable-to-json.js path/to/YourBase.dtable
   ```
   This rewrites `data/people.json` and copies photos into `photos/`.
4. Commit the changes (next section) — the live tree updates.

> The website is **decoupled** from SeaTable: it only ever reads `people.json`.
> Any tool that can produce that format works — swap the converter, keep the site.

---

## 🖼️ Photos

Photos are plain image files in `photos/`, referenced by path from
`people.json` (e.g. `"photo": "photos/p7.jpg"`). If a person has no photo, a
neutral grey silhouette is shown automatically. The SeaTable converter extracts
and saves photos for you; if you're editing by hand, drop images into `photos/`
and point each person's `photo` at them.

---

## 🎨 Customising the look (modular by design)

The whole visual design is controlled from **two** places:

- **`js/config.js`** — card width/height, generation spacing, which fields show
  on a card, connector line colour/width, junction-dot size, and the
  marriage-ring badge. Change a value here → **every** card or line updates.
- **`css/style.css`** — the colour palette lives in CSS variables at the top
  (`:root { --accent: …; --ink: …; --line: … }`). Change the theme in one spot.

There is exactly **one** card template and **one** connector renderer, so the
look stays consistent everywhere.

---

## 🌐 Deploy free on GitHub Pages

1. Push this repository to GitHub (`main` branch).
2. Repo **Settings → Pages → Build and deployment → Source: Deploy from a
   branch**.
3. Branch **`main`**, folder **`/ (root)`** → **Save**.
4. Your site is live at `https://<username>.github.io/<repo>/` within a minute.

No account tiers, no billing, no expiry. To update the data later, replace
`data/people.json` (and any photos) and push again.

---

## 🔧 The converter (`tools/dtable-to-json.js`)

Turns a SeaTable `.dtable` export (or an already-unzipped folder) into
`data/people.json` + `photos/`. Requires **Node 18+** and the `unzip` command
(standard on Linux/macOS).

```bash
node tools/dtable-to-json.js  path/to/YourBase.dtable
# or:  node tools/dtable-to-json.js  path/to/unzipped-folder/
```

It matches SeaTable column names flexibly (case / `?` / `(…)` are ignored, with
aliases like `Phone`/`Phone Number` and `Spouse`/`Spouses`), resolves links by
row-id, maps single-select option ids to their text, and makes spouse links
symmetric. It prints a short "encoding check" so you can verify the first record
decoded correctly.

---

## ❓ Notes & FAQ

- **"The page is blank / unstyled."** You probably opened the file directly
  (`file://`) or the local server isn't running. Serve it (see *Quick start*)
  and hard-refresh (`Ctrl/Cmd + Shift + R`).
- **Big trees (10–12 generations).** The tree can get very wide — use zoom/pan,
  plus the searchable **Members** list and profile pages to navigate.
- **Marriage status per spouse** (divorced/widowed) is stored in `people.json`
  but currently rendered the same; the data is there if you want to style it.
- **The sample data** (`Bennett Family`) is entirely fictional — replace it with
  your own.

---

## 📄 License

MIT — see [LICENSE](LICENSE). Free to use, modify, and distribute. Feel free to
update the copyright line with your name.
