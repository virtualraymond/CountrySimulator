using System;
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
        }

    }
}
