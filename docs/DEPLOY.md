# Deploying to Cloudflare Workers

This puts the family tree on a private URL, with an upload page you can use
from any device, while your code keeps living in a public GitHub repo and the
family's actual data never goes near it.

---

## How the pieces fit

```
   GitHub repo (code only)                    Cloudflare
   ───────────────────────                    ──────────────────────────────

   public/    the website          ─┐
   worker/    the Worker            ├─ git push ─► Actions ─► wrangler deploy
   tools/     the converter         │                             │
   wrangler.toml                   ─┘                             ▼
                                                            ┌───────────┐
   public/data/people.json  ← the FICTIONAL sample only      │  Worker   │
   (no real data is ever committed)                          └─────┬─────┘
                                                                   │
                                          password gate on every request
                                                                   │
                                    ┌──────────────────────────────┴────────┐
                                    │                                       │
                          /  /list  /person                    /data/people.json
                          served from the deploy               /photos/*
                                                               served from R2
                                                                   ▲
                                                                   │
                                              /admin  ── you upload a .dtable here
```

Two rules make the privacy claim actually hold:

1. **Only `public/` is ever deployed.** `.git`, `node_modules`, `wrangler.toml`,
   `.dev.vars`, `local/` and any stray `.dtable` are not inside it, so they
   cannot be published even by a misconfiguration.
2. **Real data only ever enters through `/admin`,** which writes to R2. It is
   never written into a file that git can see.

---

## One-time setup

You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up) and
Node 18+.

### 1. Install and sign in

```bash
npm install
npx wrangler login          # opens a browser
```

### 2. Create the bucket the data will live in

```bash
npx wrangler r2 bucket create family-tree-data
```

