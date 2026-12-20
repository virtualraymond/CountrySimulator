using System;
using System.IO;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.UIElements;
using Ledger.Simulation;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        async Task CheckEarthMonths()
        {
            var output=Environment.GetEnvironmentVariable("LEDGER_SAVE_CAPTURE");
            if(!isolatedEarthSlots || setup.Map!="earth1836" || nation!="usa" ||
                string.IsNullOrWhiteSpace(output) || session.Clock.Next.Index!=0 || speed!=0)
                throw new InvalidOperationException("Expected an isolated USA Earth opening");
            Directory.CreateDirectory(output);
            var active=session;
            var surface=page.Q("earth-surface");
            var cameraObject=atlasCamera;
            void Check(int week,int day)
            {
                if(active!=session || active.Clock.Next.Week!=week || active.Clock.Next.DayOfWeek!=day ||
                    (int?)active.View["week"]!=week || active.Warning!=null ||
                    surface==null || page.Q("earth-surface")!=surface || cameraObject==null || cameraObject!=atlasCamera ||
                    !cameraObject.GetComponent<Camera>().isActiveAndEnabled || openPanel!="desk")
                    throw new InvalidOperationException($"Earth overlay or clock changed at week {week} day {day}");
            }
            void Capture(string name)
            {
                var save=active.Snapshot();
                if(name=="Daily" && ((int?)save.State["institutionDays"]!=6 ||
                    (int?)save.Inbox.Root["openingCount"]!=save.Inbox.Count))
                    throw new InvalidDataException("Incomplete sixth-day checkpoint");
                File.WriteAllText(Path.Combine(output,"Ledger"+name+".json"),save.Serialize());
            }
            int completed=0;
            active.Observe=(reasons,alerts)=>
            {
                // Stream directly from the closing ledger, before presentation consumes alerts.
                using var writer=File.CreateText(Path.Combine(output,"LedgerEvents"+(++completed)+".json"));
                using var json=new SaveWriter(writer);
                json.WriteStartObject();
                json.WritePropertyName("reasons");
                reasons.WriteTo(json);
                json.WritePropertyName("alerts");
                alerts.WriteTo(json);
                json.WriteEndObject();
            };
            try
            {
                await Task.Yield();
                Check(0,0);
                await Task.Run(()=>Capture("Opening"));
                for(int week=1;week<=8;week++)
                {
                    for(int day=1;day<=7;day++)
                    {
                        Step(false);
                        double deadline=Time.realtimeSinceStartupAsDouble+1200;
                        while(busy)
                        {
                            if(Time.realtimeSinceStartupAsDouble>deadline)
                                throw new TimeoutException($"Earth stalled at week {week}, day {day}");
                            await Task.Yield();
                        }
                        Check(day==7?week:week-1,day%7);
                        if(day==6 && week==1) await Task.Run(()=>Capture("Daily"));
                        Debug.Log($"Earth overlay week {week} day {day} completed");
                    }
                    if(completed!=week || active.Warning!=null)
                        throw new InvalidDataException(active.Warning??"Missing Earth settlement");
                    await Task.Run(()=>Capture(week==1?"Weekly":"Week"+week));
                    File.WriteAllText(Path.Combine(output,"LedgerWeek"+week+".done"),"");
                    Debug.Log($"Earth overlay captured week {week}");
                }
            }
            finally { active.Observe=null; }
        }
    }
}
