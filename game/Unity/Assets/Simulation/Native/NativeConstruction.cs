using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeConstruction
    {
        static bool Yes(JToken v) => v != null && v.Type != JTokenType.Null && (v is JContainer || Scalar.Flag(v));
        static bool Live(JToken a) => !Yes(a["done"]) && !Yes(a["abandoned"]);
        static int Id(NativeWorld w,string table,string id) => id == null ? -1 : Scalar.OptionalInteger(w.Data[table]?["index"]?[id]) ?? -1;
        static JToken Row(NativeWorld w,string table,string id) {
            int i=Id(w,table,id);
            return i<0 ? null : w.Data[table]["rows"][i];
        }
        static double At(NativeWorld w,JToken col,int i,double fallback=0) =>
            col==null || col.Type==JTokenType.Null ? fallback :
            col is JArray ? Scalar.OptionalReal(col[i]) ?? fallback : NativeWorld.NumberAt(w.Column(col), i);
        static int Host(NativeWorld w,int s) => (int)At(w,w.State["states"]["nation"],s);
        static int Level(NativeWorld w,int n,string group) {
            var d=w.State["diplo"];
            int leader=(int)At(w,d?["union"],n,-1);
            return leader<0 ? 0 : Scalar.OptionalInteger(d["blocs"]?.FirstOrDefault(b=>Scalar.Integer(b["leader"])==leader)?["principles"]?[group]) ?? 0;
        }
        public static double BuildMult(NativeWorld w,string type,int s) => type switch {
            "port" when Level(w,Host(w,s),"internal_trade")>=3 => .75,
            "wagonyard" or "railway" when Level(w,Host(w,s),"construction")>=1 => .75,
            _ => 1
        };
        public static bool BuildingOpen(NativeWorld w,int n,string type) {
            var r=Row(w,"buildings",type);
            if(r==null||Yes(r["retired"])) return false;
            if(w.Data["techs"]==null || !(r["unlockTechs"] is JArray tech))
                return r["fromYear"]?.Type==JTokenType.Null || r["fromYear"]==null ||
                    Scalar.Integer(w.State["startYear"])+Scalar.Integer(w.State["week"])/52 >= Scalar.Integer(r["fromYear"]);
            bool Known(JToken t) {
                int i=t.Type==JTokenType.String?Id(w,"techs",Scalar.Text(t)):Scalar.Integer(t);
                return i>=0 && At(w,w.State["nations"]["tech"],n*((JArray)w.Data["techs"]["rows"]).Count+i)==1;
            }
            if(!Yes(r["start"]) && (tech.Count==0||!Known(tech[0])))return false;
            bool any=false;
            foreach(var m in w.Data["methods"]?["rows"]??new JArray()){
                if(Scalar.Text(m["building"])!=type)continue;
                any=true;
                if(Yes(m["openTech"]))continue;
                if(m["principle"] is JObject pr && Level(w,n,Scalar.Text(pr["group"]))<Scalar.Integer(pr["level"]))continue;
                if(Yes(m["start"]) || (m["needs"] as JArray??new JArray()).All(Known))return true;
            }
            return !any;
        }
        static string Slot(string type) => type switch {
            "farm" or "opiump" or "orchard" or "cottonp" or "sugarp" or "tobaccop" or "teap" or "coffeep" or "silkp" or "vineyard" or "stock"=>"arable",
            "timbercamp"=>"forest","fishery"=>"fish",_=>null
        };
        static string Key(string type) => Slot(type)??"type:"+type;
        // Only table data enters this cache. Building and site usage is
        // measured afresh for every valuation, including foreign owners.
        sealed class Terrain
        {
            internal readonly (double Limit,bool Subtract)[] Rows;
            internal readonly string[] Keys;
            internal Terrain(NativeWorld w,GameTables tables)
            {
                int types=tables["buildings"].Count,states=tables["states"].Count;
                Keys=new string[types];
                Rows=new (double,bool)[states*types];
                for(int j=0;j<types;j++)
                {
                    string type=Scalar.Text(tables["buildings"][j]["id"]);
                    Keys[j]=Key(type);
                    bool test=Row(w,"buildings",type)?["output"]?.Type==JTokenType.String;
                    for(int s=0;s<states;s++)
                        Rows[s*types+j]=test ? (double.PositiveInfinity,false) : SiteLimit(w,s,type);
                }
            }
        }
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,Terrain> TerrainByTable=new();
        static Terrain ReadTerrain(NativeWorld w)
        {
            var tables=NativeData.Tables(w.Data);
            return TerrainByTable.TryGetValue(tables,out var cached) ? cached :
                TerrainByTable.GetValue(tables,t=>new Terrain(w,t));
        }

        // Snapshot only for a single valuation. The next owner sees newly started
        // sites. Sum buildings before sites, in their original order, as in LimitRoom.
        internal sealed class Placement
        {
            readonly Terrain terrain;
            readonly Dictionary<(int,string),double> used=new Dictionary<(int,string),double>();
            public Placement(NativeWorld w,IEnumerable<int> states,int[] offset,int host,int? requested)
            {
                if(w.LiveAccounts)terrain=ReadTerrain(w);
                void Add(int state,JToken row,string field)
                {
                    var key=(state,Key(Scalar.Text(row["type"])));
                    used.TryGetValue(key,out double prior);
                    used[key]=prior+Scalar.Real(row[field]);
                }
                foreach(int s in states)
                    if(!requested.HasValue || requested.Value==s)foreach(var b in NativeInvestment.LocalBuildings(w,s))
                        if(Scalar.Integer(b["state"])==s && !Yes(b["plot"]) && !Yes(b["closed"]) && Scalar.Real(b["capacity"])>0)
                            Add(s,b,"capacity");
                foreach(var site in requested.HasValue?NativeInvestment.LocalSites(w,requested.Value):NativeInvestment.SitesFor(w,host))
                {
                    int state=Scalar.Integer(site["state"]);
                    if((!requested.HasValue || state==requested.Value) && offset[state]>=0 && Live(site) && !Yes(site["retool"])) Add(state,site,"size");
                }
            }
            internal double Room(NativeWorld w,int s,string type,int j)
            {
                if(terrain==null)return LimitRoom(w,s,type,this);
                var row=terrain.Rows[s*terrain.Keys.Length+j];
                if(!row.Subtract)return row.Limit;
                used.TryGetValue((s,terrain.Keys[j]),out double amount);
                return Math.Max(0,row.Limit-amount);
            }
            public double Used(int s,string type) => used.TryGetValue((s,Key(type)),out double value)?value:0;
        }

        static (double Limit,bool Subtract) SiteLimit(NativeWorld w,int s,string type)
        {
            var row=w.Data["states"]["rows"][s];
            if(type=="port"||type=="shipyard")return (Scalar.OptionalReal(row["harbour"])>0?double.PositiveInfinity:0,false);
            string crop=type switch {
                "cottonp"=>"cotton","sugarp"=>"sugar","tobaccop"=>"tobacco","teap"=>"tea","coffeep"=>"coffee",
                "silkp"=>"silk","vineyard"=>"vine","stock"=>"pasture",_=>null
            };
            if(crop!=null && row["crops"]?.Any(x=>Scalar.Text(x)==crop)!=true)return (0,false);
            string deposit=type switch {
                "rubberp"=>"rubber","coalmine"=>"coal","ironmine"=>"iron","goldmine"=>"gold",
                "silvermine"=>"silver","sulfurpit"=>"sulphur","derrick"=>"oil","coppermine"=>"copper",_=>null
            };
            string slot=Slot(type);
            if(slot==null&&deposit==null)return (double.PositiveInfinity,false);
            double limit=slot!=null?Scalar.OptionalReal(row["slots"]?[slot])??0:
                Scalar.OptionalReal(row["deposits"]?.FirstOrDefault(d=>Scalar.Text(d["good"])==deposit)?["known"])??0;
            return (limit,true);
        }

        public static double LimitRoom(NativeWorld w,int s,string type) => LimitRoom(w,s,type,null);
        internal static double LimitRoom(NativeWorld w,int s,string type,Placement placement) {
            if(Row(w,"buildings",type)?["output"]?.Type==JTokenType.String)return double.PositiveInfinity;
            var (limit,subtract)=SiteLimit(w,s,type);
            if(!subtract)return limit;
            if(placement!=null)return Math.Max(0,limit-placement.Used(s,type));
            double used=0;
            foreach(var b in NativeInvestment.LocalBuildings(w,s))
                if(Scalar.Integer(b["state"])==s&&!Yes(b["plot"])&&!Yes(b["closed"])&&Scalar.Real(b["capacity"])>0&&Key(Scalar.Text(b["type"]))==Key(type))
                    used+=Scalar.Real(b["capacity"]);
            foreach(var a in NativeInvestment.LocalSites(w,s))
                if(Scalar.Integer(a["state"])==s&&Live(a)&&!Yes(a["retool"])&&Key(Scalar.Text(a["type"]))==Key(type))used+=Scalar.Real(a["size"]);
            return Math.Max(0,limit-used);
        }
        public static double OrderRoom(NativeWorld w,int s,string type) =>
            LimitRoom(w,s,type)+PrivateLevels(w,s,type)-QueuedLevels(w,s,type);
        static double QueuedLevels(NativeWorld w,int s,string type) =>
            ((w.State["fiscal"] as JObject)?["queue"] as JArray??new JArray()).Where(q=>Scalar.Integer(q["state"])==s&&!(Scalar.OptionalInteger(q["leg"])>=0)&&Key(Scalar.Text(q["type"]))==Key(type)).Sum(q=>Scalar.Real(q["size"]));
        static double PrivateLevels(NativeWorld w,int s,string type) =>
            NativeInvestment.LocalSites(w,s).Where(a=>Live(a)&&Scalar.Integer(a["state"])==s&&Scalar.Text(a["purpose"])!="state"&&Key(Scalar.Text(a["type"]))==Key(type)).Sum(a=>Scalar.OptionalReal(a["size"])??0);
        public static JObject EnsureState(NativeWorld w) {
            var f=(JObject)w.State["fiscal"];
            int n=Scalar.Integer(w.State["dims"]["nNations"]),s=Scalar.Integer(w.State["dims"]["nStates"]);
            if(!(f["queue"] is JArray))f["queue"]=new JArray();
            if(!(f["projects"] is JArray))f["projects"]=new JArray();
            void Init<T>(string key,int len){
                if(!(f[key] is JObject m)||w.Column(m).Length!=len)f[key]=w.AddColumn(new T[len]);
            }
            Init<double>("statePaid",n); Init<int>("stateStarted",n);
            Init<byte>("levee",s); Init<byte>("irrigation",s); Init<byte>("worksPaused",n); Init<byte>("worksAutoPause",n);
            return f;
        }
        static void Emit(NativeWorld w,JArray dest,JObject item) {
            item.AddFirst(new JProperty("week",w.State["week"]));
            dest.Add(item);
        }
    }
}
