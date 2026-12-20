using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMovements
    {
        internal static double[] Numbers(NativeWorld w,JToken t)
        {
            if(t is JArray a) return a.Values<double>().ToArray();
            if(!(t is JObject)) return Array.Empty<double>();
            var values=w.Column(t);
            return NativeWorld.Numbers(values);
        }
        static double At(NativeWorld w,JToken t,int i,double fallback=0)
        {
            // Social security and health are plain lists in campaign saves.
            if(t is JArray list) return i>=0 && i<list.Count ? Scalar.OptionalReal(list[i])??fallback : fallback;
            if(!(t is JObject)) return fallback;
            var a=w.Column(t);
            return i>=0 && i<a.Length ? NativeWorld.NumberAt(a, i) : fallback;
        }
        static int Law(NativeWorld w,int n,int lg)=>(int)At(w,w.State["politics"]["law"],21*n+lg);
        static string Governance(NativeWorld w,int n)=>Scalar.Text(w.Data["nations"]["rows"][n]["governance"])??"monarchy";
        public static double Press(NativeWorld w,int n)=>new[]{.5,.4,.3,0}[Law(w,n,10)];
        public static double Capacity(NativeWorld w,int n)
        {
            string gov=Governance(w,n);
            int add=100+(gov=="monarchy"?200:gov=="presidential_republic"?100:0);
            add+=new[]{200,100,0}[Law(w,n,13)]+new[]{200,100,50,0}[Law(w,n,10)]+new[]{200,100,0,200}[Law(w,n,18)];
            return add*(Law(w,n,0)==3?1.25:1);
        }
        internal static void Record(NativeWorld w,JArray dest,JObject data)
        {
            var row=new JObject {["week"]=w.State["week"]};
            foreach(var item in data.Properties()) row[item.Name]=item.Value;
            dest.Add(row);
        }
        static double PoliceRelief(NativeWorld w,int n)
        {
            double police=At(w,w.State["nations"]["policing"],n);
            if(police==0)return 0;
            return Math.Max(1,At(w,w.State["security"]?["police"]?["size"],n))*(police==1?.15:.10);
        }

        static JObject Security(NativeWorld w,int n)
        {
            var nations=w.State["nations"];
            double police=At(w,nations["policing"],n),home=At(w,nations["internalSecurity"],n);
            double Size(string key)=>Math.Max(1,At(w,w.State["security"]?[key]?["size"],n));
            double p=police==0?0:Size("police"),h=home==0?0:Size("home_affairs");
            return new JObject {["turmoil"]=PoliceRelief(w,n),["revolution"]=h*.10,
                ["activism"]=h*(home==1?.03:home==2?.05:0),
                ["radicals"]=.05*((police>=2?p:0)+(home==3?h:0)),["loyalists"]=home==3?.05*h:0};
        }
        public static void ComposeOut(NativeWorld w)
        {
            var p=w.State["politics"];
            var owners=Numbers(w,w.State["states"]["nation"]);
            var output=w.Column<double>(p["outMult"]);
            var offers=w.Column<double>(p["offerMult"]);
            int week=Scalar.Integer(w.State["week"]);
            for(int s=0;s<owners.Length;s++)
            for(int c=0;c<4;c++)
            {
                int n=(int)owners[s];
                double o=1,f=1;
                if(n>=0)
                {
                    if(c==2) o*=At(w,w.State["lawFx"]?["smokeWorks"],n,1);
                    o*=At(w,p["moodOut"],n*4+c);
                    f*=At(w,p["moodOffer"],n*4+c);
                }
                foreach(var m in p["mods"])
                {
                    if(Scalar.Integer(m["until"])<=week || Scalar.Integer(m["nation"])!=n || (Scalar.Integer(m["state"])!=-1 && Scalar.Integer(m["state"])!=s)
                        || (Scalar.Integer(m["cls"])!=-1 && Scalar.Integer(m["cls"])!=c)) continue;
                    if(Scalar.Text(m["field"])=="outMult") o*=Scalar.Real(m["mult"]);
                    if(Scalar.Text(m["field"])=="offerMult") f*=Scalar.Real(m["mult"]);
                }
                output[s*4+c]=Math.Max(0,Math.Min(1.2,o));
                offers[s*4+c]=Math.Max(0,Math.Min(1.2,f));
            }
            foreach(var strike in p["strikes"])
                if(Scalar.Integer(strike["until"])>week) output[Scalar.Integer(strike["state"])*4+2]=output[Scalar.Integer(strike["state"])*4+1]=0;
        }
        public static void Bread(NativeWorld w,JArray reasons,JObject scratch)
        {
            int gi=Scalar.OptionalInteger(w.Data["goods"]["index"]["grain"])??-1;
            var ring=Numbers(w,w.State["politics"]["grainRing"]);
            var price=Numbers(w,w.State["markets"]["price"]);
            var flags=new JArray();
            int s=0;
            foreach(var x in scratch["politicsPin"]["bread"])
            {
                double sum=0;
                if(Scalar.Real(x)>=0) flags.Add(Scalar.Integer(x));
                else if(gi<0) flags.Add(0);
                else
                {
                    for(int k=0;k<60;k++) sum+=ring[s*60+k];
                    flags.Add(price[s*Scalar.Integer(w.State["dims"]["nGoods"])+gi]>1.4*(sum/60)?1:0);
                }
                s++;
            }
            scratch["bread"]=flags;
        }

        public static void Mood(NativeWorld w,int week)
        {
            var p=w.State["politics"] as JObject;
            var h=w.State["households"];
            if(!(p?["rad"] is JObject) || !(h?["heads"] is JObject)) return;
            var packet=new JObject {["week"]=week,["states"]=w.State["dims"]["nStates"],["historyStart"]=p["historyStart"],
                ["radWidth"]=11,["loyWidth"]=7,["max"]=99};
            var columns=new System.Collections.Generic.Dictionary<string,double[]>(8);
            columns["heads"]=Numbers(w,h["heads"]);
            foreach (string key in new[]{"rad","loy","headsPrev","solPrev"})
                if (p[key]!=null) columns[key]=Numbers(w,p[key]);
            columns["wl"]=Numbers(w,h["wl"]);
            columns["solAdd"]=Numbers(w,w.State["health"]?["solAdd"]);
            if(!(p["moodHistory"] is JObject))
            {
                var shape=new JObject();
                foreach(var x in p.Properties())
                    if(x.Value is JObject a && Scalar.Text(a["$ta"])=="Float64Array") shape[x.Name]=w.Column(a).Length;
                packet["shape"]=shape;
            }
            var result=WeeklyMood.Run(packet,columns);
            foreach(var x in ((JObject)result["allocate"]).Properties())
                p[x.Name]=w.AddColumn(Enumerable.Repeat(Scalar.Real(x.Value[1]),Scalar.Integer(x.Value[0])).ToArray());
            var pairs=columns["pairs"];
            if(result["historyStart"]!=null)
            {
                p["historyStart"]=result["historyStart"];
                foreach(string key in new[]{"headsPrev","solPrev"}) columns[key].CopyTo(w.Column(p[key]),0);
                pairs.CopyTo(w.Column(p["previousMood"]),0);
            }
            var history=w.Column<double>(p["moodHistory"]);
            for(int i=0,j=Scalar.Integer(result["offset"]);i<pairs.Length;i+=2,j+=Scalar.Integer(result["stride"]))
            {
                history[j]=pairs[i];
                history[j+1]=pairs[i+1];
            }
        }
    }
}
