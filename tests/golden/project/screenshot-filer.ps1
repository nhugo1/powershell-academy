New-Item C:\ps-test\shots -ItemType Directory -Force | Out-Null
New-Item C:\ps-test\in -ItemType Directory -Force | Out-Null
Set-Content C:\ps-test\in\a.png -Value 'a'; Set-Content C:\ps-test\in\b.PNG -Value 'b'; Set-Content C:\ps-test\in\c.txt -Value 'c'; Set-Content C:\ps-test\in\d.png -Value 'd'
(Get-Item C:\ps-test\in\a.png).LastWriteTime = [datetime]'2026-12-18 09:00'
(Get-Item C:\ps-test\in\b.PNG).LastWriteTime = [datetime]'2026-12-18 09:05'
(Get-Item C:\ps-test\in\c.txt).LastWriteTime = [datetime]'2026-12-18 09:06'
(Get-Item C:\ps-test\in\d.png).LastWriteTime = [datetime]'2026-12-19 10:00'
$Types = @('.png', '.jpg')
function Test-TicketNumber($text) { $text -match '^[A-Za-z0-9-]+$' }
function New-TicketFolder($Root, $Ticket, $DryRun) {
  $path = "$Root\$Ticket"
  if (-not (Test-Path $path)) {
    if ($DryRun) { Write-Host "Would create $path" } else { New-Item $path -ItemType Directory | Out-Null }
  }
  return $path
}
function Get-ReadyFiles($Inbox, $Types, $Seconds) {
  $cutoff = (Get-Date).AddSeconds(-$Seconds)
  Get-ChildItem $Inbox -File | Where-Object { $Types -contains $_.Extension -and $_.LastWriteTime -lt $cutoff } | Sort-Object LastWriteTime
}
function Get-NextNumber($Folder, $Date) {
  if (-not (Test-Path $Folder)) { return 1 }
  $max = 0
  Get-ChildItem $Folder -File | Where-Object { $_.BaseName -like "${Date}_*" } | ForEach-Object {
    $n = [int](($_.BaseName -split '_')[-1])
    if ($n -gt $max) { $max = $n }
  }
  return $max + 1
}
function Move-Screenshots($Inbox, $Root, $Ticket, $Types, $DryRun) {
  $folder = New-TicketFolder $Root $Ticket $DryRun
  $moved = 0
  foreach ($f in (Get-ReadyFiles $Inbox $Types 3)) {
    $date = $f.LastWriteTime.ToString('MM-dd-yy')
    $n = Get-NextNumber $folder $date
    $new = "${date}_${n}" + $f.Extension.ToLower()
    try {
      if ($DryRun) { Write-Host "Would move $($f.Name) to $new" }
      else { Move-Item $f.FullName "$folder\$new" -ErrorAction Stop }
      $moved++
    } catch { Write-Host "Could not move $($f.Name): $($_.Exception.Message)" }
  }
  return $moved
}
function Get-NextTicket($line, $current) {
  $t = $line.Trim()
  if ($t -eq '') { return $current }
  if (Test-TicketNumber $t) { return $t }
  Write-Host "Not a ticket number: $t"
  return $current
}
Move-Screenshots 'C:\ps-test\in' 'C:\ps-test\shots' 'INC-1' $Types $true
Move-Screenshots 'C:\ps-test\in' 'C:\ps-test\shots' 'INC-1' $Types $false
Get-ChildItem C:\ps-test\shots\INC-1 | Select-Object -ExpandProperty Name
Get-NextNumber 'C:\ps-test\shots\INC-1' '12-18-26'
Get-NextNumber 'C:\ps-test\shots\nope' '12-18-26'
Get-NextTicket '  INC-9 ' 'INC-1'
Get-NextTicket '' 'INC-1'
Get-NextTicket 'bad one' 'INC-1'
(Get-ChildItem C:\ps-test\in -File | Select-Object -ExpandProperty Name) -join ','
