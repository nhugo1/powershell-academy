# Captures parameter metadata (names, aliases, positions, pipeline input,
# switch or not) for the cmdlets the simulator supports, as JSON.
# Run with: pwsh -NoProfile -File tools/capture-params.ps1 > tests/golden/params-<platform>.json
$names = @(
  'Get-Service','Start-Service','Stop-Service','Restart-Service',
  'Get-Process','Get-ChildItem','Get-Content','Get-Location','Set-Location','Get-Date',
  'Get-Command','Get-Help','Get-Member','Write-Output','Write-Host',
  'Select-Object','Where-Object','Sort-Object','Measure-Object','ForEach-Object',
  'Format-Table','Format-List','Group-Object','Remove-Item','New-Item','Set-Content',
  'Get-Item','Test-Path','Join-Path','Add-Content','Out-File','Import-Csv','Export-Csv','ConvertTo-Json','ConvertFrom-Json',
  'Copy-Item','Move-Item','Rename-Item','Start-Sleep','Out-Null',
  'Get-Alias','Get-Verb','Split-Path','Tee-Object','Write-Warning','Write-Verbose'
)
$out = [ordered]@{
  psVersion = $PSVersionTable.PSVersion.ToString()
  platform  = if ($IsWindows -or $PSVersionTable.PSEdition -eq 'Desktop') { 'Windows' } elseif ($IsLinux) { 'Linux' } else { 'macOS' }
  edition   = $PSVersionTable.PSEdition
  cmdlets   = [ordered]@{}
}
foreach ($n in $names) {
  $c = Get-Command $n -ErrorAction SilentlyContinue
  if (-not $c) { continue }
  $def = $c.DefaultParameterSet
  $sets = foreach ($s in $c.ParameterSets) {
    [ordered]@{
      name = $s.Name
      isDefault = ($s.Name -eq $def) -or ($c.ParameterSets.Count -eq 1)
      params = foreach ($p in $s.Parameters) {
        [ordered]@{
          name = $p.Name
          aliases = @($p.Aliases)
          type = $p.ParameterType.Name
          position = $p.Position
          mandatory = $p.IsMandatory
          fromPipeline = $p.ValueFromPipeline
          fromPipelineByName = $p.ValueFromPipelineByPropertyName
          switch = ($p.ParameterType -eq [switch])
        }
      }
    }
  }
  $out.cmdlets[$n] = [ordered]@{
    module = $c.Source
    version = "$($c.Version)"
    # Order matters: PowerShell lists ambiguous matches in this order.
    allParams = @($c.Parameters.Keys)
    sets = @($sets)
  }
}
$out | ConvertTo-Json -Depth 8
