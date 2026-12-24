# PowerShell Academy

A phone-first web app that teaches PowerShell to help desk technicians, from zero to reading and auditing admin scripts. Plain HTML, CSS and JavaScript: no framework, no build step, no backend. Installable and works offline.

Status: milestones 1 to 7 are done. Part A (sections 1 to 4) is practiced in the simulated terminal; Part B (sections 5 to 8) adds scripting: the simulator runs `if`, loops, `switch`, functions and `try`/`catch`, so you can type multi-line scripts and "Write the script" tickets are graded by running them, plus Order the steps / Fix the script exercises and script-review bosses; Part C (sections 9 to 13: diagnostics, networking, remoting and RMM, Active Directory and Microsoft 365, capstone review) is read-and-review only, with lab-only warnings. XP, ranks, a day streak (one missed day is forgiven), badges and a Review queue (missed quiz questions return after 1, 3 and 7 days). Items not checked in real PowerShell are flagged in the app and listed in `VERIFY.md`. See `PLAN.md`.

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

- `lessons[].steps[]` of type `text`, `code` (Copy and Try it), `predict` (Predict the output), `idea` (Make it stick), `warning`, or `yourturn`.
- `yourturn` is a typing task: the learner types their own command in a terminal and it is graded on the **result** with the same `checks` as help desk tickets (`src/engine/grader.js`), so any correct way of writing it passes. Fields: `id` (starts with the section id), `task`, `checks` (each with a `label` and a specific `fail` message), two `hints`, `solution`, `explain`, `xp`, optional `setup`; plus `alternatives` and `wrong` lists that `tests/content/yourturn.test.js` runs. Next stays off until it is passed or "Show me" was used. Progress is saved in `state.turns`.
  Every step needs `"source"` or `"verify": true`.
