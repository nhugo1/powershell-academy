# PowerShell Academy: build plan (for review)

Status: waiting for your OK. Nothing else has been built yet.

## 0. What this machine can check (affects the accuracy rules)

| Check | Available? | Plan |
|---|---|---|
| Windows PowerShell 5.1 | No (Linux container) | Can't run it. Anything 5.1-specific is either docs-sourced or flagged `verify`. |
| PowerShell 7 | Not installed, but installable from packages.microsoft.com (allowed) | Install `pwsh` 7 for Linux in M2 and capture golden files from it. |
| Microsoft Learn site | Blocked by this session's network | Use the docs' **source repos on GitHub**, which is the same text Learn publishes: `MicrosoftDocs/PowerShell-Docs` (core cmdlets), `MicrosoftDocs/windows-powershell-docs` (ActiveDirectory etc.), `MicrosoftDocs/office-docs-powershell` (Exchange Online), `microsoftgraph/msgraph-sdk-powershell` (Graph). Every claim records the file it came from. |
| PowerShell source code | Yes (GitHub) | The built-in format views (Get-ChildItem, Get-Process, Get-Service) are defined in C# in `PowerShell/PowerShell`. Used as a source for `views.json` where Linux capture can't help. |

**Important limit of Linux `pwsh`:** it has no `Get-Service`, and `Get-ChildItem` shows Unix columns (UnixMode, User, Group) instead of the Windows `Mode / LastWriteTime / Length / Name` view. So:

- Golden files from Linux are used for platform-neutral behavior: Select/Sort/Where/Measure/Group/ForEach, the 4-vs-5 property table/list rule, Format-Table/List, Get-Member layout, parameter binding errors, ambiguous-prefix errors, `-WhatIf` strings, unknown-command errors.
- Windows-only views (Get-Service, Windows Get-ChildItem, Get-Process on Windows) come from the PowerShell source + docs examples, are marked `"source": "ps-source"`, and are listed in `VERIFY.md` as "checked against source, not run on Windows".
- I'll also write `tests/golden/capture.ps1`. If you run it once on a Windows PC (in both `powershell.exe` and `pwsh`), it produces Windows golden files, and the tests pick them up automatically. Optional.

Each content item carries `source` (`golden:pwsh-7.x`, `docs:<repo path>`, `ps-source:<file>`, `prompt-verified`) or `"verify": true`. A test fails if an item has neither.

## 1. File structure

```
index.html                 app shell, bottom tab bar
manifest.webmanifest       PWA manifest (relative start_url/scope)
sw.js                      versioned cache; deletes only caches with its own prefix
icons/                     192, 512, maskable, apple-touch
css/app.css                dark, high contrast, 390px-first
src/
  main.js                  boot, hash router (#/learn, #/lesson/s01/2/3 ...)
  state/
    keys.js                all storage keys, prefix "psacademy:v1:"
    store.js               load/save one versioned state object, save-on-action
    migrate.js             migrate(oldState) -> current schema
    backup.js              download / Web Share / copy-as-text, import + validate + preview
    persist.js             storage.persist() best effort, standalone detection
  ui/                      one file per screen or widget
    learn.js terminal.js review.js profile.js lesson.js quiz.js
    pbq.js danger.js visualizer.js drawer.js chipbar.js toast.js
  engine/
    content.js             loads /content/index.json and section files
    xp.js ranks.js streak.js badges.js review-queue.js
    grader.js              PBQ grading: final machine state + parsed command checks
  ps/                      the simulated shell (see section 3)
    lexer.js parser.js ast.js evaluator.js binder.js
    format.js views.js errors.js machine.js completion.js
    cmdlets/  services.js processes.js filesystem.js pipeline.js
              format-cmdlets.js help.js misc.js
content/
  index.json               ordered list of sections (adding a section = new JSON file + one entry here)
  section-01.json ... section-13.json
  views.json               predefined per-type views
  machine.json             services, processes, file tree
  strings.json             WhatIf template, terminal banner, shared error templates
  help/                    canned Get-Help text per cmdlet
tests/
  ps/*.test.js             lexer, parser, binder, cmdlets, formatter
  golden/                  captured outputs (version header) + capture.ps1
  content/*.test.js        schema checks; every "Try it" command parses; every simulated
                           Predict-the-output answer matches the simulator's real output;
                           every item has source or verify
  state/*.test.js          migration, backup round trip, import validation
  sw.test.js               every app file is listed in the service worker precache
README.md  VERIFY.md
```

No build step: the service worker's file list is written by hand, and `sw.test.js` fails if a file is missing from it.

## 2. Content schemas (short form)

