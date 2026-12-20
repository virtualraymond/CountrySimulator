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
            var changes=Favourites(w,n,angry).Where(x=>Scalar.Integer(x["fav"])!=Law(w,n,Scalar.Integer(x["lg"])))
                .OrderByDescending(x=>Scalar.Real(x["gain"])).ThenBy(x=>Scalar.Integer(x["lg"])).Take(k).ToArray();
            foreach(var x in changes) NativePolitics.Enact(w,reasons,scratch,n,Scalar.Integer(x["lg"]),Scalar.Integer(x["fav"]),"regime");
        }
    }
}
