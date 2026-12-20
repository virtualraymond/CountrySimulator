param(
    [Parameter(Mandatory)][string]$Output,
    [string]$Editor = 'C:/6000.7.1f1/Editor/Unity.exe'
)
$ErrorActionPreference = 'Stop'
# A new directory prevents a build check from modifying a campaign project.
if (Test-Path -LiteralPath $Output) { throw 'Choose an unused scratch directory' }
$base = (New-Item -ItemType Directory -Path $Output).FullName
$u = Join-Path $base 'Unity'
New-Item -ItemType Directory -Path "$u/Assets/Editor","$u/Packages","$u/ProjectSettings","$base/Replay" | Out-Null
New-Item -ItemType File -Path "$u/ReplayScratch" | Out-Null
Copy-Item "$PSScriptRoot/../../Assets/RealEarth" "$u/Assets" -Recurse
Copy-Item "$PSScriptRoot/ReplayBuild.cs" "$u/Assets/Editor"
Copy-Item "$PSScriptRoot/EarthReplay.cs" "$u/Assets"
Set-Content "$u/ProjectSettings/ProjectVersion.txt" 'm_EditorVersion: 6000.7.1f1' -Encoding Ascii
@"
{
  "dependencies": {
    "com.unity.nuget.newtonsoft-json": "3.2.2",
    "com.unity.modules.audio": "1.0.0",
    "com.unity.modules.imageconversion": "1.0.0",
    "com.unity.modules.uielements": "1.0.0",
    "com.unity.modules.unitywebrequest": "1.0.0"
  }
}
"@ | Set-Content "$u/Packages/manifest.json" -Encoding Ascii
$env:LEDGER_REPLAY_EXE = "$base/Replay/Replay.exe"
$arguments = @('-batchmode','-force-d3d11','-projectPath',('"'+$u+'"'),'-executeMethod','ReplayBuild.Build','-quit','-logFile',('"'+$base+'/build.log"'))
$build = Start-Process $Editor -ArgumentList $arguments -Wait -PassThru -WindowStyle Hidden
if ($build.ExitCode -ne 0) { throw "Replay build failed. See $base/build.log" }
Write-Output $env:LEDGER_REPLAY_EXE
