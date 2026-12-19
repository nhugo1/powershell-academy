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

What a section file can hold (see `content/section-01.json` and `PLAN.md`):

- `lessons[].steps[]` of type `text`, `code` (Copy and Try it), `predict` (Predict the output) or `warning`.
  Every step needs `"source"` or `"verify": true`.
- `quiz` (5 to 8 questions), `pbqs` (help desk tickets) and `boss`. Tickets are graded by `checks`:
  machine state, commands used (or forbidden), or "last output equals this command's output".
- `"live": true` turns on Try it and the terminal for that section.

The tests run every `code` step in the simulator, check that every simulated `predict` answer
equals the simulator's real output, and that every ticket's `solution` passes while doing nothing fails.

## Re-capturing real PowerShell output

`tests/golden/capture.ps1` runs the commands in `tests/golden/cases.json` in real PowerShell and saves
the output. `-Only id1,id2` re-captures some cases. On Windows, run it in both shells (it says how at the top);
each run writes its own folder, so nothing is overwritten.

## Where progress is stored

In `localStorage` under keys starting with `psacademy:v1:`. Nothing else on the origin is read or cleared. Back up from **Profile**.