```jsonc
// section-NN.json
{ "id": "s01", "part": "A", "title": "...", "live": true,      // live = terminal works
  "chips": ["Get-Command", "Get-Help"],                          // extra chip-bar buttons
  "lessons": [ { "id": "s01-l1", "title": "...", "steps": [Step] } ],
  "quiz": [Question], "pbqs": [Pbq], "boss": Boss, "danger": [DangerScript] }

// Step: one concept each
{ "type": "text", "md": "...", "source": "...", "verify": false }
{ "type": "code", "code": "Get-Service -Name Spooler", "tryIt": true, "note51vs7": "..." }
{ "type": "predict", "code": "...", "options": ["...","...","..."], "answer": 1,
  "simulated": true, "explain": "..." }      // simulated:true -> test checks answer == simulator output
{ "type": "warning", "md": "This cannot be practiced in the app..." }

// Question
{ "id": "s01-q3", "q": "...", "options": [...], "answer": 2, "explain": "...", "source": "..." }

// Pbq (sections 1-4): graded on state + command structure
{ "id": "s01-p1", "ticket": "User says printing is stuck...", "setup": { "services": { "Spooler": "Stopped" } },
  "checks": [
    { "kind": "state",   "service": "Spooler", "status": "Running" },
    { "kind": "command", "cmdlet": "Restart-Service", "params": { "Name": "Spooler" }, "optional": true },
    { "kind": "command", "cmdlet": "Remove-Item", "forbid": true } ],
  "hints": ["...", "..."], "xp": 50 }
// Pbq (sections 5-13): { "kind": "fix-script" | "order-steps", ... }

// DangerScript
{ "id": "s05-d1", "title": "AI-written cleanup script",
  "lines": [ { "code": "Remove-Item C:\\Users\\* -Recurse -Force", "risk": "high",
               "why": "...", "q": { "q": "What does -Force add?", "options": [...], "answer": 0 } },
             { "code": "Get-ChildItem C:\\Temp", "risk": null } ] }
```

## 3. Interpreter design (`/src/ps`)

1. **Lexer** (`lexer.js`). Hand-written character scanner. Knows PowerShell's two modes: in *argument mode* (after a command name) a bare word like `Spooler` or `C:\Temp\*.log` is a string and `-Name` is a parameter token; in *expression mode* `5`, `$x`, `'a'`, `-eq` are values/operators. Tokens carry start/end positions for error messages and tab completion.
2. **Parser** (`parser.js`, `ast.js`). Recursive descent. Grammar subset: `statement := assignment | pipeline`; `pipeline := element ('|' element)*`; element is a command (name + args) or an expression; expressions cover operators with PowerShell precedence, `-not`, member access `$_.Status`, method calls, `(...)`, `$(...)`, script blocks `{ }`, arrays `1,2,3`, strings with `$var` / `$($expr)` expansion in double quotes.
3. **Binder** (`binder.js`). Each cmdlet declares its parameters (name, aliases, type, position, switch, pipeline input). Binding order: named (exact, alias, then unique prefix), positional, pipeline. Produces the documented ambiguity error with the matches drawn from the simulator's (smaller) parameter list.
4. **Evaluator** (`evaluator.js`). Walks the AST. Objects are plain JS objects with a hidden type name (e.g. `System.ServiceProcess.ServiceController`) for view lookup and Get-Member. The pipeline runs **stage by stage** and keeps each stage's output array for the visualizer. (Real PowerShell streams objects one at a time; the result is the same for every command we support, and the lesson says so.)
5. **Formatter** (`format.js`, `views.js`). At the end of the pipeline, an implicit Out-Default: if the first object's type has a view in `views.json`, use it; otherwise 4 or fewer properties -> table, 5 or more -> list. Format-Table/List produce format records; anything piped after them shows the "formatting objects" behavior the lesson teaches.
6. **Machine** (`machine.js`). Deep-cloned from `machine.json`; mutating cmdlets change it; reset button reloads it. Separate copy per PBQ.
7. **Errors** (`errors.js`). One template per error type. Default display follows PowerShell 7's error view, with a lesson note that 5.1 shows the longer format (flagged `verify` unless captured).
8. **Completion** (`completion.js`). Tab/chip completes cmdlet names, parameter names for the current cmdlet, and paths.

Out of scope unless you ask (per your prompt): `if`, `foreach`, functions in the interpreter; registry provider.

## 4. Other decisions

- **Routing:** hash routes, so the app works from any subpath and resume is just "restore the last route + step".
- **Streak:** a day counts if you finish any step. The streak survives one missed day; two missed days in a row reset it. Uses the device's local date.
- **Review:** missed question -> due in 1 day; correct -> 3 days; correct -> 7 days; correct again -> retired.
- **Version shown in terminal:** the simulator imitates PowerShell 7 output; differences from 5.1 are called out in lessons.

## 5. Milestones

As in your prompt (M1 to M6), stopping after each. A milestone is "done" only after `node --test` passes and I've run it, and the app has been loaded in headless Chromium at 390px with a screenshot checked.

## 6. Questions for you

1. **Where to deploy for phone testing?** This container is temporary. For you to test on your phone after M1, the code must be pushed to a GitHub repo and served by GitHub Pages. Do you have a repo for this, or should I offer to create one?
2. **OK to install PowerShell 7 (Linux) in this container** for golden capture? It only affects this temporary container.
3. **Windows capture:** do you have a Windows PC where you could run one script later? If not, Windows-only views stay "source-checked, not run".
