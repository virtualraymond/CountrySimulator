using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        void Population(JObject view)
        {
            var panel = Panel();
            var header = Row(panel);
            Text(header, "Population and workforce", 28, true).style.flexGrow = 1;
            Control(header, "Back", Desk);
            Text(panel, $"National unemployment   {(double)view["unemployment"]:P1}");
            var ids = view["states"].Values<string>().ToArray();
            if (ids.Length == 0) { Text(panel, "No states controlled."); return; }
            var names = ids.Select(id => (string)setup.Tables["states"][id]["name"]).ToArray();
            var body = new VisualElement();
            void Select(int i)
            {
                body.Clear();
                var rows = (JArray)view["households"][i];
                var nav = Row(body);
                Control(nav, "Local markets", () => Open("markets", ids[i]));
                Control(nav, "Local buildings", () => Open("buildings", ids[i]));
                Control(nav, "Construction", () => Open("construction", ids[i]));
                Text(body, "Weekly wages are per staff unit. Employment and vacancies are shown in people.", 15);
                for (int p = 0; p < rows.Count; p++)
                {
                    var r = rows[p];
                    if ((double)r["heads"] == 0 && (double)r["vacancies"] == 0) continue;
                    string name = setup.Tables.Has("professions") ? (string)setup.Tables["professions"][p]["name"] : "Households";
                    Text(body, $"{name}    ·    {(double)r["heads"]*1000:N0} people", 20, true);
                    Text(body, $"Employed {(double)r["employed"]*1000:N0}   ·   On plots {(double)r["plots"]*1000:N0}   ·   " +
                        $"Jobless {(double)r["unemployed"]*1000:N0}   ·   Open jobs {(double)r["vacancies"]*1000:N0}   ·   Wage £{(double)r["wage"]:N2}");
                    Text(body, $"Standard of living {(double)r["living"]:N1}   ·   Food needs met {(double?)r["food"]:P0}   ·   " +
                        $"Literacy {(double?)r["literacy"]:P0}   ·   Cash £{(double)r["cash"]:N2}");
                }
            }
            int first = Math.Max(0, Array.IndexOf(ids, (string)view["selectedState"]));
            Choice(panel, "State", names, first, Select);
            panel.Add(body);
            Select(first);
        }
    }
}
