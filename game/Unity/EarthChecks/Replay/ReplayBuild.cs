using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using System;

public static class ReplayBuild
{
    // Only called inside an isolated scratch project.
    public static void Build()
    {
        string output=Environment.GetEnvironmentVariable("LEDGER_REPLAY_EXE");
        if(string.IsNullOrEmpty(output) || !System.IO.File.Exists("ReplayScratch"))
            throw new InvalidOperationException("Run from a replay scratch project");
        var scene=EditorSceneManager.NewScene(NewSceneSetup.EmptyScene,NewSceneMode.Single);
        new GameObject("Earth replay").AddComponent<EarthReplay>();
        if(!EditorSceneManager.SaveScene(scene,"Assets/Replay.unity"))throw new Exception("Scene save failed");
        PlayerSettings.enableFrameTimingStats=true;
        PlayerSettings.runInBackground=true;
        PlayerSettings.fullScreenMode=FullScreenMode.Windowed;
        var result=BuildPipeline.BuildPlayer(new[]{"Assets/Replay.unity"},output,BuildTarget.StandaloneWindows64,BuildOptions.None);
        if(result.summary.result!=UnityEditor.Build.Reporting.BuildResult.Succeeded)
            throw new Exception(result.summary.result.ToString());
    }
}
