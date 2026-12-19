# Records how real Windows shows the tables the terminal simulator copies (VERIFY.md, "Open items").
# (Checks 1 to 3 below were settled from Microsoft Learn text and are only kept for reference.)
# It only READS: it changes no setting, service, account or file
# (except writing its own report next to this script).
#
# Run it in BOTH shells, from the repository folder:
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests\golden\windows-check.ps1
#   pwsh -NoProfile -File tests\golden\windows-check.ps1
# (Bypass applies only to this one process; it changes no machine setting.)
# Then send the report files (tests\golden\out\windows-check-*.txt).

$tag = "$($PSVersionTable.PSEdition)-$($PSVersionTable.PSVersion)"
$report = Join-Path $PSScriptRoot "out\windows-check-$tag.txt"
New-Item -ItemType Directory -Force -Path (Split-Path $report) | Out-Null

& {
  "# windows-check | $tag | $([Environment]::OSVersion.VersionString)"

  "`n== 1. Defender: does Set-MpPreference have -DisableRealtimeMonitoring? (section 7)"
  if (Get-Command Set-MpPreference -ErrorAction SilentlyContinue) {
    (Get-Command Set-MpPreference).Parameters['DisableRealtimeMonitoring'] |
      Select-Object Name, ParameterType | Format-List | Out-String
    Get-Help Set-MpPreference -Parameter DisableRealtimeMonitoring -ErrorAction SilentlyContinue | Out-String
  } else { 'Set-MpPreference not found (Defender module missing).' }

  "`n== 2. ActiveDirectory: does Unlock-ADAccount have -Identity? (sections 8 and 12)"
  if (Get-Command Unlock-ADAccount -ErrorAction SilentlyContinue) {
    Get-Command Unlock-ADAccount -Syntax
  } else { 'ActiveDirectory module not installed (RSAT). Skipped.' }

  "`n== 3. Get-Member heading for a service (terminal simulator)"
  Get-Service -Name Spooler | Get-Member | Out-String -Stream | Select-Object -First 4

  "`n== 4. Default execution policy as this shell sees it (section 6)"
  Get-ExecutionPolicy -List | Out-String

  "`n== 5. Table layouts (terminal simulator)"
  Get-Service | Select-Object -First 5 | Out-String
  Get-Process | Select-Object -First 3 | Out-String
  Get-ChildItem -Path $env:WINDIR | Select-Object -First 5 | Out-String
} *>&1 | Out-File -FilePath $report -Encoding utf8

"Report written to $report"
