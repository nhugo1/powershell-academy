# Items to verify

Everything the app teaches is either checked (a captured PowerShell run, a Microsoft documentation source file, or the list of verified facts in the build brief) or marked `"verify": true` in its content file and listed here.

## Check environment

- PowerShell 7.7.1 on Linux (Ubuntu 24.04) is installed in the build container for golden capture.
- Windows PowerShell 5.1 and PowerShell on Windows: not available in the build environment. Two scripts are ready for a Windows PC: `tests/golden/capture.ps1` (all golden cases) and `tests/golden/windows-check.ps1` (the last flagged items below). Both only read. The three lesson items that once needed it were settled from Microsoft Learn text and PowerShell source, so `windows-check.ps1` now just records the Windows table layouts.
- Documentation: read from Microsoft's documentation source repositories on GitHub (the source of Microsoft Learn), since learn.microsoft.com itself is blocked in the build environment. Used: `MicrosoftDocs/PowerShell-Docs`, `windowsserverdocs`, `SupportArticles-docs` (Microsoft support articles), `entra-docs`, `win32`, `learn` (Learn training modules), `microsoftgraph-docs-powershell` and `microsoftgraph/microsoft-graph-docs-contrib`.
- The Windows module reference (`MicrosoftDocs/windows-powershell-docs`: Defender, networking, DNS, Active Directory cmdlet pages) and the Exchange reference (`office-docs-powershell`) could not be reached. Facts about those cmdlets come from the other repositories above, where Microsoft's articles use them; three items found nowhere stay marked `verify`.

## How the simulator was checked

- `tests/golden/cases.json` lists 229 commands. `tests/golden/capture.ps1` ran each one in real PowerShell 7.7.1 (Linux, a 120-column pseudo-terminal) and saved the output in `tests/golden/out/linux-core-7.7.1/`.
- `tests/ps/golden.test.js` runs the same commands in the simulator and compares the output. **All 161 comparable cases match.** (Cases marked `"sim": false` record lesson facts or Windows-only behavior, not simulator output.)
- Linux has no services and shows Unix file columns. So the capture loads `tests/golden/fixture.ps1`: stand-in `Get-Service`, `Get-Process`, `Get-ChildItem`, `Get-Content` and `Get-Location` functions that return objects with the real Windows type names, so the real formatting views and pipeline cmdlets run on them. Cases marked `"real": true` use the real cmdlets on a real scratch folder instead.
- Version comparison: table cells with decimals show 3 decimals (`900.500`) in PowerShell 7.4.13, 7.5.13, 7.6.10 and 7.7.1.

Facts found while checking (now built in):

- A plain `Sort-Object` is **not stable**: items with equal keys come out in a fixed but scrambled order, because it uses .NET's `List.Sort`. `-Stable`, `-Top` and `-Bottom` keep the input order (source: PowerShell `Sort-Object.cs`). The simulator uses the same algorithm (`src/ps/netsort.js`), checked by case `gsv-sort-status`.
- The children prompt of `Remove-Item` (folder not empty, no `-Recurse`) appears even with `-Confirm:$false` **and even with `-WhatIf`**. With `-WhatIf`, answering Y then prints the "What if" line (cases `rm-children-confirm-false`, `whatif-rm-dir-norecurse-y`).
- Typed parameter prefixes match the cmdlet's own parameters before provider parameters: `Get-ChildItem -Fil` means `-Filter`, not `-File`, and `-F` is ambiguous between `-Filter -Force` only (checked in pwsh 7.7.1).
- `Stop-Service` refuses only if a dependent service is **running** (source: `Service.cs`).
- Tables are fitted to one column less than the console width (119 of 120).
- `Get-ChildItem -Recurse -Name` prints paths relative to the starting folder (`old\a.tmp`), folders before files at each level (source: `FileSystemProvider.cs`; checked in pwsh 7.7.1).
- A command name that is not found is retried with `Get-` in front: `location` runs `Get-Location` (checked in pwsh 7.7.1).
- `Remove-Item` deletes with .NET `File.Delete` / `DirectoryInfo.Delete`: nothing goes to the Recycle Bin (source: `FileSystemProvider.cs`).
- `Stop-Service -WhatIf` prints a "What if" line before checking dependent services, so a piped list of services previews every one (source: `Service.cs`).
- A method name without parentheses does not run the method (`'abc'.ToUpper` lists its definitions; checked in pwsh 7.7.1).
- `Sort-Object -Stable` was added in PowerShell 6.2, so Windows PowerShell 5.1 does not have it (Sort-Object docs).

