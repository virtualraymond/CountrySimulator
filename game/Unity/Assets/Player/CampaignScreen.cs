using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed class CampaignScreen : MonoBehaviour
    {
        VisualElement page;
        JObject labels;
        JArray maps;
        CampaignSetup setup;
        int request;
        string directory;
        string nation;
        string seed = "1";
        int level = 1;
        int map;

        void Start()
        {
            directory = Path.Combine(Application.streamingAssetsPath, "Ledger");
            page = GetComponent<UIDocument>().rootVisualElement;
            page.style.flexGrow = 1;
            page.style.backgroundColor = (Color)new Color32(17, 30, 39, 255);
            page.style.color = (Color)new Color32(236, 227, 202, 255);
            page.style.alignItems = Align.Center;
            try
            {
                maps = JArray.Parse(File.ReadAllText(Path.Combine(directory, "catalog.json")));
                labels = JObject.Parse(File.ReadAllText(Path.Combine(directory, "setup.json")));
                LoadMap();
            }
            catch (Exception error) { ShowError(error); }
        }

        void ShowError(Exception error)
        {
            Debug.LogException(error);
            Text(page, error.Message, 18);
        }

        static Label Text(VisualElement parent, string text, int size = 17, bool gold = false)
        {
            var label = new Label(text);
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.fontSize = size;
            label.style.marginTop = 7;
            label.style.marginBottom = 5;
            if (gold) label.style.color = (Color)new Color32(229, 190, 121, 255);
            parent.Add(label);
            return label;
        }

        static DropdownField Choice(VisualElement parent, string title, string[] options, int index, Action<int> select)
        {
            Text(parent, title, 16, true);
            var field = new DropdownField(options.ToList(), index);
            field.style.height = 34;
            field.style.fontSize = 17;
            field.RegisterValueChangedCallback(_ => select(field.index));
            parent.Add(field);
            return field;
        }

        async void LoadMap()
        {
            int id = ++request;
            page.Clear();
            Text(page, "Loading " + maps[map]["name"] + "…", 24);
            var entry = (JObject)maps[map];
            try
            {
                var loaded = await Task.Run(() => new CampaignSetup(directory, entry));
                if (this == null || request != id) return;
                setup = loaded;
                Draw();
            }
            catch (Exception error) { if (this != null && request == id) ShowError(error); }
        }

        void Draw()
        {
            page.Clear();
            var scroll = new ScrollView();
            scroll.style.width = Length.Percent(90);
            scroll.style.maxWidth = 860;
            scroll.style.flexGrow = 1;
            scroll.style.paddingTop = 28;
            scroll.style.paddingBottom = 28;
            page.Add(scroll);
            Text(scroll, "LEDGER OF NATIONS     /     1836", 16, true);
            Text(scroll, "New game", 36);
            Choice(scroll, "Map", maps.Select(m => (string)m["id"] == "earth" ? "Real Earth (legacy · 216 states)" :
                (string)m["name"]).ToArray(), map, i => { map = i; LoadMap(); });
            if (setup.Nations.Count == 0) { Text(scroll, "No playable nations on this map."); return; }
            int selected = Math.Max(0, setup.Nations.FindIndex(n => (string)n["id"] == nation));
            nation = (string)setup.Nations[selected]["id"];
            var info = new VisualElement();
            Choice(scroll, "Play as", setup.Nations.Select(n => (string)n["name"] ?? (string)n["id"]).ToArray(),
                selected, i => { nation = (string)setup.Nations[i]["id"]; Describe(info); });
            scroll.Add(info);
            Describe(info);
            var difficulties = (JArray)labels["difficulties"];
            var help = new Label();
            help.style.whiteSpace = WhiteSpace.Normal;
            help.style.fontSize = 16;
            void Difficulty(int i)
            {
                level = i;
                var dials = setup.Tables.Find("difficulty", (string)difficulties[i]["table"])?["dials"] as JObject;
                help.text = (string)difficulties[i]["about"];
                if (dials != null) help.text += "\n" + string.Join(" · ", dials.Properties().Take(3)
                    .Select(p => p.Name.Replace('_', ' ') + " " + p.Value));
            }
            Choice(scroll, "Difficulty", difficulties.Select(d => (string)d["name"]).ToArray(), level, Difficulty);
            scroll.Add(help);
            Difficulty(level);
            Text(scroll, "Seed", 16, true);
            var input = new TextField { value = seed, maxLength = 20 };
            input.style.fontSize = 18;
            input.RegisterValueChangedCallback(e => seed = CampaignSetup.CleanSeed(e.newValue));
            input.RegisterCallback<FocusOutEvent>(_ => input.SetValueWithoutNotify(seed));
            scroll.Add(input);
            var start = new Button(() => ShowStates(scroll)) { text = "View starting states" };
            start.style.height = 42;
            start.style.fontSize = 18;
            start.style.marginTop = 20;
            scroll.Add(start);
        }

        void Describe(VisualElement info)
        {
            info.Clear();
            var t = setup.Tables;
            var n = t["nations"][nation];
            var opening = t.Find("startNations", nation);
            string arch = (string)n["archetype"] ?? "";
            var type = t.Find("archetypes", arch);
            Text(info, (string)n["name"] + (type == null ? "" : " · " + type["name"]), 24, true);
            if (setup.Nations.Count > 20)
                Text(info, $"{setup.Nations.Count} playable nations · {n["pop"]} thousand people · {(double?)n["literacy"]:P0} literacy");
            if (setup.Map.StartsWith("earth", StringComparison.Ordinal))
                Text(info, "Approximate borders, regional groupings and estimated starting industries and laws.", 15);
            if (labels["forks"][arch] is JArray paths) Text(info, $"1851–1865 · {paths[0]} or {paths[1]}");
            double? cash = (double?)opening?["treasury"] ?? (double?)n["treasury"];
            double debt = (double?)opening?["debt"] ?? 0;
            Text(info, $"{setup.States(nation).Count()} states · " +
                (cash.HasValue ? $"Treasury £{cash:N0}" : "No treasury figure") +
                (debt > 1 ? $" · Debt £{debt:N0}" : " · No debt"));
            if (t["states"][0]["rings"] != null) Text(info, "Largest industries · " + string.Join(" · ", setup.Industries(nation)));
            else if (labels["starts"][arch] is JArray start)
                Text(info, $"Strengths · {start[0]}\nBottleneck · {start[1]}\nFirst builds · {start[2]}");
            if (type?["lawLean"] != null) Text(info, "Law preferences · " + type["lawLean"], 16);
        }

        void ShowStates(ScrollView scroll)
        {
            scroll.Clear();
            scroll.Add(new Button(Draw) { text = "Back to setup" });
            Text(scroll, (string)setup.Tables["nations"][nation]["name"], 32, true);
            foreach (var s in setup.States(nation))
                Text(scroll, $"{s["name"]} · {s["terrain"]} · {s["pop"]} thousand people");
        }
    }
}
