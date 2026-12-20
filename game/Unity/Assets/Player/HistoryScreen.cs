using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        void History(JObject view)
        {
            var panel = Panel();
            Text(panel, "National accounts", 28, true);
            var top = Row(panel);
            Control(top, "Campaign", Desk);
            Control(top, "Budget", () => Open("budget"));
            Control(top, "Debt and credit", () => Open("debt"));
            Control(top, "Construction", () => Open("construction"));
            Text(panel, "Up to 52 weekly observations since starting or loading this campaign.", 16);
            void Series(string key, string title)
            {
                var values = view["history"][key].Values<double?>().ToArray();
                if (values.Length == 0 || !values.Last().HasValue) return;
                var low = values.Min().Value;
                var high = values.Max().Value;
                double latest = values.Last().Value;
                int week = (int)view["week"];
                string change = values.Length > 1 && values.First().HasValue ?
                    $"    Change £{latest-values.First().Value:+#,0.00;-#,0.00;0.00}" : "";
                Text(panel, $"{title}    £{latest:N2}{change}", 20, true);
                if (values.Length == 1) return;
                var chart = new VisualElement();
                chart.style.height = 95;
                chart.style.backgroundColor = (Color)new Color32(23,39,50,255);
                chart.generateVisualContent += context =>
                {
                    float width = chart.contentRect.width - 16, height = chart.contentRect.height - 16;
                    if (width <= 0 || height <= 0) return;
                    var painter = context.painter2D;
                    painter.strokeColor = new Color32(122,210,196,255);
                    painter.lineWidth = 2.5f;
                    painter.BeginPath();
                    bool line = false;
                    for (int i = 0; i < values.Length; ++i)
                    {
                        if (!values[i].HasValue) { line = false; continue; }
                        float ratio = high == low ? .5f : (float)((high - values[i].Value)/(high-low));
                        var p = new Vector2(8 + width*i/(values.Length-1), 8 + height*ratio);
                        if (line) painter.LineTo(p); else painter.MoveTo(p);
                        line = true;
                    }
                    painter.Stroke();
                };
                panel.Add(chart);
                Text(panel, $"Weeks {week-values.Length+1}–{week}    Low £{low:N2}    High £{high:N2}", 15);
            }
            Series("treasury","Treasury");
            Series("debt","Public debt");
            Series("ownersCash","Investment pool");
            Series("conGov","Government construction per week");
            Series("conPriv","Private construction per week");
        }
    }
}
