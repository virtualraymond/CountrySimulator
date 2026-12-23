# Run from a scheduled profiling hold. Close the game normally to finish manual capture.
param(
 [Parameter(Mandatory)][string]$Project,
 [Parameter(Mandatory)][ValidateSet("empty","orders","panel","tour","manual")][string]$Mode,
 [Parameter(Mandatory)][string]$OutDir,
 [string]$PlayerRoot,
 [ValidateRange(1,520)][int]$Weeks=12,
 [ValidateRange(0,64)][int]$Visits=4,
 [ValidateRange(0,100000)][int]$TimeoutMinutes=0,
 [string]$Label,
 # Load is still sampled and recorded, but never rejects the run.
 [switch]$NoLoadRejection
)
$ErrorActionPreference='Stop'
$original="$Project/Builds/Stages"
if(!$PlayerRoot){$PlayerRoot=$original}
$root=(Resolve-Path -LiteralPath $PlayerRoot).Path
$player="$root/Ledger.exe"
if(!(Test-Path "$root/Ledger_Data/il2cpp_data/Metadata/global-metadata.dat") -or (Test-Path "$root/MonoBleedingEdge")){throw 'Expected IL2CPP'}
foreach($item in 'GameAssembly.dll','Ledger.exe','Ledger_Data/il2cpp_data/Metadata/global-metadata.dat'){
 if((Get-FileHash "$root/$item").Hash -ne (Get-FileHash "$original/$item").Hash){throw "Player mismatch $item"}
}
$art=Get-ChildItem -LiteralPath "$root/Ledger_Data/StreamingAssets/Ledger/Paintings" -Recurse -File
if(!$art -or ($art | Where-Object {$_.FullName.Length -ge 260})){throw 'Missing artwork or excessive decoded path length. Copy Builds/Stages to a shorter private directory and use -PlayerRoot.'}
$dir=(New-Item -ItemType Directory -Path $OutDir).FullName
$meta=Get-Content -LiteralPath "$Project/player.json" -Raw | ConvertFrom-Json
$meta | Add-Member -NotePropertyName scenario -NotePropertyValue $Mode
$meta | Add-Member -NotePropertyName weeks -NotePropertyValue $Weeks
$meta | Add-Member -NotePropertyName visits -NotePropertyValue $Visits
if($Label){$meta | Add-Member -NotePropertyName label -NotePropertyValue $Label}
if($NoLoadRejection){$meta | Add-Member -NotePropertyName loadRejection -NotePropertyValue $false}
$meta | ConvertTo-Json | Set-Content -LiteralPath "$dir/player.json" -Encoding utf8
foreach($name in 'manifest.json','metrics.json'){Copy-Item -LiteralPath "$Project/$name" -Destination $dir}
(Get-FileHash "$root/GameAssembly.dll").Hash | Set-Content "$dir/assembly.txt"
New-Item -ItemType Directory "$dir/slots" | Out-Null
$settings=@{CHECK_PLAY=$dir; QUEUE_RUN=$Mode; QUEUE_WEEKS="$Weeks"; QUEUE_VISITS="$Visits"; LEDGER_SAVE_CAPTURE="$dir/slots";
 LEDGER_UI_ROUTE='press-earth'; LEDGER_PRESS_DRY='1'; LEDGER_EARTH_BUTTONS='1'; LEDGER_UI_NATION='usa'}
