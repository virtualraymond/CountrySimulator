# Windows CPU sampling around one player_launch.ps1 capture.
#
# UNVERIFIED RECORDER: this has never been run on this machine. Its overhead and
# symbol resolution are unmeasured. Run from an elevated shell during a
# scheduled profiling hold. If the shell is closed mid-run, run: wpr -cancel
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
 [string]$Label
)
$ErrorActionPreference='Stop'
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
if(!([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){
 throw 'sample_player.ps1 needs an elevated (Run as administrator) shell: Windows CPU sampling is admin only.'
}
$wpr="$env:SystemRoot\System32\wpr.exe"
$xperf="${env:ProgramFiles(x86)}\Windows Kits\10\Windows Performance Toolkit\xperf.exe"
foreach($tool in $wpr,$xperf){if(!(Test-Path -LiteralPath $tool)){throw "Missing tool $tool"}}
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
$symbolPath="$symbols;cache*$dir\symcache"
$info=[ordered]@{
 verified=$false
 note='Unverified recorder: never run on this machine; overhead and symbol resolution unmeasured.'
 wpr=(Get-Item -LiteralPath $wpr).VersionInfo.FileVersion
 xperf=(Get-Item -LiteralPath $xperf).VersionInfo.FileVersion
 python=(Get-Item -LiteralPath $python).VersionInfo.FileVersion
 symbolPath=$symbolPath
 etlBytes=$null
 exported=$false
}
function Write-Info {$info | ConvertTo-Json | Set-Content -LiteralPath "$dir\sample.json" -Encoding utf8}

& $wpr -start CPU -filemode
# A failed start is not cancelled: the running session may be someone else's.
if($LASTEXITCODE -ne 0){throw "wpr -start failed ($LASTEXITCODE). Check wpr -status."}
$stopped=$false
try {
 & "$PSScriptRoot\player_launch.ps1" @forward
} finally {
 # A throw here would hide the launch error, so failures are warnings.
 $ran=(Test-Path -LiteralPath "$dir\player.log") -or
  ((Test-Path -LiteralPath "$dir\load.jsonl") -and [bool](Select-String -LiteralPath "$dir\load.jsonl" -SimpleMatch '"phase":"unity"' -Quiet))
 try {
  if($ran){
   & $wpr -stop "$dir\cpu.etl"
   $stopped=$LASTEXITCODE -eq 0
  }
 } finally {
  if(!$stopped){
   & $wpr -cancel
   if($LASTEXITCODE -ne 0){Write-Warning "wpr -cancel failed ($LASTEXITCODE). Check wpr -status."}
  }
 }
 if($ran -and !$stopped){Write-Warning 'wpr -stop failed; the recording was cancelled.'}
 if($stopped){
  $info.etlBytes=(Get-Item -LiteralPath "$dir\cpu.etl").Length
  Write-Info
 }
}
if(!$stopped){throw 'No CPU trace was saved.'}

# Local symbols only: both variables replace any configured symbol server.
$prior=@{}
$settings=@{_NT_SYMBOL_PATH=$symbolPath; _NT_SYMCACHE_PATH="$dir\symcache"}
try {
 foreach($key in $settings.Keys){
  $prior[$key]=[Environment]::GetEnvironmentVariable($key)
  [Environment]::SetEnvironmentVariable($key,$settings[$key])
 }
 & $python "$PSScriptRoot\sample_report.py" export $dir --xperf $xperf
 if($LASTEXITCODE -ne 0){throw "Sample export failed; cpu.etl is kept in $dir"}
 & $python "$PSScriptRoot\sample_report.py" $dir
 if($LASTEXITCODE -ne 0){throw "Sample report failed; cpu_samples.csv is kept in $dir"}
} finally {
 foreach($key in $prior.Keys){[Environment]::SetEnvironmentVariable($key,$prior[$key])}
}
$info.exported=$true
Write-Info
