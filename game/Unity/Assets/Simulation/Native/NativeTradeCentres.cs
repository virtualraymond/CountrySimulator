using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeTrade
    {
        const string Centre="trade_centre";
        static int Leader(NativeWorld w,int n) => n>=0 && w.State["diplo"]?["union"] is JObject u?At(w,u,n):-1;
        static bool HasPrinciple(NativeWorld w,int leader,string principle) => leader>=0 &&
            ((JArray)w.State["diplo"]["blocs"]).Any(b=>(int)b["leader"]==leader && (int?)b["principles"]?[principle]>0);

        public static double PerLevel(NativeWorld w,int n)
        {
            int leader=Leader(w,n);
            return 4800*(1+(n>=0 && leader==n?.25:0)+(HasPrinciple(w,leader,"external_trade")?.25:0));
        }

        static double[] Carried(NativeWorld w)
        {
            var units=new double[(int)w.State["dims"]["nStates"]];
            foreach(var route in w.State["trade"]?["routes"] as JArray ?? new JArray())
            {
                double q=(double?)route["avg"]??(double?)route["flow"]??0;
                if(!(q>0)) continue;
                int src=(int)route["src"],dst=(int)route["dst"];
                if(src>=0) units[src]+=q;
                if(dst>=0) units[dst]+=q;
            }
            return units;
        }

        static int Levels(double size) => Math.Max(1,(int)Math.Ceiling(size-1e-6));
        static bool Open(JToken b) => (string)b["type"]==Centre && (bool?)b["closed"]!=true;
        static bool Enabled(NativeWorld w) => w.Data["buildings"]?["index"]?[Centre]!=null;

        // Trade centres always have a single share held by local owners.
        static void Share(JObject b)
        {
            var share=(b["shares"] as JArray)?.First as JObject ?? new JObject();
            share["type"]=b["ownerType"];
            share["id"]=b["ownerNation"];
            share["lv"]=((int?)b["levels"]??0)>0?(int)b["levels"]:Levels(Math.Max((double?)b["built"]??0,(double)b["capacity"]));
            NativeWorld.Put(share,"book",(double?)b["book"]??0);
            NativeWorld.Put(share,"cash",(double?)b["cash"]??0);
            share["loanIds"]=b["loanIds"]??new JArray();
            share["missedMonths"]=b["missedMonths"]??0;
            share["arrearsWeek"]=b["arrearsWeek"]??-1;
            if((bool?)b["bankHeld"]==true) share["heldBy"]=b["heldBy"]; else share.Remove("heldBy");
            b["shares"]=new JArray(share);
        }

        static JObject NewCentre(NativeWorld w,int state,double capacity)
        {
            var method=(w.Data["methods"]?["rows"] as JArray ?? new JArray()).Where(m=>(string)m["building"]==Centre)
                .OrderByDescending(m=>(bool?)m["start"]??false).ThenBy(m=>(int?)m["order"]??0).FirstOrDefault();
            // Fixed centres have no construction crew or construction materials.
            return JObject.FromObject(new {
                id=Id(w,"states",state)+":"+Centre,type=Centre,method=(string)method?["id"],state,
                capacity,built=capacity,levels=Levels(capacity),run=1,cash=0,held=new JObject(),outAvg=new JObject(),
                soldAvg=new JObject(),inStock=new JObject(),inFill=new JArray(),@short=false,emptyMonths=0,
                sales=(double?)null,runNoted=1,coverMonth=0,lossMonth=0,
                acct=new {made=0,sold=0,mainSold=0,revenue=0,wages=0,inputs=0,profit=0,dividend=0,retained=0,svc=0},
                vintage=-1,ownerNation=Nation(w,state),ownerType=3,book=0,loanIds=new JArray(),
                arrearsWeek=-1,missedMonths=0,lossWeeks=0,mothballed=false,closed=false
            });
        }

        public static int EnsureCentres(NativeWorld w)
        {
            if(!Enabled(w)) return 0;
            var buildings=(JArray)w.State["buildings"];
            var units=Carried(w);
            var byState=new JObject[units.Length];
            foreach(JObject b in buildings) if(Open(b)) byState[(int)b["state"]]??=b;
            int added=0;
            for(int i=0;i<units.Length;i++)
            {
                var b=byState[i];
                int n=Nation(w,i);
                if(b==null)
                {
                    b=NewCentre(w,i,units[i]/PerLevel(w,n));
                    buildings.Add(b);
                    if(w.State["fiscal"] is JObject) b["profitMonth"]=0;
                    added++;
                }
                b["ownerType"]=3;
                b["ownerNation"]=n;
                b.Remove("purpose");
                b["mothballed"]=false;
                b["hold"]=false;
                if(((double?)b["moth"]??0)!=0) b["moth"]=0;
                if(w.State["fiscal"] is JObject) b["runCap"]=1;
                Share(b);
                if(byState[i]==null && w.State["labour"]?["wage"] is JObject) NativeLabour.EnsureStaff(w,b);
            }
            return added;
        }

        public static void Month(NativeWorld w,JArray reasons,JObject scratch)
        {
            if(Enabled(w))
            {
                var units=Carried(w);
                foreach(JObject b in w.State["buildings"])
                {
                    if(!Open(b)) continue;
                    int s=(int)b["state"];
                    double cap=(double)b["capacity"],need=units[s]/PerLevel(w,Nation(w,s));
                    double next=need>cap?need:need<cap*.9?need/.9:cap;
                    if(next==cap) continue;
                    NativeWorld.Put(b,"capacity",next);
                    NativeWorld.Put(b,"built",next);
                    b["levels"]=Levels(next);
                    Share(b);
                }
            }
            if(!(w.State["trade"]?["book"] is JObject book)) return;
            var ring=D(w,book,"ring");
            var month=D(w,book,"month");
            var year=D(w,book,"year");
            int slot=new GameDate((int)w.State["week"]).Month;
            Array.Copy(month,0,ring,slot*month.Length,month.Length);
            Array.Clear(year,0,year.Length);
            for(int m=0;m<12;m++)
                for(int i=0;i<year.Length;i++) year[i]+=ring[m*month.Length+i];
            Array.Clear(month,0,month.Length);
        }
    }
}
