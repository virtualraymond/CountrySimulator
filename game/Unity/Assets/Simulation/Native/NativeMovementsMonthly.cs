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
        readonly struct LivingStandards
        {
            readonly NativeWorld.NumericColumn wealth,health;
            internal LivingStandards(NativeWorld w)
            {
                wealth=new NativeWorld.NumericColumn(w,w.State["households"]["wl"]);
                health=new NativeWorld.NumericColumn(w,w.State["health"]?["solAdd"]);
            }
            internal double At(int g)=>Math.Max(0,Math.Min(99,wealth.At(g)+health.At(g)));
        }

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
            int countN=Scalar.Integer(w.State["dims"]["nNations"]);
            var live=new PoliticalMovements.LiveInputs {
                States=new List<int>[countN],Records=new List<JToken>[countN]
            };
            for(int s=0;s<owner.Length;s++)
            {
                int n=(int)owner[s];
                if((uint)n<(uint)countN && owner[s]==n)(live.States[n]??=new List<int>()).Add(s);
            }
            // The kernel reads the originals until Apply. Its mutable shares remain separate.
            foreach(var row in m["list"])
            {
                int n=Scalar.Integer(row["nation"]);
                if((uint)n<(uint)countN)(live.Records[n]??=new List<JToken>()).Add(row);
            }
            var nations=new JArray();
            for(int n=0;n<countN;n++)
            {
                var states=live.States[n];
                if(states==null)continue;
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
                foreach(var x in live.Records[n]??=new List<JToken>())
                {
                    var share=w.TradeValues(x["share"]);
                    live.Prior[Scalar.Integer(x["id"])]=share.Length==heads.Length
                        ?new PoliticalMovements.Membership{Read=i=>share[i],Candidates=share.MovementCandidates()}:null;
                }
                var ig=new JArray();
                for(int k=n*8;k<n*8+8;k++) ig.Add(m["ig"] is JArray a && k<a.Count && a[k] is JArray v?v:new JArray());
                double points=At(w,p["legitimacy"],n,50);
                int tier=(int)At(w,p["taxPressure"],n,-1);
                double radical=1+(points<25?.5:points<50?.25:0)+(tier>=0&&tier<5?new[]{-.2,-.1,0,.5,1}[tier]:0)
                    +new[]{.25,.1,-.1}.ElementAtOrDefault(Law(w,n,5));
                var camp=p["campaign"][n] as JObject;
                nations.Add(new JObject {["n"]=n,["law"]=new JArray(Enumerable.Range(0,21).Select(i=>Law(w,n,i))),
                    ["seen"]=new JArray(seen.Skip(n*21).Take(21)),["campaign"]=camp?["lg"]!=null?
                        new JArray(camp["lg"],camp["target"],camp["lg"]+":"+camp["target"]+":"+camp["start"]):null,
                    ["previous"]=m["campSeen"][n],["capacity"]=Capacity(w,n),["press"]=Press(w,n),["governance"]=Governance(w,n),
                    ["franchise"]=Law(w,n,13),["security"]=Security(w,n),["loyal"]=points>=90?1.33:points>=75?1.25:1,
                    ["radical"]=radical,["unrest"]=h>0?u/h:0,["relevant"]=new JArray(Groups.Where((_,i)=>Relevant(w,n,i))),
                    ["known"]=new JArray(techs.Where(Known)),["ig"]=ig});
            }
            var sol=new double[heads.Length];
            var standards=new LivingStandards(w);
            for(int g=0;g<sol.Length;g++)sol[g]=standards.At(g);
            var acc=p["movementAcc"];
            live.Columns=new[] {heads,(double[])Numbers(w,p["rad"]).Clone(),(double[])Numbers(w,p["loy"]).Clone(),
                Numbers(w,pin["lit"]),Numbers(w,pin["expected"]),Numbers(w,pin["city"]),Numbers(w,pin["jobless"]),sol,
                scratch["politicsWSPG"]==null?null:Numbers(w,scratch["politicsWSPG"]),
                acc==null?null:(double[])Numbers(w,acc).Clone()};
            var kernel=new PoliticalMovements { Live=live };
            var r=kernel.Run(new JObject {["nations"]=nations,["professions"]=new JArray(professions.Select(Profession)),
                ["cottager"]=Array.IndexOf(professions,"cottagers"),["week"]=week,["months"]=months,
                ["weeks"]=new GameDate(week).Month%3==2?5:4,["nextId"]=m["nextId"],["recent"]=m["recent"],["failed"]=m["failed"],
                ["cost"]=200,["laws"]=laws,["types"]=types});
            while(r["draw"]!=null) r=kernel.Run(new JObject {["roll"]=w.Random["movements"].Next()});
            Apply(w,reasons,r,m,heads.Length,months,live);
        }
        static JObject Line(string factor,double amount)=>new JObject {["factor"]=factor,["value"]=amount};
        static void Apply(NativeWorld w,JArray reasons,JObject r,JObject m,int count,int months,PoliticalMovements.LiveInputs live)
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
                    if(w.TradeValues(x["share"]).Length!=count) x["share"]=w.SparseDoubles(count);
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
                        ["born"]=w.State["week"],["bornMonth"]=months,["share"]=w.SparseDoubles(count),["support"]=0,["popular"]=0,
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
                    var share=w.TradeValues(x["share"]);
                    foreach(var pair in live.Updated[Scalar.Integer(u["id"])])share[pair.Key]=pair.Value;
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
                            else
                            {
                                // This private result is consumed exactly once. Detach
                                // arrays so assignment does not clone each line again.
                                var value=field.Value;
                                if(value is JArray)field.Value=JValue.CreateNull();
                                x[field.Name]=value;
                            }
                        }
                        live.Influence[Scalar.Integer(u["id"])].CopyTo(w.Column(x["igSupport"]),0);
                    }
                }
                m["ig"]??=new JArray();
                for(int k=0;k<8;k++) Set(m["ig"],n*8+k,batch["ig"][k]);
            }
            m["failed"]=r["failed"];m["recent"]=r["recent"];
            live.Columns[1].CopyTo(w.Column(p["rad"]),0);
            live.Columns[2].CopyTo(w.Column(p["loy"]),0);
            if(r["acc"]?.Type==JTokenType.String) p["movementAcc"]=w.AddColumn(Decode(r["acc"]));
        }
    }
}