> R2's free tier is 10 GB, which is far more than a family tree needs, but
> Cloudflare asks for a card on file before it will enable R2 at all. If you'd
> rather not, see **[Using KV instead](#using-kv-instead-of-r2)** below — it
> needs no card and one line changes.

### 3. Choose the two passwords

```bash
npx wrangler secret put SITE_PASSWORD     # family members type this to view
npx wrangler secret put ADMIN_PASSWORD    # you type this to upload
```

These are stored encrypted at Cloudflare. They are **not** in the repo, and
`wrangler` never writes them to disk. Changing either one signs everyone out.

### 4. Deploy

```bash
npm run deploy
```

Wrangler prints your URL — something like
`https://family-tree.<your-subdomain>.workers.dev`. Open it, enter the family
password, and you'll see the sample Bennett tree.

### 5. Put your own data on it

Go to **`https://your-url/admin`**, sign in with the *admin* password, and drop
your SeaTable `.dtable` export on the page. See
[Uploading data](#uploading-data) below.

### 6. Name it, and give it a logo

The first panel on `/admin` — **Name and logo** — sets what every page shows in
its top-left corner.

- **Family tree name** replaces "Family Tree" in the top bar, in the browser tab
  title, and on every profile page.
- **Logo** replaces the built-in tree icon and becomes the tab icon too. A
  square PNG or SVG is best; the limit is 2 MB. **Remove** puts the built-in
  icon back.

Both are stored under their own key in the bucket, *outside* the versioned
uploads — so they apply the instant you press **Save**, and neither the next
upload nor a rollback disturbs them.

---

## Uploading data

The whole update loop is: **export from SeaTable → drop the file on `/admin`**.

1. In SeaTable: base menu (top-left) → **Export → Export as DTABLE**.
2. Open `https://your-url/admin`.
3. Drag the `.dtable` file in. The page unzips and converts it **in your
   browser** and shows you what it found — how many people, how many photos,
   how many relationships, plus any warnings — before anything is sent.
4. Check the numbers, then press **Publish to the live site**.

Because the conversion happens in the browser, the file itself never leaves
your device; only the finished `people.json` and the photos are uploaded. It
also means this works from a phone, and that a huge export can't time the
Worker out.

### Publishing is atomic

Each upload lands under a new version id, and only when every file is safely
stored does the pointer flip to it. Visitors never see a half-updated tree, and
if an upload fails partway through, the live site is untouched.

The last five uploads are kept. The **What's live right now** panel on `/admin`
lists them with a **Roll back to this** button, so a bad export is one click to
undo. There's also a **Download a backup of people.json** link.

---

## Editing without re-importing

`/admin` has two views. **Import data** is the wholesale path above. **Edit
people** is for everything after it:

- edit any field of any person — name, dates, profession, blood group, phone,
  address, gender, birth order, married-in;
- add a person, or delete one;
- set a father and mother from a dropdown of everyone in the tree (a person's
  own descendants are left out of that list, so a loop cannot be created);
- add and remove spouses, with a status of married / engaged / separated /
  divorced. The link is written to **both** people, and deleting someone clears
  every reference to them;
- upload a photo per person — JPEG, PNG, WebP or GIF, up to 10 MB. Each upload
  gets a fresh filename so a replaced photo is never served from a cache.

Changes are held in the page until you press **Save changes**; photos upload
immediately (they have to exist before the tree can point at them).

**One difference from an import:** an edit rewrites the live version in place
rather than creating a new one, so there is no roll-back for it. Copying every
photo into a fresh version on each save would blow through the Worker's
subrequest budget, and an edit is a correction rather than a new tree. Use
**Download a backup of people.json** before a big editing session.

If nothing has ever been imported, the editor starts from the sample tree and
saving turns it into your first real version — which means you can build a
small tree entirely by hand and skip SeaTable altogether.

---

## Updating the code from git

Deploys run from GitHub Actions on every push to `main`.

1. Create a Cloudflare API token at
   **dash.cloudflare.com → My Profile → API Tokens → Create Token**, using the
   **"Edit Cloudflare Workers"** template.
2. Copy your **Account ID** from the right-hand sidebar of the Workers page.
3. In GitHub: **Settings → Secrets and variables → Actions → New repository
   secret**, and add:

   | Name | Value |
   |------|-------|
   | `CLOUDFLARE_API_TOKEN` | the token from step 1 |
   | `CLOUDFLARE_ACCOUNT_ID` | the account id from step 2 |

Now `git push` redeploys the site. **A deploy never touches your data** — the
family tree lives in R2, and deploys only replace the code in `public/` and
`worker/`. You can redeploy as often as you like without re-uploading anything.

---

## Local development

```bash
npm run dev
```

This runs the real Worker locally at <http://localhost:8787>, including the
password gate and a simulated R2 bucket, so what you test is what you deploy.
It reads passwords from a `.dev.vars` file (gitignored):

```
SITE_PASSWORD=whatever-you-like
ADMIN_PASSWORD=something-else
```

To work with real data locally, upload your `.dtable` at
<http://localhost:8787/admin> — it goes into the local simulated bucket under
`.wrangler/`, not to Cloudflare.

For a quick look at just the sample tree with no Worker at all:

```bash
cd public && python3 -m http.server 8000
```

---

## Using KV instead of R2

Workers KV needs no card on file, but caps a single photo at 25 MB and allows
1000 writes a day on the free plan (one upload = one write per photo).

```bash
npx wrangler kv namespace create FT_DATA
```

Then in `wrangler.toml`, comment out the `[[r2_buckets]]` block and uncomment
the `[[kv_namespaces]]` one, pasting in the id it printed. Nothing else
changes — `worker/storage.js` handles both, and `/admin` will show
`Storage: KV`.

Switching later is equally easy: change the binding, redeploy, and re-upload
your `.dtable` once. There is no data to migrate.

---

## A custom domain

If your domain is on Cloudflare, add this to `wrangler.toml` and redeploy:

```toml
[[routes]]
pattern = "tree.example.com"
custom_domain = true
```

---

## What it costs

Nothing, for a family tree.

| | Free allowance | A family tree uses |
|---|---|---|
| Workers requests | 100,000 / day | a few hundred |
| R2 storage | 10 GB | usually well under 1 GB |
| R2 egress | unlimited, free | — |
| GitHub Actions | 2,000 min / month (free on public repos) | seconds per deploy |

---

## Troubleshooting

**"No storage binding found."**
The R2 bucket doesn't exist yet, or the binding name in `wrangler.toml` doesn't
match. Run `npx wrangler r2 bucket create family-tree-data`.

**"No passwords configured."**
Run the two `wrangler secret put` commands from step 3.

**The tree still shows the Bennett family after uploading.**
That's the sample fallback, which appears when nothing has been published yet.
Check `/admin` — if **What's live right now** says "Nothing uploaded yet", the
publish didn't complete.

**Father/Mother/Spouses came through empty.**
Your export encodes links differently from what the converter assumes. Open the
**Encoding check** section on `/admin` after picking your file and send that
output to whoever maintains `public/js/convert-core.js` — `decodeLink()` is the
one function that needs adjusting.

**A photo is missing.**
The warnings list on `/admin` names every image referenced by a row but absent
from the export. Re-exporting from SeaTable usually fixes it.

**I forgot the admin password.**
Just set it again: `npx wrangler secret put ADMIN_PASSWORD`.
