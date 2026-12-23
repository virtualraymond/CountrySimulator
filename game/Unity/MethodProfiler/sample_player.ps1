# Windows CPU sampling around one player_launch.ps1 capture.
#
# UNVERIFIED RECORDER: this has never been run on this machine. Its overhead and
# symbol resolution are unmeasured. Run from an elevated shell during a
# scheduled profiling hold. If the shell is closed mid-run, run: xperf -stop
#
# Records the NT Kernel Logger with xperf itself (no wpr profile): the wpr CPU
# profile enables the .NET runtime provider, which xperf 10.0.22621 cannot dump.
# The live trace is written under $env:TEMP, never the capture folder, because a
# synced folder lost events. -KeepTrace merges it to cpu.etl in the capture folder.
#
# Recording starts before player_launch.ps1 waits for a quiet machine, so the
# trace (and its size) includes that wait; the report keeps only the player.
#
# Export uses `xperf -a dumper`, not wpaexporter: it needs no hand-written
# .wpaProfile (table and column GUIDs that cannot be checked without running it)
# and prints a header naming its columns, which sample_report.py verifies. It
# streams the output, so no large text dump is written.
param(
 [Parameter(Mandatory)][string]$Project,
 [Parameter(Mandatory)][ValidateSet("empty","orders","panel","tour","manual")][string]$Mode,
 [Parameter(Mandatory)][string]$OutDir,
 [string]$PlayerRoot,
 [ValidateRange(1,520)][int]$Weeks=12,
 [ValidateRange(0,64)][int]$Visits=4,
 [ValidateRange(0,100000)][int]$TimeoutMinutes=0,
 [string]$Label,
 [switch]$KeepTrace
)
$ErrorActionPreference='Stop'
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
if(!([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){
 throw 'sample_player.ps1 needs an elevated (Run as administrator) shell: Windows CPU sampling is admin only.'
}
$xperf="${env:ProgramFiles(x86)}\Windows Kits\10\Windows Performance Toolkit\xperf.exe"
if(!(Test-Path -LiteralPath $xperf)){throw "Missing tool $xperf"}
$python=(Get-Command python -CommandType Application | Select-Object -First 1).Source
$root=if($PlayerRoot){$PlayerRoot}else{"$Project/Builds/Stages"}
$symbols=Join-Path (Resolve-Path -LiteralPath $root).Path 'Ledger_BackUpThisFolder_ButDontShipItWithYourGame'
if(!(Test-Path -LiteralPath "$symbols\GameAssembly.pdb")){throw "Missing $symbols\GameAssembly.pdb (copy the symbol folder with the player)"}
$dir=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
# An existing folder could hold an old player.log and pass for a run that happened.
if(Test-Path -LiteralPath $dir){throw "Capture folder already exists: $dir"}
$forward=@{}
foreach($key in $PSBoundParameters.Keys){$forward[$key]=$PSBoundParameters[$key]}
$forward['OutDir']=$dir
$forward.Remove('KeepTrace')
# The recorder's own load would reject the run: sampling attributes CPU, it does not time it.
$forward['NoLoadRejection']=$true
$session=if($env:CODEX_THREAD_ID){$env:CODEX_THREAD_ID}else{'sample'}
$local=Join-Path $env:TEMP $session
$id=[guid]::NewGuid().ToString('N')
$live=Join-Path $local "$id.etl"
$etl=if($KeepTrace){Join-Path $dir 'cpu.etl'}else{Join-Path $local "$id.merged.etl"}
$symbolPath="$symbols;cache*$dir\symcache"
$info=[ordered]@{
 verified=$false
 note='Unverified recorder: never run on this machine; overhead and symbol resolution unmeasured.'
 xperf=(Get-Item -LiteralPath $xperf).VersionInfo.FileVersion
 python=(Get-Item -LiteralPath $python).VersionInfo.FileVersion
 symbolPath=$symbolPath
 keepTrace=[bool]$KeepTrace
 etlPath=$etl
 etlBytes=$null
 etlDeleted=$false
 lostEvents=$null
 exported=$false
}
function Write-Info {$info | ConvertTo-Json | Set-Content -LiteralPath "$dir\sample.json" -Encoding utf8}
function Invoke-Xperf([string[]]$arguments){
 # Windows PowerShell turns redirected native stderr into errors under 'Stop'.
 $ErrorActionPreference='Continue'
 $text=(& $xperf @arguments 2>&1 | ForEach-Object {"$_"}) -join "`n"
 $code=$LASTEXITCODE
 if($text){Write-Host $text}
 return @{code=$code;text=$text}
}
function Add-LostEvents([string]$text){
 foreach($match in [regex]::Matches($text,'(\d+) Events were lost')){
  $count=[long]$match.Groups[1].Value
  if($null -eq $info.lostEvents -or $count -gt $info.lostEvents){$info.lostEvents=$count}
 }
}
function Remove-Trace([string]$path){
 try{if(Test-Path -LiteralPath $path){Remove-Item -LiteralPath $path -Force}}
 catch{Write-Warning "Could not delete $path : $_"}
}

$null=New-Item -ItemType Directory -Force -Path $local
$begin=Invoke-Xperf @('-on','PROC_THREAD+LOADER+PROFILE','-stackwalk','Profile','-BufferSize','1024','-MinBuffers','512','-MaxBuffers','1024','-f',$live)
# A failed start is not cancelled: the running session may be someone else's.
if($begin.code -ne 0){
 if($begin.text -match '0xb7|already exists'){
  throw 'The NT Kernel Logger is already in use by another trace. Nothing was stopped; wait for its owner (xperf -loggers lists it).'
 }
 throw "xperf -on failed ($($begin.code)): $($begin.text)"
}
$stopped=$false
$launchError=$null
try {
 & "$PSScriptRoot\player_launch.ps1" @forward
} catch {
 # Rethrown after a saved trace has been exported and reported.
 $launchError=$_
} finally {
 # A throw here would hide the launch error, so failures are warnings.
 $ran=(Test-Path -LiteralPath "$dir\player.log") -or
  ((Test-Path -LiteralPath "$dir\load.jsonl") -and [bool](Select-String -LiteralPath "$dir\load.jsonl" -SimpleMatch '"phase":"unity"' -Quiet))
 try {
  if($ran){
   $merge=Invoke-Xperf @('-d',$etl)
   $stopped=$merge.code -eq 0
   Add-LostEvents $merge.text
  }
 } catch {
  Write-Warning "xperf -d failed: $_"
 } finally {
  if(!$stopped){
   try {
    $cancel=Invoke-Xperf @('-stop')
    if($cancel.code -ne 0){Write-Warning "xperf -stop failed ($($cancel.code)). Check xperf -loggers."}
   } catch {Write-Warning "xperf -stop failed: $_"}
   if(!$KeepTrace){Remove-Trace $etl}
  }
  Remove-Trace $live
 }
 if($ran -and !$stopped){Write-Warning 'xperf -d failed; the recording was cancelled.'}
 if($stopped){
  try {
   $info.etlBytes=(Get-Item -LiteralPath $etl).Length
   Write-Info
  } catch {Write-Warning "Could not record the trace size: $_"}
 }
}
if(!$stopped -or ($launchError -and !(Test-Path -LiteralPath "$dir\player.log"))){
 if($launchError){throw $launchError}
 throw 'No CPU trace was saved.'
}

# Local symbols only: both variables replace any configured symbol server.
$prior=@{}
try {
$settings=@{_NT_SYMBOL_PATH=$symbolPath; _NT_SYMCACHE_PATH="$dir\symcache"}
try {
 foreach($key in $settings.Keys){
  $prior[$key]=[Environment]::GetEnvironmentVariable($key)
  [Environment]::SetEnvironmentVariable($key,$settings[$key])
 }
 & $python "$PSScriptRoot\sample_report.py" export $dir --xperf $xperf --etl $etl
 $code=$LASTEXITCODE
 if(Test-Path -LiteralPath "$dir\xperf.log"){Add-LostEvents ([string](Get-Content -LiteralPath "$dir\xperf.log" -Raw))}
 Write-Info
 if($code -ne 0){throw "Sample export failed; the trace is kept at $etl"}
 if(!$KeepTrace){
  Remove-Trace $etl
  $info.etlDeleted=!(Test-Path -LiteralPath $etl)
  Write-Info
 }
 & $python "$PSScriptRoot\sample_report.py" $dir
 if($LASTEXITCODE -ne 0){throw "Sample report failed; cpu_samples.csv is kept in $dir"}
} finally {
 foreach($key in $prior.Keys){[Environment]::SetEnvironmentVariable($key,$prior[$key])}
}
$info.exported=$true
Write-Info
} catch {
 if(!$launchError){throw}
 Write-Warning "Export or report failed after the launch error: $_"
}
if($launchError){throw $launchError}
