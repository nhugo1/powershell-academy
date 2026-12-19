# Items to verify

Everything the app teaches is either checked (a captured PowerShell run, a Microsoft documentation source file, or the list of verified facts in the build brief) or marked `"verify": true` in its content file and listed here.

## Check environment

- PowerShell 7.7.1 on Linux (Ubuntu 24.04) is installed in the build container for golden capture.
- Windows PowerShell 5.1 and PowerShell on Windows: not available yet. A capture script will be provided (`tests/golden/capture.ps1`).
- Documentation: read from Microsoft's documentation source repositories on GitHub (the source of Microsoft Learn), since learn.microsoft.com itself is blocked in the build environment.
- The Windows module docs (Defender, networking, DNS, Active Directory; repository `MicrosoftDocs/windows-powershell-docs`) could not be reached. Content that depends on them is marked `verify`, or uses only the brief's verified facts.

## How the simulator was checked

- `tests/golden/cases.json` lists 144 commands. `tests/golden/capture.ps1` ran each one in real PowerShell 7.7.1 (Linux, a 120-column pseudo-terminal) and saved the output in `tests/golden/out/linux-core-7.7.1/`.
- `tests/ps/golden.test.js` runs the same commands in the simulator and compares the output. **All 140 comparable cases match.** (4 cases are marked `"sim": false`: they only checked a formatting rule.)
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

## Lesson content marked "verify"

| Item | Where | Why not verified |
| --- | --- | --- |
| Windows 10 and 11 come with Windows PowerShell 5.1; PowerShell 7 is a separate install | Section 1, lesson "What PowerShell is" | On the brief's not-verified list |
| Starting/stopping services usually needs "Run as administrator" | Section 1, lesson "Verb-Noun cmdlets" | Not captured (no Windows) |
| 5.1 shows longer multi-line errors | Section 1, lesson "Reading errors" (blue 5.1 box) | 5.1 not captured |
| The default execution policy (depends on Windows edition and Group Policy) | Section 6, lesson "Scripts and execution policy" | On the brief's not-verified list |
| `Set-MpPreference -DisableRealtimeMonitoring` turns off Defender real-time protection | Section 7, Spot the Danger "Speed up script" | Defender module docs are in a repository this build could not reach |
| `Set-ADAccountPassword -Reset -NewPassword` parameters | Section 8, Spot the Danger "Reset everyone at once" | AD module docs not reachable; the brief verifies only the cmdlet name |
| Meaning of the Mode letters (d a r h s) and that 5.1 shows the same four columns | Section 2, lesson "Listing files" | Windows view not captured (Linux shows Unix modes) |

## Open items (not run on Windows yet)

Run `tests/golden/capture.ps1` on Windows in both `powershell.exe` (5.1) and `pwsh` (7) to check these. Output goes to its own folder, so nothing is overwritten.

| Item | Where it is used | Source used now |
| --- | --- | --- |
| Get-Service table (Status 8, Name 18, DisplayName 38, "…" cut) | Terminal, lessons | PowerShell source format views |
| Windows Get-ChildItem view (Mode / LastWriteTime / Length / Name) | Terminal, lessons | PowerShell source, transcribed into `windows-filesystem.format.ps1xml` |
| Get-Process columns on Windows (NPM(K) PM(M) WS(M) CPU(s) Id SI ProcessName) | Terminal | PowerShell source |
| Service error texts (not found, dependents, cannot start) | Terminal | `ServiceResources.resx` in PowerShell source |
| Order of the parameters in ambiguity errors for service cmdlets | Terminal | Microsoft docs order (`orderVerify` in `ps-params.json`) |
| Get-Member heading for services `System.ServiceProcess.ServiceController#StartupType` | Terminal | docs Example 1 (the docs text itself looks like it has a typo) |
| Windows-only provider parameters, e.g. `-Stream` on Get-Content and Remove-Item | Parameter binding | Not simulated |
| Remove-Item on a read-only or protected item: exact Windows error text | Terminal | Marked `verify` in `src/ps/errors.js` |
| Windows PowerShell 5.1 differences: error display (5.1 shows a longer multi-line error), `...` instead of `…`, double formatting in tables | Lessons mention 5.1 differs | Not captured |
| Date/time: .NET puts a narrow no-break space (U+202F) before AM/PM; the simulator shows a normal space | Get-Date, file times | Captured on Linux; Windows depends on regional settings |
| Practice-machine data (which services exist, their states, file times) | Terminal | Made up for practice. It is realistic, not copied from a real PC. |

