using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Editor
{
    public static class DesktopBuild
    {
        const string Main = "Assets/Ledger.unity";
        const string Panel = "Assets/LedgerPanel.asset";

        public static void Prepare()
        {
            const string content = "Assets/StreamingAssets/Ledger";
            if (Directory.Exists(Path.Combine(content, "Runtime")))
                throw new InvalidDataException("Legacy browser fixtures in StreamingAssets. Use Tools/native-release.mjs to stage a clean Windows build.");
            if (!File.Exists(Path.Combine(content, "catalog.json")) || !File.Exists(Path.Combine(content, "events.json")))
                throw new FileNotFoundException("Run node Tools/content.mjs before building.");
            var maps = Newtonsoft.Json.Linq.JArray.Parse(File.ReadAllText(Path.Combine(content, "catalog.json")));
            if (maps.Count != 3 || (string)maps[0]["id"] != "earth1836" || (string)maps[1]["id"] != "aurelith" ||
                (string)maps[2]["id"] != "americas" ||
                Directory.GetFiles(content, "*.opening.gz").Length != maps.Count ||
                !File.Exists(Path.Combine(content, "earth1836.opening.gz")) ||
                !File.Exists(Path.Combine(content, "aurelith.opening.gz")) ||
                !File.Exists(Path.Combine(content, "americas.opening.gz")) ||
                !File.Exists(Path.Combine(content, "earth1836", "land.webp")) ||
                !File.Exists(Path.Combine(content, "aurelith.map")))
                throw new InvalidDataException("Stage clean campaign content with Earth 1836, Aurelith and Americas 1836 before building.");
            PlayerSettings.companyName = "Kingdom Simulator";
            PlayerSettings.productName = "Ledger of Nations";
            PlayerSettings.fullScreenMode = FullScreenMode.FullScreenWindow;
            PlayerSettings.defaultIsNativeResolution = true;
            PlayerSettings.resizableWindow = true;
            PlayerSettings.defaultScreenWidth = 1440;
            PlayerSettings.defaultScreenHeight = 900;
            PlayerSettings.runInBackground = true;
            if (!File.Exists(Main))
            {
                var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
                var panel = AssetDatabase.LoadAssetAtPath<PanelSettings>(Panel);
                if (panel == null)
                {
                    panel = ScriptableObject.CreateInstance<PanelSettings>();
                    panel.scaleMode = PanelScaleMode.ScaleWithScreenSize;
                    panel.referenceResolution = new Vector2Int(1440, 900);
                    panel.match = 0.5f;
                    panel.themeStyleSheet = AssetDatabase.LoadAssetAtPath<ThemeStyleSheet>("Assets/Ledger.tss");
                    if (!panel.themeStyleSheet) throw new Exception("Missing theme");
                    AssetDatabase.CreateAsset(panel, Panel);
                }
                var camera = new GameObject("Map camera").AddComponent<Camera>();
                camera.clearFlags = CameraClearFlags.SolidColor;
                camera.backgroundColor = new Color32(17, 30, 39, 255);
                camera.orthographic = true;
                var root = new GameObject("Campaign");
                root.AddComponent<UIDocument>().panelSettings = panel;
                if (!EditorSceneManager.SaveScene(scene, Main)) throw new Exception("Scene save failed");
            }
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(Main, true) };
            AssetDatabase.SaveAssets();
        }

        [MenuItem("Ledger/Build Windows")]
        public static void Windows()
        {
            Prepare();
            string output = Environment.GetEnvironmentVariable("LEDGER_PREVIEW_SLOT");
            if (string.IsNullOrEmpty(output)) output = "Windows";
            if (!System.Text.RegularExpressions.Regex.IsMatch(output, @"\A[A-Za-z0-9_-]+\z"))
                throw new ArgumentException("Invalid preview folder name.");
            var scene = EditorSceneManager.OpenScene(Main);
            var campaign = Array.Find(scene.GetRootGameObjects(), obj => obj.name == "Campaign");
            if (!campaign || !campaign.GetComponent<UIDocument>() || GameObjectUtility.GetMonoBehavioursWithMissingScriptCount(campaign) != 0)
                throw new InvalidOperationException("Campaign scene needs a UI document and no missing scripts.");
            PaintingBake.Bake();
            var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = new[] { Main },
                locationPathName = "Builds/" + output + "/Ledger.exe",
                target = BuildTarget.StandaloneWindows64
            });
            if (report.summary.result != BuildResult.Succeeded)
                throw new Exception("Windows player build failed with " + report.summary.totalErrors + " errors");
            // Every catalog picture is in the pack, which is all a player reads.
            foreach (var source in Directory.GetFiles("Builds/" + output + "/Ledger_Data/StreamingAssets/Ledger/Paintings", "*.webp"))
                File.Delete(source);
        }
    }
}
