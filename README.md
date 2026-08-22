# 🌳 Family Tree

> 🤖 **Built entirely with [Claude](https://claude.com/claude-code) (Anthropic's Claude Opus).**
> The full website, the data model, the SeaTable converter, and this documentation
> were designed and written with Claude.

A lightweight, **fully static** family-tree website. No backend, no database, no
build step, no dependencies, no monthly cost. All the data lives in a single
JSON file.

Host it two ways:

- **GitHub Pages** — free forever, but everything in it is public.
- **Cloudflare Workers** — password-protected, with an upload page where you
  drop a fresh SeaTable export to update the tree, and **the family's real data
  never enters the git repo**. See **[docs/DEPLOY.md](docs/DEPLOY.md)**.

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
- **Light and dark mode** — follows the device by default, with a toggle in the
  top bar that is remembered on that device.
- **Your own name and logo** — set them on `/admin`; they apply instantly to
  every page and survive uploads and rollbacks (Cloudflare deployments).
- **An admin console with two views** — *Import data* replaces the whole tree
  from a SeaTable export; *Edit people* fixes one record at a time, adds a
  newborn, or attaches a photo, with no export round-trip.
- **Photos**, dates, profession, blood group, address, phone — all optional.
- **One JSON file** is the single source of truth.
- **Modular design** — restyle every card and connector from one config file.
- **Zero dependencies** — plain HTML/CSS/JS. Works by just opening a web server.

---

## 🧱 Tech stack

Plain **HTML + CSS + vanilla JavaScript**. No frameworks, no bundler, no build
step — the browser runs exactly the files in the repo. The converter and the
in-browser ZIP reader are hand-written with zero dependencies.

The only npm dependency in the whole project is **wrangler**, and only if you
deploy to Cloudflare. The Worker itself is three small ES modules.

---

## 📁 Project structure

```
.
├── public/               # ⭐ the website — the ONLY directory ever deployed
│   ├── index.html        #    Zoomable / pannable tree (the "Overview" page)
│   ├── list.html         #    Searchable member list
│   ├── person.html       #    Individual profile page (person.html?id=…)
│   ├── login.html        #    Password gate (self-contained, no dependencies)
│   ├── admin.html        #    Admin console — import a .dtable, or edit people
│   ├── css/style.css     #    All styling + the light/dark themes (CSS variables)
│   ├── js/
│   │   ├── config.js     #    🎛  Global design knobs (card size, colours, lines)
│   │   ├── data.js       #    Loads people.json + derives relationships
│   │   ├── tree.js       #    Tree layout, rendering, pan/zoom
│   │   ├── list.js       #    Member-list page
│   │   ├── person.js     #    Profile page
│   │   ├── admin.js      #    Admin: import view (convert + publish) and settings
│   │   ├── admin-edit.js #    Admin: edit view (people, relationships, photos)
│   │   ├── theme.js      #    Light/dark switch (remembers the choice)
│   │   ├── branding.js   #    Family name + logo, fetched from /api/settings
│   │   ├── unzip.js      #    Minimal ZIP reader (reads a .dtable in-browser)
│   │   └── convert-core.js #  SeaTable → people.json, shared by browser + CLI
│   ├── data/people.json  #    The FICTIONAL sample tree (real data never here)
│   └── photos/           #    Photo files for the sample
├── worker/               # The Cloudflare Worker
│   ├── index.js          #    Router: password gate, data routes, admin API
│   ├── auth.js           #    Signed-cookie sessions
│   └── storage.js        #    R2 / KV adapter + atomic version pointer
├── tools/
│   ├── dtable-to-json.js # CLI converter (offline/backup path) → local/
│   └── SEATABLE_SETUP.md # How to collect data with a SeaTable form
├── local/                # gitignored — where the CLI writes REAL data
├── wrangler.toml         # Cloudflare config
└── docs/
    ├── DEPLOY.md         # 🚀 Full Cloudflare setup guide
    └── screenshot.png
```

---

## 🚀 Quick start (run it locally)

Because the site loads `data/people.json` with `fetch()`, browsers block that
over the `file://` protocol — so serve it with any tiny static server:

```bash
cd public
python3 -m http.server 8000
```

Then open **http://localhost:8000**. That's it — the bundled sample family
(the fictional *Bennett Family*) loads immediately.

> Any static server works (`npx serve`, VS Code "Live Server", etc.). You only
> need a server for local preview; once deployed it's already HTTP.
>
> To run the **real** thing locally — password gate, upload page and all —
> use `npm run dev` instead. See [docs/DEPLOY.md](docs/DEPLOY.md).

---

## 🧠 How it works

Everything is generated from **one `people.json`** — served from private
storage on Cloudflare, or from `public/data/people.json` otherwise. Each person is one record:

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

### Option A — Edit `public/data/people.json` by hand (simplest for developers)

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
3. Publish it, whichever way suits you:

   **On Cloudflare (recommended)** — open `https://your-site/admin`, drop the
   `.dtable` on the page, check the summary it shows you, press **Publish**.
   The conversion runs in your browser; the data goes straight to private
   storage and never touches git. Works from a phone.

   **Offline / GitHub Pages** — run the CLI converter:
   ```bash
   node tools/dtable-to-json.js path/to/YourBase.dtable
   ```
   It writes `local/people.json` and `local/photos/`. `local/` is gitignored
   and sits outside `public/`, so real data can't be committed or deployed by
   accident. Copy it into `public/` yourself only if you actually intend the
   tree to be public.

> The website is **decoupled** from SeaTable: it only ever reads `people.json`.
> Any tool that can produce that format works — swap the converter, keep the site.

---

## 🖼️ Photos

Photos are plain image files, referenced by path from
`people.json` (e.g. `"photo": "photos/p7.jpg"`). If a person has no photo, a
neutral grey silhouette is shown automatically. The SeaTable converter extracts
and saves photos for you; if you're editing by hand, drop images into
`public/photos/` and point each person's `photo` at them.

---

## 🎨 Customising the look (modular by design)

The whole visual design is controlled from **two** places:

- **`public/js/config.js`** — card width/height, generation spacing, which fields show
  on a card, connector line colour/width, junction-dot size, and the
  marriage-ring badge. Change a value here → **every** card or line updates.
- **`public/css/style.css`** — the colour palette lives in CSS variables at the top
  (`:root { --accent: …; --ink: …; --line: … }`). Change the theme in one spot.

There is exactly **one** card template and **one** connector renderer, so the
look stays consistent everywhere.

---

## 🌐 Deploying

### Cloudflare Workers — private, with an upload page (recommended)

Full guide: **[docs/DEPLOY.md](docs/DEPLOY.md)**. The short version:

```bash
npm install
npx wrangler login
npx wrangler r2 bucket create family-tree-data
npx wrangler secret put SITE_PASSWORD      # family members type this to view
npx wrangler secret put ADMIN_PASSWORD     # you type this to upload
npm run deploy
```

What you get:

- The whole site sits behind a **family password** — including the JSON and the
  photos, so nothing is reachable by guessing a URL.
- **`/admin`** lets you publish a new `.dtable` from any device. Publishing is
  atomic, the last five uploads are kept, and rolling back is one click.
- **`/admin` also sets the family tree name and logo.** They are stored outside
  the tree data, so a rename or a new logo takes effect at once and is not
  touched by the next upload or a rollback.
- **`/admin` has an *Edit people* view** for the corrections that follow an
  import: edit any field, add or delete a person, link parents and spouses, and
  upload photos one at a time. Spouse links are written to both people and
  deleting someone clears every reference to them.
- **`git push` redeploys the code** via GitHub Actions and **never touches your
  data** — only the fictional sample tree is ever in the repo.

### GitHub Pages — public, zero setup

1. Push this repository to GitHub (`main` branch).
2. Repo **Settings → Pages → Build and deployment → Source: Deploy from a
   branch**.
3. Branch **`main`**, folder **`/public`** → **Save**.
4. Your site is live at `https://<username>.github.io/<repo>/` within a minute.

No account tiers, no billing, no expiry. **But everything you commit is public**
— including phone numbers and addresses. Only use this for a tree you're happy
for anyone to read.

---

## 🔧 The converter (`tools/dtable-to-json.js`)

Turns a SeaTable `.dtable` export (or an already-unzipped folder) into
`local/people.json` + `local/photos/`. Requires **Node 18+** and the `unzip`
command (standard on Linux/macOS).

Its conversion logic lives in `public/js/convert-core.js`, which the `/admin`
upload page runs too — so uploading in the browser and converting on the
command line produce byte-identical output.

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
- **"It still shows the Bennett family."** That's the sample fallback, shown
  until something is published. Check `/admin`.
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
