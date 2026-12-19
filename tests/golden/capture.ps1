# Runs every case in cases.json and writes the output to tests/golden/out/<id>.txt.
#   pwsh -NoProfile -File tests/golden/capture.ps1
# On Windows, run it in BOTH shells to also capture Windows results:
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests\golden\capture.ps1
#   pwsh -NoProfile -File tests\golden\capture.ps1
# Output goes to out/<platform>-<version>/, so runs never overwrite each other.
# (Bypass applies only to this one process; it changes no machine setting.)
# To re-capture only some cases:  -Only err-path,gsv-all
param([string[]]$Only)
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot | Split-Path -Parent
$cases = Get-Content -Raw (Join-Path $PSScriptRoot 'cases.json') | ConvertFrom-Json
$isWin = ($PSVersionTable.PSEdition -eq 'Desktop') -or $IsWindows
$plat = if ($isWin) { 'windows' } elseif ($IsMacOS) { 'macos' } else { 'linux' }
$tag = "$plat-$($PSVersionTable.PSEdition.ToLower())-$($PSVersionTable.PSVersion)"
$outDir = Join-Path $PSScriptRoot (Join-Path 'out' $tag)
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

# A real scratch folder for -WhatIf cases, mapped to C:\ps-test in the output.
$scratch = Join-Path ([System.IO.Path]::GetTempPath()) 'psacademy-golden'
function Reset-Scratch {
  Remove-Item -Recurse -Force -LiteralPath $scratch -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force -Path (Join-Path $scratch 'ps-test/archive') | Out-Null
  Set-Content -Path (Join-Path $scratch 'ps-test/date.csv') -Value 'Date,Event'
  Set-Content -Path (Join-Path $scratch 'ps-test/notes.txt') -Value 'Practice'
  Set-Content -Path (Join-Path $scratch 'ps-test/archive/old-report.csv') -Value 'Name,Tickets'
}
function ConvertTo-WinPath([string]$text) {
  $s = [regex]::Escape($scratch.TrimEnd('/', '\'))
  [regex]::Replace($text, "$s([\\/][\w.\-*]+)*", { param($m) 'C:' + $m.Value.Substring($scratch.TrimEnd('/', '\').Length).Replace('/', '\') })
}

$env:POWERSHELL_TELEMETRY_OPTOUT = '1'
$exe = if ($PSVersionTable.PSEdition -eq 'Desktop') { 'powershell.exe' } else { 'pwsh' }
$fixture = Join-Path $PSScriptRoot 'fixture.ps1'
$machine = Join-Path $root 'content/machine.json'

if ($Only) { $Only = $Only -split "," | ForEach-Object Trim; $cases = $cases | Where-Object { $Only -contains $_.id } }
foreach ($c in $cases) {
  Reset-Scratch
  $cmd = $c.cmd
  # `pre`: setup commands run first (for example, creating a CSV file to import).
  # They are not part of the command shown in a lesson.
  if ($c.pre) { $cmd = $c.pre + '; ' + $cmd }
  if ($c.real) { $cmd = $cmd.Replace('C:\ps-test', (Join-Path $scratch 'ps-test')) }
  # Everything on ONE line: PowerShell 7's ConciseView shows a "Line |" block
  # only for errors from scripts or from line 2+, so line 1 matches what a
  # command typed at the prompt shows.
  $unshadow = if ($c.real) { "Remove-Item Function:Get-ChildItem, Function:Get-Content, Function:Get-Location -ErrorAction SilentlyContinue; " } else { '' }
  $line = ". '$fixture' -MachinePath '$machine'; $unshadow$cmd"
  $enc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($line))
  $ni = if ($c.stdin) { '' } else { '-NonInteractive' }
  $stdin = if ($c.stdin) { $c.stdin + "`n" } else { '' }
  if ($isWin) {
    # Windows: a console is attached, so formatting uses its width.
    $raw = $stdin | & $exe -NoProfile $ni -EncodedCommand $enc 2>&1 | Out-String -Width 120
  } else {
    # Linux/macOS: run inside a pseudo-terminal 120 columns wide, like a real console.
    $sh = "stty cols 120 rows 300; $exe -NoProfile $ni -EncodedCommand $enc"
    $raw = $stdin | script -qec $sh /dev/null | Out-String
  }
  # Strip terminal control codes: colors (ESC [ ... letter) and window-title
  # sequences (ESC ] ... BEL), which pwsh can emit around native programs.
  $text = $raw -replace "`e\][^`a]*`a", '' -replace "`e\[[0-9;?]*[A-Za-z]", '' -replace "`r", ''
  $text = ConvertTo-WinPath $text
  $file = Join-Path $outDir "$($c.id).txt"
  # The header is always 2 lines: a multi-line command is shown with \n.
  $header = "# psacademy-golden v1 | $tag | id=$($c.id)`n# cmd: $($c.cmd -replace "`r?`n", '\n')`n"
  [System.IO.File]::WriteAllText($file, $header + $text)
  Write-Host "captured $($c.id)"
}