Part B (sections 5 to 8) is not run in the simulator. Instead, every example whose output a lesson shows is a golden case (`b05-*` to `b08-*` in `cases.json`, marked `"sim": false`), captured in real PowerShell 7.7.1. `tests/content/partbc.test.js` checks that each such lesson step shows exactly the code that was run, and that each "Predict the output" answer is the captured output. Facts found this way:

- `SupportsShouldProcess` (on the brief's not-verified list) works as taught: with `[CmdletBinding(SupportsShouldProcess)]` and `$PSCmdlet.ShouldProcess($Path, 'Delete log')`, `-WhatIf` prints `What if: Performing the operation "Delete log" on target "C:\Logs\old.log".` and the change does not run (cases `b06-whatif`, `b06-whatif-run`).
- `<` in a condition is a parse error ("The '<' operator is reserved for future use."), and so is `==` (cases `b05-lt`, `b05-eqeq`).
- `-ErrorAction Stop` stops the script: the next line does not run (case `b07-stop`). try/catch does not catch a non-terminating error (case `b07-try-nonterm`).
- `Import-Csv` values are strings, so `Where-Object { $_.Locked }` keeps rows whose value is the text "False" (case `b08-false-string`).
- `Export-Csv` in 7.7.1 writes no `#TYPE` line (case `b08-export`); the docs say 5.1 does unless `-NoTypeInformation` is used.

Simulator limits the app tells the learner about (a `[Simulator]` note appears in the terminal):

- `Get-Member` on objects whose full member list is not stored (for example processes) shows only the members the simulator knows.
- `Format-List *` on services shows only the properties the simulator stores.
- `Get-Command` lists only the commands the simulator knows, unless the search is the service noun (that list is complete for PowerShell 7.5 on Windows).

## Still marked "verify"

Nothing in the lessons. (The Windows table layouts and 5.1 formatting under "Open items" below have no flag in the content: they come from PowerShell's source.)

## Checked since milestone 6 (flags removed)

| Item | Where | Source |
| --- | --- | --- |
| Windows PowerShell 5.1 is installed by default on Windows; PowerShell 7 installs side by side | Section 1 | Install PowerShell on Windows (PowerShell-Docs) |
| Only Administrators can start/stop services, and they need an elevated session | Section 1 | Start-Service docs (5.1 and 7.5) |
| 5.1 errors: several lines with `At line:1 char:1` (NormalView); 7 uses ConciseView | Section 1 | about_Preference_Variables (5.1 and 7.5) |
| Mode letters `l d a r h s`; 5.1 shows the same columns | Section 2 | Get-ChildItem docs (5.1 and 7.5) |
| Default execution policy: 5.1 Restricted on clients, RemoteSigned on servers; Unrestricted on Linux/macOS. For 7 the lesson says the docs page contradicts itself (**Default** entry: RemoteSigned on clients and servers; **Undefined** entry and a later section: Restricted on clients) and teaches checking with `Get-ExecutionPolicy -List` | Section 6 | about_Execution_Policies (5.1 and 7.5); `Get-ExecutionPolicy` on Linux (case `vf-execpol-linux`) |
| `Set-ADAccountPassword -Identity -Reset -NewPassword (ConvertTo-SecureString ...)` | Sections 8, 13 | Entra docs: Revoke user access |
| Event levels 1 Critical, 2 Error, 3 Warning, 4 Information | Section 9 | Win32 docs: Windows Event Log LevelType; Get-WinEvent docs |
| `Win32_LogicalDisk` FreeSpace and Size are in bytes | Section 9 | Win32 docs: Win32_LogicalDisk class |
| "Clear the errors" script, now `Get-WinEvent -ListLog * \| ForEach-Object { wevtutil cl $_.LogName }` | Section 9 | wevtutil docs ("Clears events from the specified event log"); Get-WinEvent docs. The old version deleted files in `winevt\Logs`, which could not be checked. |
| Test-NetConnection: `-Port`, TcpTestSucceeded True/False | Section 10 | Windows Server docs: Replace a KMS host |
| Test-NetConnection is not part of PowerShell (absent on Linux) | Section 10 | Case `vf-tnc-linux` |
| TCP port 445 is SMB | Section 10 | Support article: SMB sharing not accessible when TCP port 445 listening |
| Trace route: taught as `Test-Connection -Traceroute` (7) and `tracert`; `Test-NetConnection -TraceRoute` was removed because no source showed it | Section 10 | Test-Connection docs (7.5); tracert docs |
| 5.1 `Test-Connection` uses `-ComputerName`, has no `-TcpPort`/`-Traceroute` | Section 10 | Test-Connection docs (5.1 and 7.5) |
| `Resolve-DnsName -Name`, `Clear-DnsClientCache` (Windows 8 and later), `ipconfig /flushdns` | Section 10 | Entra troubleshooting docs; support article on DFS Namespace; ipconfig docs |
| `Get-NetAdapter \| Disable-NetAdapter`; `Set-DnsClientServerAddress -InterfaceIndex 12 -ServerAddresses ...` | Section 10 | Get-Command docs Example 15; Windows Server Core docs. The script now uses `-InterfaceIndex`, the documented form. |
| The printer exercise (port 9100) became a file-share exercise (port 445): no source for 9100 | Section 10 | as above |
| What `Enable-PSRemoting` does; on by default on Windows Server | Section 11 | Enable-PSRemoting docs |
| RMM: rewritten to make no vendor claims; with `-NonInteractive`, Read-Host fails | Section 11 | Case `vf-readhost-nonint` |
| `Add-LocalGroupMember -Group Administrators`; `Set-NetFirewallProfile -Profile Domain,Public,Private -Enabled False` | Section 11 | Add-LocalGroupMember docs (5.1); support article: Remote Desktop can't connect |
| `Get-ADUser -Identity -Properties` (LockedOut, LastLogonDate) | Section 12 | Learn training: Manage user accounts with PowerShell; PowerShell 101 |
| `Get-ADGroupMember -Identity`; piping members into another AD cmdlet | Sections 12, 13 | Entra docs: Secure computer accounts; Windows Server docs: Deploy Work Folders |
| `Add-ADGroupMember -Identity -Members` | Sections 12, 13 | Support article: gMSA setup and upgrade failures |
| `Connect-MgGraph -Scopes 'User.Read.All'`; User.Create / User.ReadWrite.All for creating users | Section 12 | Connect-MgGraph docs; Graph API: Create user |
| Connect-MsolService and Connect-AzureAD map to Connect-MgGraph; New-AzureADUser to New-MgUser | Section 12 | Graph PowerShell: AzureAD and MSOnline cmdlet map |
| `Set-Mailbox -ForwardingSmtpAddress`, `-DeliverToMailboxAndForward` | Section 12 | Support article: senders not receiving out-of-office notifications |

| Get-Member heading for services is `System.Service.ServiceController#StartupType` (the docs were right; an earlier "correction" to `System.ServiceProcess` was wrong) | Terminal | PowerShell source `Service.cs` (`TypeNames.Insert(0, "System.Service.ServiceController#StartupType")`); Get-Member docs |

| `Set-MpPreference -DisableRealtimeMonitoring` (Boolean, alias `drtm`; `$false` or not given keeps real-time protection on; Microsoft recommends keeping it on) | Section 7 | Microsoft Learn page for Set-MpPreference, pasted by the learner |
| `Unlock-ADAccount -Identity` (position 0, mandatory, accepts pipeline input; DN, GUID, SID or SAM name) | Sections 8 and 12 | Microsoft Learn page for Unlock-ADAccount, pasted by the learner |

## Simulator errors checked since milestone 6

Every simulator error message that was marked `verify` and can run on Linux was captured in pwsh 7.7.1 (cases `vf-*`). Fixed where the simulator was wrong:

- `5 -gt 'abc'` shows `InvalidArgument: Cannot convert value "abc" to type "System.Int32"...` (not "Could not compare").
- Expression errors show their category first (`InvalidArgument:`, `OperationStopped:`), as PowerShell 7 does.
- `-eq` with a name that is not in an enum is just False; only ordering operators (`-gt`, `-lt`) raise an error.
- Broken regex patterns show .NET's wording: `Invalid pattern '[' at offset 1. Unterminated [] set.`
- `'a'..'c'` gives a, b, c in PowerShell 7; `1..'x'` shows `The input string 'x' was not in a correct format.`
- `Measure-Object -Sum` on text writes one error per non-number and still outputs the result, with Sum left empty.
- `Set-Content` on a folder: `Unable to clear content of '...' because it is a directory. Clear-Content is only supported on files.`
- The Get-Help "not found" link had a missing slash.

Still marked `verify` in the simulator code (Windows-only): service start errors, the read-only file error, and regex errors other than the common ones above.

## Found while capturing Part C

- Output from a native program (for example `hostname`) comes back as strings, one per line, not objects (golden case `b10-native`).
- pwsh 7 sets the terminal title with an escape sequence at start-up; `capture.ps1` now strips these so golden files hold only real output.
- Sections 9 to 12 cannot be practiced in the app. Their code steps have Try it turned off, and each section starts with the lab-only warning.

## Scripting in the simulator (milestone 7)

Checked against real PowerShell 7.7.1 (golden cases `b05-*` to `b08-*`, all compared in `tests/ps/golden.test.js`):
`if`/`elseif`/`else`, `foreach`, `for`, `while`, `switch` (including `-Wildcard`), `break`/`continue`, functions
(parameters, defaults, typed parameters, positional binding, `[CmdletBinding(SupportsShouldProcess)]` with `-WhatIf`),
function scope, `try`/`catch [Type]`/`finally`, `-ErrorAction Stop`/`SilentlyContinue`, `-ErrorVariable`, `$Error`,
splatting, the `<` and `==` parse errors, Get-Item, Test-Path, Join-Path, Add-Content, Out-File, Import-Csv,
Export-Csv, ConvertTo-Json (including the depth warning) and ConvertFrom-Json.

Checked in the PowerShell source (`PowerShellCore_format_ps1xml.cs`, `Get-ConciseViewPositionMessage`) and in pwsh 7.7.1:
- The `Line |` display appears for parse errors, for errors in a script file, and when the failing command is on line 2 or later of
  what was typed. The simulator uses exactly that rule (line 1 of typed text gives the short one-line form).
- `ConvertFrom-Json` turns ISO date text without a time zone (`2026-12-19T06:31:00`) into a date, as pwsh 7 does.
- An error caught in `catch` has `FullyQualifiedErrorId`, `CategoryInfo` (and its text form) and `TargetObject` as pwsh reports them for:
  a missing path, `throw`, an unknown command, a bad typed parameter, `[int]` conversion and a null method call. Other errors get a generic
  id (their exception type name), which is not necessarily what real PowerShell shows.

Limits of the simulator (known, not wrong output):
- Step and call-depth limits (500,000 statements, 100 nested calls) are the simulator's, to stop an endless loop on a phone.
- A mandatory parameter asks for its value like PowerShell (golden b06-mandatory-prompt), but the real console also
  echoes your keystrokes, which the simulator does not.
- `ConvertFrom-Json` keeps dates that have a `Z` or an offset as text (real PowerShell makes them dates; the result depends on the time zone).
  Bad JSON gives a simulator note, not PowerShell's own message.
- `Get-Command` does not list your own functions.
- Out-File writes the table text the simulator would print; wide-table wrapping is not modeled.

## Open items (not run on Windows yet)

Run `tests/golden/capture.ps1` on Windows in both `powershell.exe` (5.1) and `pwsh` (7) to check these. Output goes to its own folder, so nothing is overwritten.

| Item | Where it is used | Source used now |
| --- | --- | --- |
| Get-Service table (Status 8, Name 18, DisplayName 38, "…" cut) | Terminal, lessons | PowerShell source format views |
| Windows Get-ChildItem view (Mode / LastWriteTime / Length / Name) | Terminal, lessons | PowerShell source, transcribed into `windows-filesystem.format.ps1xml` |
| Get-Process columns on Windows (NPM(K) PM(M) WS(M) CPU(s) Id SI ProcessName) | Terminal | PowerShell source |
| Service error texts (not found, dependents, cannot start) | Terminal | `ServiceResources.resx` in PowerShell source |
| Order of the parameters in ambiguity errors for service cmdlets | Terminal | Microsoft docs order (`orderVerify` in `ps-params.json`) |
| Windows-only provider parameters, e.g. `-Stream` on Get-Content and Remove-Item | Parameter binding | Not simulated |
| Remove-Item / Set-Content on a read-only or protected item: exact Windows error text | Terminal | Marked `verify` in `src/ps/errors.js` |
| Windows PowerShell 5.1 differences in tables: `...` instead of `…`, number formatting | Terminal | Not captured (the error display difference is now from the docs) |
| Date/time: .NET puts a narrow no-break space (U+202F) before AM/PM; the simulator shows a normal space | Get-Date, file times | Captured on Linux; Windows depends on regional settings |
| Practice-machine data (which services exist, their states, file times) | Terminal | Made up for practice. It is realistic, not copied from a real PC. |


## "Make it stick" steps (v0.9.2)

Lessons now include `idea` steps: analogies and memory tricks (source `app`). They are teaching aids only. Each one restates facts the lesson already sources and adds no new commands, parameters or behaviour. In sections 9-12 (lab-only) they are conceptual metaphors only. If an analogy ever conflicts with a sourced step, the sourced step wins; please report it.

## Gap lessons for real scripts (v0.10.0)

New lessons: s02-l8 (copy, move, rename), s04-l6 to s04-l9 (methods, split/join/replace, patterns, dates) plus `-contains`/`-in` steps in s04-l2, s05-l5 (Start-Sleep and polling), s06-l5 (what a function returns, Out-Null), s06-l6 (reading keys, look only), s06-l7 (scheduling, look only).

**Checked in real PowerShell 7.7.1 (Linux), golden cases `fo-*`, `m-*`, `d-*`, `r-*`, `c-*`, `s-*`, `o-*`, `key-loop`:** every code step that cites a `golden:` case. The key loop was run in a pseudo-terminal with the keys `a`, `b`, `q` typed.

**Checked against the docs (PowerShell-Docs 7.5 and the .NET API docs):** Move-Item (existing folder receives the item; an existing file is an error unless -Force), Rename-Item (cannot move or replace), Start-Sleep (-Seconds fractions from 6.2; 5.1 whole seconds), `$Matches`, Console.KeyAvailable (returns at once; throws if input is redirected) and Console.ReadKey(intercept).

**Task Scheduler (s06-l7), checked 2026-12-20 against Microsoft Learn:** the New-ScheduledTaskAction, New-ScheduledTaskTrigger, Register-ScheduledTask and Unregister-ScheduledTask pages (parameters, `-Daily -At 3am` style, any-trigger-starts-the-task, `-User`, `-RunLevel Limited/Highest`, no compatibility check, `-WhatIf` on Unregister). Not run: these cmdlets are Windows-only, so no real-PowerShell capture exists for them.

**Known simulator limits for these commands:**
- `Start-Sleep` returns at once (it never waits), so a loop that waits for a *clock* deadline would spin. The lessons use counters.
- `Copy-Item` copies files only (not folders). `Rename-Item -NewName` accepts plain text only, not a script block.
- The "already exists" errors for Move-Item and Rename-Item use the Linux wording captured in pwsh 7.7.1; Windows may word them differently. The lesson says to read the message instead of expecting exact text.
- `$Matches` is simulated for numbered groups; its display of named groups is not checked.

## Re-checked against live Microsoft Learn pages (2026-12-20)

- **s12-l3 AzureAD and MSOnline dates:** the lesson said MSOnline would stop "in spring 2025" and AzureAD "after July 1, 2025" (from the build brief). The Learn overview page instead says both were deprecated as of **March 30, 2024** and were to keep working **through March 30, 2025** (MSOnline 1.0.x may be disrupted after June 30, 2024). The lesson now uses the page's wording and tells the learner to check the current page, because those dates have passed.
- The remaining "Open items" above need a real Windows PC (formatting, error text, regional settings). Microsoft's docs do not say what those look like, so they can't be settled online.

## "Your turn" typing steps (v0.11.0)

A new lesson step type where the learner types the command. Each task's expected result is checked in the simulator against the reference answer, and the tests also run alternative correct answers and common wrong answers (see `tests/content/yourturn.test.js`). Every step cites the docs or a golden case for the behavior it tests; anything not verified is marked `verify` in its own step.

### "Your turn" content, sections 1–8 (v0.12.0)

78 typing steps: S1 7, S2 12, S3 11, S4 18, S5 11, S6 4, S7 4, S8 11. Sections 9–12 have none, and a test enforces it.

**Checked in real PowerShell 7.7.1 (Linux), by running each reference answer there and comparing with the simulator:** every step that only uses the language (strings, operators, dates, `if`/`switch`/loops, functions, `try`/`catch`, JSON). The file steps on `C:\ps-test` have golden cases `yt-*` (CSV filter and export, `Out-File -Append`, `Add-Content`, `Test-Path`, `-ErrorVariable`, `try`/`catch` with `-ErrorAction Stop`).

**Checked against the docs only (the task depends on the Windows fixture, so there is no Linux capture):** services (`Get-Service`), the `C:\Logs`, `C:\Temp` and `C:\Users\tech` listings, `Get-Help`/`Get-Command` lookups, `Join-Path` (the Windows `\` result), `Remove-Item`, `Rename-Item`, `Copy-Item` and `Set-Location` on the practice PC. Each step cites its Microsoft Learn page in its `source`.

**Difference found while testing:** in PowerShell 7.7.1 `Export-Csv -NoTypeInformation` prints an *obsolete* warning, because the type line is no longer written. The step `s08-y3` therefore uses plain `Export-Csv` and its explanation says Windows PowerShell 5.1 still needs `-NoTypeInformation`.

**Known grading limits:** a check looks at the result and the syntax the step asked for, not every possible way of writing it. Output checks compare the simulator's output, so a column order that differs (for example a custom object with its properties in another order) is graded as different.

## Exams (v0.13.0 – v0.14.0)

- Sections 1–8 each have a section exam; sections 1–6 also have a midterm (section 7 has 3 lessons and section 8 has 4, so each has only the final). Typed bank questions: s01 21, s02 21, s03 24, s04 27, s05 20, s06 16, s07 12, s08 13. Every reference answer, alternative and wrong answer runs in the simulator (`tests/content/exams.test.js`). The expectations come from the Learn pages cited in each question's `source`; the language-level behaviour is covered by golden cases.
- **Look-only lessons are skipped** by the exams (`skip`): s02-l7 (registry), s06-l3 (execution policy), s06-l6 (key reading) and s06-l7 (scheduled tasks). They stay in the lessons but are not tested, because the simulator cannot grade them.
- **Simulator fixes found while writing them:** `Get-Date -Date '2027-07-04 9:15 AM'` was rejected (golden `d-ampm`); `$global:x` and `$script:x` were treated as plain local variables (golden `scope-global`); and a command with a *hidden* error (`-ErrorAction SilentlyContinue` / `Ignore`) lost its output when graded.
- **Markdown fix:** bold text that wraps inline code showed literal asterisks. It now renders as bold.
- Sections 9–13 have no exams yet (they are look-only and will get multiple-choice exams), so they keep the lessons-only unlock rule.

## XP, levels and badges (v0.15.0)

- Game design only; no PowerShell facts. Rank thresholds were chosen from the course total (about 6,900 XP) and are checked by `tests/engine/gamify.test.js`. Existing progress is not converted: XP earned under the old rules keeps its value.

## Choice exams, sections 9-13 (v0.16.0)

- 58 multiple-choice questions (12 each for sections 9-12, 10 for section 13). Every fact comes from the lesson text and its cited Learn page or golden case; none is new. They cannot be run in the simulator, so there is no automatic check of the PowerShell facts beyond the structure test: re-read them when the lessons change. Expected checks: Level numbers (Get-WinEvent docs), 4 default pings and 5.1 vs 7 parameters (Test-Connection docs), ports 5985/5986 and the encryption statement (WinRM security page), `$Using:` and snapshot output (about_Remote_Variables / about_Remote_Output).

## v0.17.0
- New code steps carry golden cases (`g-shortfn`, `g-parencall`, `g-fileprops`, `g-imagetypes`, `g-fileage`, `g-newname`, `g-nonewline`, `g-underscore`, `arr-keep`, `ts-set`), captured in PowerShell 7.7.1 on Linux. Windows-only items (scheduling, execution policy) remain docs-based multiple choice.
- The unparenthesised call `$total + Get-Double 4` is a parse error in real PowerShell 7.7.1 (checked).

## v0.18.0 (section 14, the project)
- The whole project script was run in real PowerShell 7.7.1 on Linux (path separators swapped, since Windows paths do not exist there) and its output compared with the simulator's (`tests/golden/project/`). Real Windows behaviour of file moves, locked files and `[Console]` key reading is **not** checked here: the key-reading loop is shown for reading only, as in section 6.
- Individual code steps in section 14 use `source: "app"` rather than a golden case, because their `C:\` paths cannot run unchanged on Linux. The cross-check above is the evidence.

## v0.20.0-v0.21.0 (skills-list lessons)
- The VS Code breakpoint wording in s06-l11 was checked against `using-vscode.md` in PowerShell-Docs (select a line, press F9; F5 starts debugging). **Resolved in v0.23.0**; the flag is removed.
- Lessons that show Windows-only commands (`Out-GridView`, `Split-Path` on `C:\` paths, `[System.IO.File]::Exists` on a Windows path, `ping`/`$LASTEXITCODE`) give the expected output from the docs, not from a Windows run.
- Real PowerShell 7.7.1 output (Linux) is used where the command runs there (golden cases); error text for `[ValidateSet]` and `[ValidateRange]` is from that run and matches the 7.x wording only.

## v0.22.0 (look-only lessons, sections 9-13)
- These lessons show Windows-only commands and have no real-PowerShell golden output (the build machine runs Linux). Command names, parameters and documented examples are from Microsoft Learn pages (storage, pnpdevice, printmanagement, nettcpip, netadapter, dnsclient, activedirectory, packagemanagement) and PowerShell-Docs; the local-accounts pages are the 5.1 docs.
- The `net use` Learn page returned 404 when fetched, so `net use` is mentioned as "the classic equivalent" without a quoted example.
- Whether the LocalAccounts module is available in PowerShell 7 was not verified; the lesson tells the learner to check.
- Behaviours stated without a docs quote: `Start-Job` runs in a separate process and does not share session variables; `-Persist` on `New-PSDrive` maps a lasting drive when the name is a drive letter (the docs list -Persist for mapped network drives).

## v0.23.0
- `-f` percent spacing (`26%` vs `26 %`) depends on regional settings; the golden file shows `26%` (PowerShell 7.7.1, Linux). The lesson says so.
- Typed answers are checked by their text only. A correct command written in a very different way may be marked wrong; each question lists alternatives.

## Online check of earlier doubts (v0.23.0)
Checked against MicrosoftDocs/PowerShell-Docs (`main`):
- **`New-PSDrive -Persist`** makes a real Windows mapped drive (needs a drive-letter name and a remote path; saved in Windows, shown by File Explorer and `net use`). Inside a script it only lasts if you add `-Scope Global` or dot-source the script. Lesson text now says so. Confirmed.
- **`Start-Job`** runs in a **separate process** and does not share the parent's variables (`about_Jobs.md`: results are serialized between sessions). Confirmed.
- **`Split-Path` `-Extension` / `-LeafBase`**: present in the 7.5 docs, absent from the 5.1 docs. The lesson's 5.1 versus 7 note is correct. Confirmed.
- **LocalAccounts in PowerShell 7**: the 7.5 docs folder has no page for this module (404), only the 5.1 pages exist. Not confirmed either way, so the lesson keeps its wording "check whether it is available in your PowerShell 7 before relying on it."
