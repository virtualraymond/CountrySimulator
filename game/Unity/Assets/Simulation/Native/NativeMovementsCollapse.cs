using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMovements
    {
        public static void PushLaws(NativeWorld w,JArray reasons,JObject scratch,int n,int k)
        {
            if(!(w.State["politics"] is JObject p)) return;
            var angry=Enumerable.Range(0,8).Where(g=>At(w,p["mood"],n*8+g)<0).ToArray();
            if(angry.Length==0) angry=new[]{Math.Max(0,(int)At(w,p["lead"],n))};
            var changes=Favourites(w,n,angry).Where(x=>(int)x["fav"]!=Law(w,n,(int)x["lg"]))
                .OrderByDescending(x=>(double)x["gain"]).ThenBy(x=>(int)x["lg"]).Take(k).ToArray();
            foreach(var x in changes) NativePolitics.Enact(w,reasons,scratch,n,(int)x["lg"],(int)x["fav"],"regime");
        }
    }
}