- `quiz` (5 to 8 questions), `pbqs` (help desk tickets) and `boss`. Tickets are graded by `checks`:
  machine state (service status, path exists, file contains text, current folder), commands used (or forbidden),
  or output ("last output equals this command's output", `"any": true` for any output during the attempt,
  or "last output contains this text" / `"equals"` it). Script tickets (sections 5 to 8) add `syntax` (the script uses If, Foreach, Try...),
  `defined` (a function exists), `call` (run an expression after the learner's script and compare) and `variant`
  (set a variable, re-run the learner's last script, compare: checks it works for other values). See `src/engine/grader.js`.
  A lesson or ticket `setup` can set service states, the starting folder and run set-up commands.
- `danger`: Spot the Danger scripts. Each line has `code` and `risk` (`"high"`, `"medium"` or `null`);
  risky lines need `why` and a question `q` (`q`, `options`, `answer`). Explanations use verified facts only.
- `exercises` (Part B and C): `"type": "order"` (`steps` in the right order, optional `alsoAccept` orders,
  `"code": true` to show steps as script lines) or `"type": "fix"` (`lines`, `broken` line index, `fixes`, `answer`).
  A Part B/C `boss` has `"type": "review"` and 3 to 4 `stages`, each an order or fix exercise.
- In a section that is not live, a step whose source is `golden:<case>` must show exactly that case's `cmd`,
  and a predict answer must equal its captured output (`tests/content/partbc.test.js`).
- `"labOnly": true` sections (9 to 12) start with a warning step carrying the brief's lab-only sentence.
- A `code` step with `"tryIt": false` is shown but not run (for example the registry, which the simulator does not have).
- `"live": true` turns on Try it and the terminal for that section.

The tests run every `code` step in the simulator, check that every simulated `predict` answer
equals the simulator's real output, that every ticket's `solution` passes while doing nothing fails,
and that every Spot the Danger script is well formed.

## Re-capturing real PowerShell output

`tests/golden/capture.ps1` runs the commands in `tests/golden/cases.json` in real PowerShell and saves
the output. `-Only id1,id2` re-captures some cases. On Windows, run it in both shells (it says how at the top);
each run writes its own folder, so nothing is overwritten.

`tests/golden/windows-check.ps1` checks the few items still marked `verify` (see `VERIFY.md`). It only reads,
and writes a report to `tests/golden/out/windows-check-<version>.txt`. Run it on Windows in both shells.

## Where progress is stored

In `localStorage` under keys starting with `psacademy:v1:`. Nothing else on the origin is read or cleared. Back up from **Profile**.

## Exams (midterm and section exam)

A section may add `exams` and an `examBank` to its JSON (no code change):

- `exams`: `{ id, kind: 'midterm'|'final', title, after (midterm only: the last lesson of the first half), perLesson (default 2), xp }`.
- `examBank`: typed questions `{ id, lesson, task, setup?, checks, solution, alternatives, wrong, explain, source }`, graded like Your turn. Keep at least `perLesson + 1` per covered lesson so a retake differs.
- Rules (`src/engine/exams.js`): pass = 85% and at least one right answer for every covered lesson; no hints. The second half of the lessons stays locked until the midterm is passed; the next section stays locked until the final is passed; after 3 failed attempts in a row "Unlock anyway" is offered (no XP). A section without `exams` keeps the old rule (all lessons done).
- `skip`: lesson ids the exam does not ask about (look-only lessons).
- Saved in `state.exams` (included in backups). The in-progress draw is saved, so leaving the app does not re-roll it.
- `tests/content/exams.test.js` runs every bank question like a Your turn step.

## v0.23.0: typed practice everywhere, shorter exams, more simulator
- **Typed practice.** Every lesson added in v0.20-0.22 and every original look-only lesson (s09-s13) now has a typed Your turn and typed exam questions. Where the simulator cannot run the command, the answer is checked by its text (`typed` check), not run.
- **Exams are capped at 15 questions.** With many lessons, each gets one question and spare places go to random lessons. A lesson with only one question cannot fail the exam by itself.
- **Daily drill** now includes the look-only sections.
- **Simulator additions:** `-f`, `-is`/`-isnot`/`-as`, `[Math]::` and other static members, here-strings, `>`, `>>`, `2>` redirection, `Get-Alias`, `Get-Verb`, `Split-Path`, `Tee-Object`, `Write-Warning`, `Write-Verbose`.

## v0.24.0: section 6 split, practice for every lesson, online checks
- **Section 6 is now two sections.** "6. Functions" (functions, parameters, return, -WhatIf, short form, validation) and "6b. Reliable scripts" (id `s15`, shown as 6b: scripts and execution policy, output streams, housekeeping, logging and running twice, modules and scope, keys, schedules). Lesson ids are unchanged so saved progress stays valid; exam and quiz ids moved to `s15-`. Each has its own midterm and final. A section may set an optional `display` label.
- **Every lesson now has a Your turn step** (typed where the simulator cannot run the command).
- Items flagged "verify" were checked against Microsoft's docs; see VERIFY.md.

## v0.25.0: full screen
A ⛶ button (top right) switches the Fullscreen API on and off; it is hidden where the browser has no such API (iPhone Safari) or the app is already installed. The manifest asks installed copies to open full screen (`display_override`), falling back to standalone.

## v0.26.0: section 4 split
"3b. Variables and text" (id `s16`: variables, escapes, methods, split/join/replace, -f and type checks, environment variables) now comes before "4. Filtering and formatting" (comparison, patterns, dates, Where-Object, ForEach-Object, Format). Lesson ids are unchanged so saved progress stays; quiz and exam ids in the moved lessons use `s16-`.

## v0.27.0: instant exam feedback
Midterms and section exams now show right or wrong after every answer, with one good command (or the right option), why, and the source, then a Next button. The score, pass rule and revisit list still come at the end. A saved attempt that is resumed on a feedback screen shows it again instead of allowing a second try.

## v0.28.0: no typo-fixing questions
Questions no longer ask you to fix a misspelled command, parameter or path. They now ask for real commands: naming `-Name`, listing a folder to check real file names, and using `Get-Command` to see what exists. Error demos use a command or parameter that does not exist (`Get-Weather`, `-Color`) instead of a misspelling.

## v0.29.0: harder ranks, a drill grind for the last tier
Ranks now sit at 0 / 1,400 / 3,600 / 7,000 / 8,000 XP (the whole course pays about 8,700). Finishing the course lands you at Junior Sysadmin (the second highest rank). Sysadmin also needs 480 XP from Daily drills (3 XP per right answer, 6 questions = 18) and Reviews (2 XP): about 27 full drills, and a perfect course cannot skip it. The Profile tab shows the drill XP so far. "Sysadmin Apprentice" is now "Junior Sysadmin". Drill XP was not tracked before this version, so it starts counting from 0.

## XP, levels and badges (v0.15.0)

- Skills pay more than reading: a lesson 5 XP, a Your turn step 10 XP first try with no hints (a hint costs 10, never below 5; Show me pays 1), tickets and bosses as before, midterm 50 and section exam 100 XP scaled by the score (best only). Quizzes are an optional warm-up (5 per right answer).
- Ranks (`src/engine/gamify.js`): Tier 1 Tech 0, Tier 1.5 1,400, Tier 2 3,600, Junior Sysadmin 7,000, Sysadmin 8,000 XP **plus 480 XP earned from Daily drills and Reviews**, with numbered levels 1-20 between them (level 20 only at Sysadmin). A test checks that the top rank is reachable and not too easy.
- Mastery stars per section (on the section screen): 1 = exam passed, 2 = best 90%+, 3 = 90%+ on the first attempt and no Show me used in that section's Your turn steps.
- Badges: one "Section N complete" per section (needs the section exam), "Typed it yourself", "Midterm passed", "Sharp", "Clean sheet", "Comeback", "Part A mastered", "It stuck" (25 graduated from Review), 14-day streak; "Perfect quiz" now counts a first attempt only.
- Review takes missed exam questions and Your turn steps where Show me was used, as typed questions with a terminal.

## Exams for the look-only sections (v0.16.0)

Sections 9 to 13 cannot be practiced in the app, so their section exams are **multiple choice**: an `examBank` entry with `options` and `answer` instead of `checks` (fields `id`, `lesson`, `q`, `code?`, `options`, `answer`, `explain`, `source`). The same rules apply (85%, one right answer per lesson, a retake draws different questions, Unlock anyway after 3 fails), and missed ones come back in Review like quiz questions. Typed questions are not allowed in a `labOnly` section (a test checks this).

## Script-writing readiness (v0.17.0)
An audit against a real "file screenshots by ticket" script found gaps, now filled:
- **s06-l8 "The short function form"**: `function Name($x) { }`, calling without commas, a call inside a sum needs parentheses. 3 Your turn steps, 4 exam questions.
- **s08-l5 "Files in scripts"**: file properties (Name, BaseName, Extension, LastWriteTime), age filters, `-contains` with an array, `"${a}_${b}"`, `Write-Host -NoNewline`. 4 Your turn steps, 4 exam questions.
- **Look-only s06 lessons are examined now** (execution policy, key-reading loop, scheduling) with multiple-choice questions mixed into the s06 exams.
- **Simulator**: setting a file's `LastWriteTime` works; `$x = 'a' -split '_'` and `('a' -split '_')[-1]` keep arrays as arrays like real PowerShell; `Write-Host -NoNewline` joins lines.
- Every Your turn is worth 10 XP now (some were 5).

## Project section: build your screenshot filer (v0.18.0)
Section 14 (listed after section 8, unlocked when section 8's exam is passed) builds a real "file screenshots by ticket" script one tested function at a time: settings and `$DryRun`, ticket check and folder, finding finished files, next-number naming (`12-18-26_1`), move and rename with `try/catch` and a count, deciding what a typed line means, and one full loop cycle. 8 Your turn steps, a midterm and a final (22-question bank, mostly typed).
`tests/golden/project/screenshot-filer.ps1` is the full script; the simulator's output for it is compared with real PowerShell 7.7.1's (`tests/content/project.test.js`).

## Daily drill (v0.19.0)
`#/drill` (the "Daily drill" pill on Learn): 6 typed questions drawn from lessons you have finished, across sections, least recently practised first, skipping anything already waiting in Review. Right = 3 XP; wrong = the item joins Review (back tomorrow). 30 right answers earn a badge. Drill timestamps are kept in `state.drill`.

## Skills-list coverage, Part A (v0.20.0)
Added from a "beginner to intermediate" skills list: s01-l8 aliases, approved verbs and history; s02-l9 redirection and `Split-Path`; s03-l7 `-First/-Last/-Skip/-Unique`, `Tee-Object`, `Out-GridView`; s04-l10 escapes, line breaks, here-strings; s04-l11 the `-f` operator and `-is`/`-as`; s04-l12 environment and automatic variables. Each has multiple-choice exam questions. Examples the practice terminal cannot run yet are shown for reading, with real PowerShell 7.7.1 output where it runs on Linux (golden cases `g-getalias` ... `g-autovars`).

## Skills-list coverage, Part B (v0.21.0)
s05-l6 do-while/do-until; s06-l9 parameter validation and switches; s06-l10 Write-Output/Host/Warning/Verbose; s06-l11 `#Requires`, transcripts, profiles, breakpoints; s06-l12 reliable scripts (logging, safe to run twice, credentials); s06-l13 modules, dot-sourcing and scope; s08-l6 .NET static calls; s08-l7 XML and `ConvertTo-Html`. All have exam questions; examples are shown for reading with real PowerShell 7.7.1 output (golden cases `g-do-loops` ... `g-html`).

## Skills-list coverage, Part C (v0.22.0)
Look-only lessons (labOnly sections, exam questions are multiple choice, commands are from Microsoft docs): s09-l4 `Start-Process` and `Set-Service`; s09-l5 hotfixes, `Get-Package`, winget, msiexec; s09-l6 computer, volume, disk, PnP device and printer info; s09-l7 registry in scripts; s10-l4 adapters, IP configuration, DNS cache; s10-l5 TCP connections; s10-l6 mapped drives; s11-l4 background jobs; s12-l4 local users and groups; s12-l5 ACLs and `whoami`; s12-l6 AD accounts, computers and Group Policy; s13-l3 reviewing AI-written scripts; s13-l4 six capstone briefs.

### Typed practice in the look-only sections (v0.22.0)
Sections 9-12 now have **type-the-command** practice: one "Your turn" step in each new look-only lesson plus two typed exam questions per lesson. The practice terminal cannot run these Windows commands, so a new check kind, `typed`, grades the **text** you type (command name, parameters in any order, case ignored, positional or named, quotes optional). See `typedMatches` in `src/engine/grader.js`. Also: the Markdown renderer now accepts double-backtick code spans, which the escape-character lesson needs.
