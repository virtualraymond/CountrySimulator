# Use only after posting the simulation window and notifying active chats.
param(
 [Parameter(Mandatory)][string]$Player,
 [Parameter(Mandatory)][string]$OutputFolder,
 [Parameter(Mandatory)][string]$Revision,
 [ValidateSet('trace','clean')][string]$Mode='trace',
 [ValidateRange(1,104)][int]$Weeks=8,
 [ValidateSet('Release','Master')][string]$Compiler,
 [switch]$UnityFirst
)
$ErrorActionPreference='Stop'
if(!$Compiler){$Compiler=if($Mode -eq 'trace'){'Release'}else{'Master'}}
if($Mode -eq 'clean' -and $Compiler -ne 'Master'){throw 'Clean timing requires Master'}
$Player=(Resolve-Path $Player).Path
$root=Split-Path $Player
foreach($file in 'GameAssembly.dll','Ledger_Data/il2cpp_data/Metadata/global-metadata.dat'){
 if(!(Test-Path "$root/$file")){throw "Missing IL2CPP file $file"}
}
$sha=git rev-parse --verify "$Revision^{commit}"
if($LASTEXITCODE -or !$sha){throw 'Unknown player revision'}
git diff --quiet $sha -- core worker data Unity/Assets
if($LASTEXITCODE){throw 'Checkout and player game sources must match'}
$dir=(New-Item -ItemType Directory -Path $OutputFolder).FullName
$env:CHECK_PLAY=$dir
$env:CHECK_WEEKS="$Weeks"
$env:LEDGER_EARTH_BUTTONS='1'
$env:LEDGER_UI_NATION='usa'
$env:LEDGER_SAVE_CAPTURE="$dir/slots"
New-Item -ItemType Directory $env:LEDGER_SAVE_CAPTURE|Out-Null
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
  throw 'Post a simulation window and notify active sessions first'
 }
 return $windows.Count -eq 1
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
function Read-Load($phase,[int]$ownedId=0){
 $external=Read-ExternalLoad $ownedId
 $sample=[ordered]@{time=(Get-Date -Format o);phase=$phase;otherPlayer=$external.otherPlayer;compiler=$external.compiler;externalNodeCores=$external.nodeCores;cpu=$cpu.NextValue();diskBusy=100-$disk.NextValue();freeMB=$ram.NextValue();commit=$commit.NextValue()}
 if($phase -eq 'unity'){
  $playerProcess=Get-Process -Id $ownedId -ErrorAction SilentlyContinue
  if($playerProcess){
   $sample.playerPid=$ownedId
   $sample.playerPeakWorkingSetBytes=$playerProcess.PeakWorkingSet64
   $sample.playerPrivateBytes=$playerProcess.PrivateMemorySize64
  }
 }
 $sample|ConvertTo-Json -Compress|Add-Content "$dir/load.jsonl"
 return $sample
}
function Wait-Quiet{
 $deadline=(Get-Date).AddMinutes(10)
 $quiet=0
 while($quiet -lt 5){
  if((Get-Date) -gt $deadline){throw 'No quiet window'}
  Start-Sleep -Seconds 1
  $s=Read-Load 'waiting'
  if(!(Test-Window) -or $s.cpu -gt 30 -or $s.diskBusy -gt 35 -or $s.freeMB -lt 8000 -or $s.commit -gt 80 -or $s.otherPlayer -or $s.compiler -or $s.externalNodeCores -ge 0.8){$quiet=0}
  else{$quiet++}
 }
}
$sequence=if($UnityFirst){'unity','chrome'}else{'chrome','unity'}
@{revision=$sha;player=$Player;assembly=(Get-FileHash "$root/GameAssembly.dll").Hash;mode=$Mode;autosave=$false;compiler=$Compiler;weeks=$Weeks;order=$sequence;scenario='Earth 1836 USA standard seed 1 network off 3840x2160'}|ConvertTo-Json|Set-Content "$dir/run.json"
foreach($phase in $sequence){
 Wait-Quiet
 if($phase -eq 'chrome'){
  $p=Start-Process node -WindowStyle Hidden -ArgumentList ('"'+$PSScriptRoot+'/earth-worker.mjs" '+$Weeks+' '+$Mode) -RedirectStandardOutput "$dir/chrome.json" -RedirectStandardError "$dir/chrome.err" -PassThru
 }else{
  $p=Start-Process $Player -WindowStyle Hidden -ArgumentList ('-ledgerEarthCheck -ledgerLayoutCheck -screen-fullscreen 1 -screen-width 3840 -screen-height 2160 -logFile "'+$dir+'/player.log"') -PassThru
 }
 $bad=0
 $busy=$false
 $until=(Get-Date).AddMinutes(20)
 while(!$p.WaitForExit(1000)){
  if((Get-Date) -gt $until){throw "Owned $phase process $($p.Id) timed out"}
  $s=Read-Load $phase $p.Id
  if(!(Test-Window) -or $s.otherPlayer -or $s.compiler -or $s.externalNodeCores -ge 0.8){$busy=$true}
  if($s.cpu -gt 80 -or $s.diskBusy -gt 85 -or $s.commit -gt 90 -or $s.freeMB -lt 2500){$bad++}else{$bad=0}
  if($bad -ge 2){$busy=$true}
 }
 if($busy){Set-Content "$dir/rejected" $phase;throw "Heavy load during $phase. Pair excluded."}
 if($p.ExitCode -ne 0){throw "$phase failed"}
 if($phase -eq 'chrome'){
  $result=Get-Content "$dir/chrome.json" -Raw|ConvertFrom-Json
  if($result.autosave -isnot [bool] -or $result.autosave){throw 'Missing Chrome autosave-off evidence'}
  if($result.seen.Count -ne $Weeks -or $result.hash -ne '05fb044297f1738b'){throw 'Wrong Chrome campaign'}
 }elseif(!(Select-String -Path "$dir/player.log" -SimpleMatch "CHECK autosave=off compiler=$Compiler")){
  throw 'Rebuild the staged player with matching compiler and autosave evidence'
 }elseif(!(Select-String -Path "$dir/player.log" -Pattern 'CHECK done') -or ($Mode -eq 'trace' -and !(Test-Path "$dir/stages.txt"))){throw 'Missing player evidence'}
}
python "$PSScriptRoot/earth_score.py" "$dir/report" $dir
if($LASTEXITCODE){throw 'Failed to score the pair'}
