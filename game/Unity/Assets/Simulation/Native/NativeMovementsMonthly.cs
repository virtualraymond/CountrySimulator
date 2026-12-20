using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMovements
    {
        static readonly string[] LawGroups="economic_system tariff monetary_standard banking working_hours combination poor_relief land_reform immigration education press public_spending factory_smoke franchise patents housing health_system bureaucracy church_and_state policing internal_security".Split(' ');
        static readonly string[] Groups="millmasters squires devout leagues grange reform_clubs petty_bourgeoisie armed_forces".Split(' ');
        static byte[] Encode(IEnumerable<double> numbers)
        {
            var a=numbers.ToArray();
            var bytes=new byte[a.Length*8];
            Buffer.BlockCopy(a,0,bytes,0,bytes.Length);
            return bytes;
        }
        static double[] Decode(JToken t)
        {
            var bytes=(byte[])t;
            var a=new double[bytes.Length/8];
            Buffer.BlockCopy(bytes,0,a,0,bytes.Length);
            return a;
        }
        static JArray Empty(int count)=>new JArray(Enumerable.Range(0,count).Select(_=>JValue.CreateNull()));
        static void Set(JToken a,int i,JToken value)
        {
            while(a.Count()<=i) ((JArray)a).Add(JValue.CreateNull());
            a[i]=value;
        }
        static JObject Ensure(NativeWorld w)
        {
            int nn=Scalar.Integer(w.State["dims"]["nNations"]);
            var p=w.State["politics"];
            if(!(p["mov"] is JObject)) p["mov"]=new JObject {["list"]=new JArray(),["nextId"]=1};
            var m=(JObject)p["mov"];
            if(!(m["lawSeen"] is JObject marker) || !(w.Column(marker) is sbyte[] a) || a.Length!=nn*21)
                m["lawSeen"]=w.AddColumn(Enumerable.Repeat((sbyte)-1,nn*21).ToArray());
            m["campSeen"]??=Empty(nn);
            m["rev"]??=Empty(nn);
            m["failed"]??=new JArray();
            m["recent"]??=new JArray();
            m["techFix"]??=new JObject();
            return m;
        }
        static JObject Profession(string id)
        {
            string type=id switch {
                "cottagers"=>"peasants","servants"=>"laborers","hands"=>"laborers","operatives"=>"machinists",
                "mechanics"=>"engineers","bookkeepers"=>"clerks","merchants"=>"shopkeepers","professionals"=>"academics",
                "proprietors"=>"capitalists","gentry"=>"aristocrats",_=>id};
            string stratum=type switch {
                "officers" or "aristocrats" or "capitalists"=>"upper",
                "laborers" or "machinists" or "clerks" or "peasants" or "soldiers"=>"lower",_=>"middle"};
            return new JObject {["type"]=type,["stratum"]=stratum,["rural"]=id=="farmers"||id=="cottagers"};
        }
        static double Sol(NativeWorld w,int g)=>Math.Max(0,Math.Min(99,
            At(w,w.State["households"]["wl"],g)+At(w,w.State["health"]?["solAdd"],g)));

        static bool Relevant(NativeWorld w,int n,int g)
        {
            var p=w.State["politics"]; int k=n*8+g;
            return ((int)At(w,p["cabinet"],n)&(1<<g))!=0 || At(w,p["ruling"],n,-1)==g ||
                At(w,p["party"],k,-1)>=0 || At(w,p["clout"],k)>=(At(w,p["rank"],k)!=0?.04:.05);
        }

        public static void Run(NativeWorld w,JArray reasons,JObject scratch)
        {
            var p=w.State["politics"];
            if(!(p is JObject) || !(w.Data["movements"]?["rows"] is JArray rows) || rows.Count==0 || w.Data["laws"]==null) return;
            var m=Ensure(w);
            var pin=scratch["politicsPin"];
            var heads=Numbers(w,pin["heads"]);
            var owner=Numbers(w,w.State["states"]["nation"]);
            var seen=w.Column<sbyte>(m["lawSeen"]);
            var professions=w.Data["professions"]["rows"].Select(x=>Scalar.Text(x["id"])).ToArray();
            int np=professions.Length,week=Scalar.Integer(w.State["week"]),months=Scalar.OptionalInteger(p["months"])??0;
            var laws=new JArray();
            foreach(var group in LawGroups)
                laws.Add(new JArray(w.Data["laws"]["rows"].Where(x=>Scalar.Text(x["group"])==group).OrderBy(x=>Scalar.OptionalInteger(x["order"])??0).Select(x=>x["id"])));
            var types=(JArray)rows.DeepClone();
            foreach(var type in types)
            {
                var stances=new JArray();
                for(int i=0;i<21;i++)
                    stances.Add(new JArray(laws[i].Select(id=>Scalar.OptionalInteger(type["stances"]?[LawGroups[i]]?[(Scalar.Text(id)).Substring(LawGroups[i].Length+1)])??0)));
                type["stances"]=stances;
            }
            var techs=rows.Descendants().OfType<JProperty>().Where(x=>x.Name=="tech" && x.Value.Type==JTokenType.String).Select(x=>Scalar.Text(x.Value)).Distinct().ToArray();
            var nations=new JArray();
            for(int n=0;n<Scalar.Integer(w.State["dims"]["nNations"]);n++)
            {
                var states=Enumerable.Range(0,owner.Length).Where(s=>owner[s]==n).ToArray();
                if(states.Length==0) continue;
                double u=0,h=0;
                foreach(int s in states)
                {
                    double hs=0;
                    for(int i=0;i<np;i++) hs+=heads[s*np+i];
                    h+=hs;u+=hs*At(w,p["unrest"],s);
                }
                bool Known(string id)
                {
                    if(m["techFix"][n+":"+id] is JToken fix) return Scalar.Flag(fix);
                    int t=Scalar.OptionalInteger(w.Data["techs"]?["index"]?[id])??-1;
                    return t>=0 && At(w,w.State["nations"]["tech"],n*w.Data["techs"]["rows"].Count()+t)==1;
                }
                var list=new JArray();
                foreach(var x in m["list"].Where(x=>Scalar.Integer(x["nation"])==n))
                {
                    var record=(JObject)x.DeepClone();
                    var share=Numbers(w,x["share"]);
                    var pairs=new List<double>();
                    if(share.Length==heads.Length)
                        for(int i=0;i<share.Length;i++) if(share[i]!=0){pairs.Add(i);pairs.Add(share[i]);}
                    record["share"]=Encode(pairs);
                    list.Add(record);
                }
                var ig=new JArray();
                for(int k=n*8;k<n*8+8;k++) ig.Add(m["ig"] is JArray a && k<a.Count && a[k] is JArray v?v:new JArray());
                double points=At(w,p["legitimacy"],n,50);
                int tier=(int)At(w,p["taxPressure"],n,-1);
                double radical=1+(points<25?.5:points<50?.25:0)+(tier>=0&&tier<5?new[]{-.2,-.1,0,.5,1}[tier]:0)
                    +new[]{.25,.1,-.1}.ElementAtOrDefault(Law(w,n,5));
                var camp=p["campaign"][n] as JObject;
                nations.Add(new JObject {["n"]=n,["states"]=new JArray(states),["law"]=new JArray(Enumerable.Range(0,21).Select(i=>Law(w,n,i))),
                    ["seen"]=new JArray(seen.Skip(n*21).Take(21)),["campaign"]=camp?["lg"]!=null?
                        new JArray(camp["lg"],camp["target"],camp["lg"]+":"+camp["target"]+":"+camp["start"]):null,
                    ["previous"]=m["campSeen"][n],["capacity"]=Capacity(w,n),["press"]=Press(w,n),["governance"]=Governance(w,n),
                    ["franchise"]=Law(w,n,13),["security"]=Security(w,n),["loyal"]=points>=90?1.33:points>=75?1.25:1,
                    ["radical"]=radical,["unrest"]=h>0?u/h:0,["relevant"]=new JArray(Groups.Where((_,i)=>Relevant(w,n,i))),
                    ["known"]=new JArray(techs.Where(Known)),["ig"]=ig,["list"]=list});
            }
            var cols=new JArray();
            foreach(var x in new[]{pin["heads"],p["rad"],p["loy"],pin["lit"],pin["expected"],pin["city"],pin["jobless"]})
                cols.Add(Encode(Numbers(w,x)));
            cols.Add(Encode(Enumerable.Range(0,heads.Length).Select(g=>Sol(w,g))));
            foreach(var x in new[]{scratch["politicsWSPG"],p["movementAcc"]}) cols.Add(x==null?JValue.CreateNull():new JValue(Encode(Numbers(w,x))));
            var kernel=new PoliticalMovements();
            var r=kernel.Run(new JObject {["nations"]=nations,["professions"]=new JArray(professions.Select(Profession)),
                ["cottager"]=Array.IndexOf(professions,"cottagers"),["week"]=week,["months"]=months,
                ["weeks"]=new GameDate(week).Month%3==2?5:4,["nextId"]=m["nextId"],["recent"]=m["recent"],["failed"]=m["failed"],
                ["cost"]=200,["laws"]=laws,["types"]=types,["cols"]=cols});
            while(r["draw"]!=null) r=kernel.Run(new JObject {["roll"]=w.Random["movements"].Next()});
            Apply(w,reasons,r,m,heads.Length,months);
        }
        static JObject Line(string factor,double amount)=>new JObject {["factor"]=factor,["value"]=amount};
        static void Apply(NativeWorld w,JArray reasons,JObject r,JObject m,int count,int months)
        {
            var p=w.State["politics"];
            var all=(JArray)m["list"];
            var byId=all.ToDictionary(x=>Scalar.Integer(x["id"]));
            foreach(var batch in r["batches"])
            {
                int n=Scalar.Integer(batch["n"]);
                var nation=w.Data["nations"]["rows"][n]["id"];
                void Reason(JToken x,string act,JToken amount,JToken because)=>Record(w,reasons,new JObject {
                    ["kind"]="politics",["actor"]=new JObject {["type"]="nation",["id"]=nation},["act"]=act,
                    ["target"]=new JObject {["type"]="movement",["id"]=x["typeId"]},["amount"]=amount,["because"]=because});
                foreach(var c in batch["changes"])
                {
                    var x=byId[Scalar.Integer(c[0])];
                    NativeWorld.Put(x,"activism",Scalar.Real(c[1]));
                    if(w.Column(x["share"]).Length!=count) x["share"]=w.AddColumn(new double[count]);
                }
                for(int i=0;i<21;i++) w.Column<sbyte>(m["lawSeen"])[n*21+i]=(sbyte)Law(w,n,i);
                m["campSeen"][n]=batch["campaign"];
                foreach(var c in batch["cuts"])
                {
                    var x=byId[Scalar.Integer(c[0])];
                    Reason(x,x["action"]["kind"]+"_cancelled",200,c[1]);
                    x["action"]=null;
                }
                foreach(var c in batch["created"])
                {
                    int id=Scalar.Integer(c[0]);
                    var x=new JObject {["id"]=id,["nation"]=n,["type"]=c[1],["typeId"]=w.Data["movements"]["rows"][Scalar.Integer(c[1])]["id"],
                        ["born"]=w.State["week"],["bornMonth"]=months,["share"]=w.AddColumn(new double[count]),["support"]=0,["popular"]=0,
                        ["strength"]=0,["activism"]=0,["target"]=0,["targetLines"]=new JArray(),["action"]=null,
                        ["igSupport"]=w.AddColumn(new double[8]),["influences"]=new JArray(),["supports"]=new JArray(),["revProgress"]=0};
                    m["nextId"]=id+1;
                    all.Add(x);byId[id]=x;
                    Reason(x,"movement_formed",c[2],new JArray(Line("popular_support",Scalar.Real(c[3])),Line("political_strength",Scalar.Real(c[4]))));
                    Record(w,(JArray)w.State["alerts"],new JObject {["kind"]="movement-formed",["nation"]=nation,["movement"]=x["typeId"]});
                }
                _=w.Random["movements"];
                foreach(var u in batch["updated"])
                {
                    var x=byId[Scalar.Integer(u["id"])];
                    var share=w.Column<double>(x["share"]);
                    Array.Clear(share,0,count);
                    var pairs=Decode(u["share"]);
                    for(int i=0;i<pairs.Length;i+=2) share[(int)pairs[i]]=pairs[i+1];
                    NativeWorld.Put(x,"prevSupport",Scalar.Real(x["support"]));
                    foreach(string key in new[]{"support","popular","strength"}) NativeWorld.Put(x,key,Scalar.Real(u[key]));
                    if(u["gone"]!=null)
                    {
                        Reason(x,"movement_disbanded",u["support"],new JArray(Line(Scalar.Text(u["gone"]),1),Line("support",Scalar.Real(u["support"]))));
                        x.Remove();
                    }
                    if(u["detail"] is JObject detail)
                    {
                        foreach(var field in detail.Properties())
                        {
                            if(field.Value.Type==JTokenType.Float) NativeWorld.Put(x,field.Name,Scalar.Real(field.Value));
                            else x[field.Name]=field.Value;
                        }
                        u["weights"].Values<double>().ToArray().CopyTo(w.Column(x["igSupport"]),0);
                    }
                }
                m["ig"]??=new JArray();
                for(int k=0;k<8;k++) Set(m["ig"],n*8+k,batch["ig"][k]);
            }
            m["failed"]=r["failed"];m["recent"]=r["recent"];
            foreach(string key in new[]{"rad","loy"}) Decode(r[key]).CopyTo(w.Column(p[key]),0);
            if(r["acc"]?.Type==JTokenType.String) p["movementAcc"]=w.AddColumn(Decode(r["acc"]));
        }
    }
}
