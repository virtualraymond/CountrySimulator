using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class AlertViews
    {
        public void Present(NativeWorld w,int n,JObject view)
        {
            var t=NativeData.Tables(w.Data);
            string me=(string)view["nation"];
            foreach (JObject a in view["alerts"]) a["info"]=Info(t,me,a);
            if (w.State["pop"]?["famState"]==null) return;
            var flags=w.Column(w.State["pop"]["famState"]);
            var owners=w.Column<int>(w.State["states"]["nation"]);
            if (!Enumerable.Range(0,owners.Length).Any(i=>owners[i]==n && Convert.ToBoolean(flags.GetValue(i)))) return;
            Standing(t,me,view,(int)w.State["week"],PopulationTriage.Read(w,n,null));
        }

    }
}
