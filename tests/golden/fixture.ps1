# Golden-file fixture for real PowerShell.
#
# Defines Get-Service, Get-Process, Get-ChildItem, Get-Content and Get-Location
# as FUNCTIONS that return objects built from content/machine.json, tagged with
# the real .NET type names. Functions take precedence over cmdlets, so on
# Linux (no Get-Service, Unix file view) real PowerShell still formats these
# objects with its built-in Windows views, and the real pipeline cmdlets
# (Where-Object, Sort-Object, Select-Object, Measure-Object, Group-Object,
# Format-*) process them.
#
# What is ground truth here: formatting, pipeline cmdlets, operators, errors.
# What is NOT: the data-source functions below (they are our model of the
# real cmdlets' parameter behavior).

param([string]$MachinePath)
[cultureinfo]::CurrentCulture = [cultureinfo]'en-US'
$PSStyle.OutputRendering = 'PlainText'

enum ServiceControllerStatus { Stopped = 1; StartPending = 2; StopPending = 3; Running = 4; ContinuePending = 5; PausePending = 6; Paused = 7 }
enum ServiceStartMode { Boot = 0; System = 1; Automatic = 2; Manual = 3; Disabled = 4 }

$script:M = Get-Content -Raw $MachinePath | ConvertFrom-Json
# Windows file/folder view (see the .ps1xml for its source).
Update-FormatData -PrependPath (Join-Path $PSScriptRoot 'windows-filesystem.format.ps1xml')
# String-only path helpers: Split-Path on Linux would turn \ into /.
function Get-ParentPath([string]$p) { $i = $p.TrimEnd('\').LastIndexOf('\'); if ($i -le 2) { $p.Substring(0, 3).TrimEnd('\') + '\' } else { $p.Substring(0, $i) } }
function Get-LeafName([string]$p) { $p.TrimEnd('\').Split('\')[-1] }
$script:Cwd = $M.home

function New-Typed($typeNames, [System.Collections.IDictionary]$props) {
  $o = [pscustomobject]$props
  $o.PSObject.TypeNames.Clear()
  foreach ($t in $typeNames) { $o.PSObject.TypeNames.Add($t) }
  $o
}

function ConvertTo-SvcObject($s) {
  New-Typed @('System.ServiceProcess.ServiceController', 'System.ComponentModel.Component', 'System.Object') ([ordered]@{
    Name = $s.Name; DisplayName = $s.DisplayName
    Status = [ServiceControllerStatus]$s.Status; StartType = [ServiceStartMode]$s.StartType
    DependentServices = @($s.DependentServices); ServicesDependedOn = @($s.ServicesDependedOn)
    CanPauseAndContinue = $false; CanShutdown = $false; CanStop = ($s.Status -eq 'Running')
    ServiceType = 'Win32OwnProcess'; ServiceName = $s.Name; MachineName = '.'
  })
}

function Get-Service { param([Parameter(Position = 0)][string[]]$Name = '*', [string[]]$DisplayName)
  foreach ($s in $M.services) {
    if ($DisplayName) { if (-not ($DisplayName | Where-Object { $s.DisplayName -like $_ })) { continue } }
    elseif (-not ($Name | Where-Object { $s.Name -like $_ })) { continue }
    ConvertTo-SvcObject $s
  }
}

function Get-Process { param([Parameter(Position = 0)][string[]]$Name = '*', [int[]]$Id)
  foreach ($p in $M.processes) {
    if ($Id) { if ($p.Id -notin $Id) { continue } }
    elseif (-not ($Name | Where-Object { $p.ProcessName -like $_ })) { continue }
    New-Typed @('System.Diagnostics.Process', 'System.ComponentModel.Component', 'System.Object') ([ordered]@{
      Name = $p.ProcessName; Id = $p.Id; Handles = $p.Handles; CPU = [double]$p.CPU
      NPM = [long]$p.NPM; PM = [long]$p.PM; WS = [long]$p.WS; SI = $p.SI; ProcessName = $p.ProcessName
    }) | Add-Member -MemberType ScriptMethod -Name ToString -Value { "System.Diagnostics.Process ($($this.ProcessName))" } -Force -PassThru
  }
}

# ---- filesystem ----
function Find-Node([string]$path) {
  $parts = $path.TrimEnd('\').Split('\')
  if ($parts[0] -ne 'C:') { return $null }
  $node = $M.fs
  foreach ($p in $parts[1..($parts.Count)]) {
    if (-not $p) { continue }
    $node = $node.children | Where-Object { $_.name -eq $p } | Select-Object -First 1
    if (-not $node) { return $null }
  }
  $node
}
function Resolve-SimPath([string]$p) {
  if (-not $p) { return $script:Cwd }
  if ($p -match '^[A-Za-z]:') { return $p }
  return ($script:Cwd.TrimEnd('\') + '\' + $p)
}
function ConvertTo-FsObject($node, [string]$parent) {
  $isDir = $node.type -eq 'dir'
  $attrs = @($node.attrs)
  $mode = ($(if ($isDir) { 'd' } else { '-' }) + $(if ('Archive' -in $attrs) { 'a' } else { '-' }) +
           $(if ('ReadOnly' -in $attrs) { 'r' } else { '-' }) + $(if ('Hidden' -in $attrs) { 'h' } else { '-' }) +
           $(if ('System' -in $attrs) { 's' } else { '-' }))
  $lwt = [datetime]$node.lastWrite
  $len = if ($isDir) { $null } elseif ($null -ne $node.content) { [long](($node.content | ForEach-Object { $_.Length + 2 }) | Measure-Object -Sum).Sum } else { [long]$node.length }
  $full = $parent.TrimEnd('\') + '\' + $node.name
  if ($parent -eq 'C:') { $parent = 'C:\' }
  $props = [ordered]@{
    PSPath = "Microsoft.PowerShell.Core\FileSystem::$full"
    PSParentPath = "Microsoft.PowerShell.Core\FileSystem::$parent"
    PSChildName = $node.name; PSIsContainer = $isDir
    Mode = $mode; ModeWithoutHardLink = $mode
    Name = $node.name; FullName = $full
    LastWriteTime = $lwt; CreationTime = $lwt; LastAccessTime = $lwt
    LastWriteTimeString = ('{0,10:d} {0,8:t}' -f $lwt)
    NameString = $node.name; LinkType = $null; Target = $null
  }
  if (-not $isDir) {
    $props.Length = $len; $props.LengthString = "$len"
    $props.Extension = [System.IO.Path]::GetExtension($node.name); $props.VersionInfo = $null
  } else { $props.LengthString = '' }
  New-Typed @($(if ($isDir) { 'System.IO.DirectoryInfo' } else { 'System.IO.FileInfo' }), 'System.IO.FileSystemInfo', 'System.Object') $props
}
function Get-ChildItem { param([Parameter(Position = 0)][string]$Path, [string]$Filter, [switch]$Recurse, [switch]$Force, [switch]$File, [switch]$Directory)
  $full = Resolve-SimPath $Path
  $leafPattern = $null
  if ($full -match '[*?]') { $leafPattern = Get-LeafName $full; $full = Get-ParentPath $full }
  $node = Find-Node $full
  if (-not $node) { throw "fixture: path not found $full" }
  if ($node.type -eq 'file') { return (ConvertTo-FsObject $node (Get-ParentPath $full)) }
  $walk = {
    param($n, $p)
    $kids = @($n.children | Where-Object { $Force -or 'Hidden' -notin @($_.attrs) })
    # Directories first, then files, each sorted by name.
    $ordered = @($kids | Where-Object type -eq 'dir' | Sort-Object name) + @($kids | Where-Object type -eq 'file' | Sort-Object name)
    foreach ($k in $ordered) {
      if ($leafPattern -and $k.name -notlike $leafPattern) { continue }
      if ($Filter -and $k.name -notlike $Filter) { continue }
      if ($File -and $k.type -ne 'file') { continue }
      if ($Directory -and $k.type -ne 'dir') { continue }
      ConvertTo-FsObject $k $p
    }
    if ($Recurse) { foreach ($k in ($ordered | Where-Object type -eq 'dir')) { & $walk $k ($p.TrimEnd('\') + '\' + $k.name) } }
  }
  & $walk $node $full
}
function Get-Content { param([Parameter(Position = 0)][string]$Path, [Alias('First', 'Head')][long]$TotalCount = -1, [Alias('Last')][int]$Tail = -1)
  $node = Find-Node (Resolve-SimPath $Path)
  $lines = @($node.content)
  if ($TotalCount -ge 0) { $lines = $lines | Select-Object -First $TotalCount }
  if ($Tail -ge 0) { $lines = $lines | Select-Object -Last $Tail }
  $lines
}
function Get-Location {
  New-Typed @('System.Management.Automation.PathInfo', 'System.Object') ([ordered]@{ Drive = 'C'; Provider = 'Microsoft.PowerShell.Core\FileSystem'; ProviderPath = $script:Cwd; Path = $script:Cwd })
}
