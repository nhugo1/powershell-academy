# PowerShell Academy

A phone-first web app that teaches PowerShell to help desk technicians, from zero to reading and auditing admin scripts. Plain HTML, CSS and JavaScript: no framework, no build step, no backend. Installable and works offline.

Status: milestone 1 (app shell, saving, backups, offline). See `PLAN.md`.

## Run locally

Any static file server works. From this folder:

```
python3 -m http.server 8080
```

Then open http://localhost:8080/. (Opening `index.html` directly from disk will not work: ES modules and the service worker need http.)

## Tests

Node 20 or newer:

```
node --test
```

## Deploy to GitHub Pages

1. Push this folder to a GitHub repo (branch `main`, files at the root).
2. Repo **Settings → Pages → Build and deployment**: Source "Deploy from a branch", branch `main`, folder `/ (root)`.
3. The app is served at `https://<user>.github.io/<repo>/`. All URLs are relative, so the subpath works.

**On every deploy, bump the version** in both `src/version.js` and `sw.js` (a test checks they match). Phones then download the new files and show an "Update" button. Saved progress is never touched by updates.

## Adding a section

1. Create `content/section-NN.json` (copy an existing one for the shape).
2. Add `{ "id": "sNN", "file": "section-NN.json" }` to `content/index.json`.
3. Add the file to `PRECACHE` in `sw.js` (the tests tell you if you forget), bump the version, run `node --test`.

No JavaScript changes are needed.

## Where progress is stored

In `localStorage` under keys starting with `psacademy:v1:`. Nothing else on the origin is read or cleared. Back up from **Profile**.