$flags='-ledgerEarthCheck -ledgerLayoutCheck '
if($Mode -eq 'manual'){
 $flags=''
 foreach($key in 'LEDGER_UI_ROUTE','LEDGER_PRESS_DRY','LEDGER_EARTH_BUTTONS','LEDGER_UI_NATION'){$settings[$key]=$null}
}
$cpu=[Diagnostics.PerformanceCounter]::new('Processor','% Processor Time','_Total')
$disk=[Diagnostics.PerformanceCounter]::new('PhysicalDisk','% Idle Time','_Total')
$ram=[Diagnostics.PerformanceCounter]::new('Memory','Available MBytes')
$commit=[Diagnostics.PerformanceCounter]::new('Memory','% Committed Bytes In Use')
$null=$cpu.NextValue()
$null=$disk.NextValue()
$status=Join-Path $HOME 'OneDrive/Desktop/Kingdom Simulator/STATUS.md'
function Test-Window {
 $windows=@(Get-Content -LiteralPath $status | Where-Object { $_ -match '^- sid:' })
 if(!$env:CODEX_THREAD_ID -or !($windows -like "- sid:$env:CODEX_THREAD_ID *")){
  throw 'Post your profiling hold in STATUS first'
 }
 return [bool]($windows -like "- sid:$env:CODEX_THREAD_ID *profiling*hold*") -and !($windows | Where-Object {$_ -notlike "- sid:$env:CODEX_THREAD_ID *" -and $_ -match '/ profiling '})
}
# Unrelated builds can reach the end of a measured step before the second
# high system-wide CPU sample. Track compiler activity and external Node CPU.
$nodeSample=@{at=[Diagnostics.Stopwatch]::GetTimestamp();ticks=@{}}
function Read-ExternalLoad([int]$ownedId){
 $now=[Diagnostics.Stopwatch]::GetTimestamp()
 $elapsed=($now-$nodeSample.at)/[double][Diagnostics.Stopwatch]::Frequency
 $ticks=@{}
 $seconds=0.0
 foreach($proc in Get-Process -Name node -ErrorAction SilentlyContinue){
  if($proc.Id -eq $ownedId){continue}
  try{$used=$proc.TotalProcessorTime.TotalSeconds}catch{continue}
  $ticks[$proc.Id]=$used
  if($nodeSample.ticks.ContainsKey($proc.Id)){
   $seconds+=[Math]::Max(0.0,($used-$nodeSample.ticks[$proc.Id]))
  }
 }
 $nodeSample.at=$now
 $nodeSample.ticks=$ticks
 $compiling=[bool](Get-Process -Name cl,link,il2cpp -ErrorAction SilentlyContinue)
 $otherPlayer=[bool](Get-Process -Name Ledger -ErrorAction SilentlyContinue | Where-Object Id -ne $ownedId)
 return @{otherPlayer=$otherPlayer;compiler=$compiling;nodeCores=$seconds/[Math]::Max(0.001,$elapsed)}
}
# Player CPU since the previous sample separates its own workers from other load.
$playerSample=@{at=[Diagnostics.Stopwatch]::GetTimestamp();seconds=0.0}
$baselineCores=$null
function Read-Load($phase,[int]$ownedId=0){
 $external=Read-ExternalLoad $ownedId
 $now=[Diagnostics.Stopwatch]::GetTimestamp()
 $sample=[ordered]@{time=(Get-Date -Format o);phase=$phase;otherPlayer=$external.otherPlayer;compiler=$external.compiler;externalNodeCores=$external.nodeCores;cpu=$cpu.NextValue();diskBusy=100-$disk.NextValue();freeMB=$ram.NextValue();commit=$commit.NextValue()}
 if($phase -eq 'waiting'){$sample.busyCores=$sample.cpu/100*[Environment]::ProcessorCount}
 if($phase -eq 'unity'){
  $sample.baselineCores=$script:baselineCores
  $playerProcess=Get-Process -Id $ownedId -ErrorAction SilentlyContinue
  if($playerProcess){
   $sample.playerPid=$ownedId
   $sample.playerPeakWorkingSetBytes=$playerProcess.PeakWorkingSet64
   $sample.playerPrivateBytes=$playerProcess.PrivateMemorySize64
   $used=$null
   try{$used=$playerProcess.TotalProcessorTime.TotalSeconds}catch{}
   if($null -ne $used){
    $wall=($now-$playerSample.at)/[double][Diagnostics.Stopwatch]::Frequency
    $sample.logicalCores=[Environment]::ProcessorCount
    $sample.playerCores=[Math]::Max(0.0,$used-$playerSample.seconds)/[Math]::Max(0.001,$wall)
    $sample.externalCores=[Math]::Max(0.0,$sample.cpu/100*$sample.logicalCores-$sample.playerCores)
    $playerSample.seconds=$used
   }
  }
 }
 $playerSample.at=$now
 $sample|ConvertTo-Json -Compress|Add-Content "$dir/load.jsonl"
 return $sample
}
function Wait-Quiet{
 $deadline=(Get-Date).AddMinutes(10)
 $quiet=0
 $window=@()
 while($quiet -lt 5){
  if((Get-Date) -gt $deadline){throw 'No quiet window'}
  Start-Sleep -Seconds 1
  $s=Read-Load 'waiting'
  if(!(Test-Window) -or $s.cpu -gt 30 -or $s.diskBusy -gt 35 -or $s.freeMB -lt 8000 -or $s.commit -gt 80 -or $s.otherPlayer -or $s.compiler -or $s.externalNodeCores -ge 0.8){$quiet=0;$window=@()}
  else{$quiet++;$window+=$s.busyCores}
 }
 # Load that stayed while waiting is the machine's normal level.
 $script:baselineCores=(@($window|Sort-Object))[2]
 [ordered]@{baselineCores=$script:baselineCores;samples=$window;logicalCores=[Environment]::ProcessorCount}|
  ConvertTo-Json|Set-Content -LiteralPath "$dir/load_baseline.json" -Encoding utf8
}
Wait-Quiet
$phase='unity'
if(!(Test-Window)){throw 'window'}
$prior=@{}
try {
 foreach($key in $settings.Keys){
  $prior[$key]=[Environment]::GetEnvironmentVariable($key)
  [Environment]::SetEnvironmentVariable($key,$settings[$key])
 }
 $p=Start-Process $player -WindowStyle Normal -ArgumentList ($flags+'-force-d3d11 -screen-fullscreen 1 -screen-width 3840 -screen-height 2160 -logFile "'+$dir+'/player.log"') -PassThru
} finally {
 foreach($key in $prior.Keys){[Environment]::SetEnvironmentVariable($key,$prior[$key])}
}
 $bad=0
 $busy=$false
 $limit=$TimeoutMinutes
 if($limit -eq 0){
  if($Weeks -le 12){$limit=20}
  elseif($meta.mode -eq 'light'){$limit=[Math]::Max(20,[int][Math]::Ceiling($Weeks/2))}
  else{$limit=[Math]::Max(20,$Weeks*3)}
 }
 $until=(Get-Date).AddMinutes($limit)
 while(!$p.WaitForExit(1000)){
  if((Get-Date) -gt $until -and $Mode -ne "manual"){ $busy=$true; $p.Kill(); $p.WaitForExit(); break }
  $s=Read-Load $phase $p.Id
  if(!(Test-Window)){$busy=$true}
  if(!$NoLoadRejection -and ($s.otherPlayer -or $s.compiler -or $s.externalNodeCores -ge 0.8)){$busy=$true}
  if($s.externalCores-$baselineCores -ge 2 -or $s.diskBusy -gt 85 -or $s.commit -gt 90 -or $s.freeMB -lt 2500){$bad++}else{$bad=0}
  if($bad -ge 2 -and !$NoLoadRejection){$busy=$true}
 }
 if($busy){Set-Content "$dir/rejected" $phase;throw "Heavy load during $phase. Pair excluded."}
 if($p.ExitCode -ne 0){throw "$phase failed"}
