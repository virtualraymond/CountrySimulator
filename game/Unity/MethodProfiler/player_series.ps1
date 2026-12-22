# Alternate launches (A B A B) under one scheduled profiling hold. STATUS stays with the caller.
param(
 [Parameter(Mandatory)][object[]]$Runs,
 [ValidateRange(2,100)][int]$Count=2,
 [Parameter(Mandatory)][string]$Parent,
 [Parameter(Mandatory)][ValidateSet("empty","orders","panel","tour","manual")][string]$Mode,
 [int]$Weeks,
 [int]$Visits,
 [int]$TimeoutMinutes
)
$ErrorActionPreference='Stop'
if($Runs.Count -eq 1 -and $Runs[0] -is [string]){$Runs=@(Get-Content -LiteralPath $Runs[0] -Raw | ConvertFrom-Json)}
foreach($run in $Runs){
 if(!$run.Project -or $run.Label -notmatch '^[\w.-]+$'){throw 'Each run needs a Project and a Label usable in a folder name'}
}
if(@($Runs | ForEach-Object {$_.Label} | Sort-Object -Unique).Count -ne $Runs.Count){throw 'Run labels must differ'}
$root=(Resolve-Path -LiteralPath $Parent).Path
$list="$root/series.json"
if(Test-Path -LiteralPath $list){throw 'series.json exists. Choose another parent folder.'}
$pass=@{Mode=$Mode}
foreach($key in 'Weeks','Visits','TimeoutMinutes'){
 if($PSBoundParameters.ContainsKey($key)){$pass[$key]=$PSBoundParameters[$key]}
}
$launches=@()
$order=0
foreach($n in 1..$Count){
 foreach($run in $Runs){
  $order++
  $dir="$root/$($run.Label)-$n-$([guid]::NewGuid().ToString('N').Substring(0,8))"
  $start=Get-Date -Format o
  $status='ok'
  try{& "$PSScriptRoot/player_launch.ps1" -Project $run.Project -PlayerRoot $run.PlayerRoot -OutDir $dir -Label $run.Label @pass}
  catch{$status="$_";Write-Warning "$($run.Label) launch $n failed: $status"}
  $launches+=[ordered]@{folder=$dir;label=$run.Label;order=$order;start=$start;end=(Get-Date -Format o);status=$status;rejected=(Test-Path -LiteralPath "$dir/rejected")}
  ConvertTo-Json -InputObject @($launches) | Set-Content -LiteralPath $list -Encoding utf8
 }
}
