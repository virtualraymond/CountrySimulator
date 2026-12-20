using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        internal static readonly string[] LawKeys="economic_system tariff monetary_standard banking working_hours combination poor_relief land_reform immigration education press public_spending factory_smoke franchise patents housing health_system bureaucracy church_and_state policing internal_security".Split(' ');
        internal static readonly string[] GroupKeys="millmasters squires devout leagues grange reform_clubs petty_bourgeoisie armed_forces".Split(' ');
        static readonly string[] LeaderNames="ironmaster cotton_liberal old_squire improving_landlord bishop social_cleric union_secretary firebrand prairie_tribune thrift_farmer schoolman pamphleteer guild_master radical_shopkeeper old_general reforming_officer".Split(' ');
        static readonly int[] Shifts={12,111,10,50,101,61,71,92,91,101,62,41,52,43,3,132,21,111,2,110,93,141,103,132,12,50,132,103,130,101,92,2};
        static JArray LawRows(NativeWorld w)=>(JArray)w.Data["laws"]["rows"];
        // Law definitions are shared read-only data. Index once per dataset,
        // preserving table order within equal step numbers.
        sealed class LawIndex
        {
            internal readonly int[][] Order;
            internal readonly int[] Base,Shift;
            internal readonly int Count,DepressionTariff,DepressionSpend;
            internal LawIndex(JArray rows)
            {
                Order=BuildLawOrder(rows);
                Count=rows.Count;
                Base=new int[Count*8];
                for(int i=0;i<Count;i++)
                    for(int g=0;g<8;g++)
                        Base[g*Count+i]=Scalar.OptionalInteger(rows[i]["stances"]?[GroupKeys[g]])??0;
                int Row(int code)
                {
                    var list=Order[code/10];
                    int step=code%10;
                    return step<list.Length ? list[step] : -1;
                }
                Shift=Array.ConvertAll(Shifts,Row);
                DepressionTariff=Row(12); DepressionSpend=Row(110);
            }
        }
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<JArray,LawIndex> LawOrder =
            new System.Runtime.CompilerServices.ConditionalWeakTable<JArray,LawIndex>();
        static LawIndex IndexLaws(NativeWorld w)=>LawOrder.GetValue(LawRows(w),rows=>new LawIndex(rows));
        internal static int[][] OrderedLaws(NativeWorld w) => IndexLaws(w).Order;
        static int[][] BuildLawOrder(JArray rows)
        {
            var groups=Enumerable.Range(0,rows.Count).ToLookup(i=>Scalar.Text(rows[i]["group"]));
            return LawKeys.Select(key=>groups[key].OrderBy(i=>Scalar.OptionalInteger(rows[i]["order"])??0).ToArray()).ToArray();
        }
        internal static int[] Ordered(NativeWorld w,int lg) => OrderedLaws(w)[lg];
        public static int LawRow(NativeWorld w,int lg,int step)
        {
            if(lg<0||lg>=LawKeys.Length||step<0)return -1;
            var list=Ordered(w,lg);
            return step<list.Length?list[step]:-1;
        }
        public static int RetryWeek(NativeWorld w,int n,int lg,int step)
        {
            var a=w.State["politics"]["lockUntil"];
            int count=LawRows(w).Count,row=LawRow(w,lg,step);
            return a is JObject && row>=0 && w.Column(a).Length==count*Scalar.Integer(w.State["dims"]["nNations"])
                ?w.Column<int>(a)[n*count+row]:0;
        }
        static bool HasTech(NativeWorld w,int n,string id)
        {
            var t=w.Data["techs"];
            int? i=Scalar.OptionalInteger(t?["index"]?[id]);
            return i.HasValue && w.State["nations"]["tech"] is JObject a &&
                w.Column<byte>(a)[n*((JArray)t["rows"]).Count+i.Value]==1;
        }
        public static bool LawOpen(NativeWorld w,int n,string id)
        {
            var t=w.Data["techs"];
            if(t==null)return true;
            int? i=Scalar.OptionalInteger(w.Data["laws"]["index"][id]);
            if(i==null)return false;
            foreach(string need in LawRows(w)[i.Value]["needs"] as JArray ?? new JArray())
                if(t["index"][need]!=null && !HasTech(w,n,need))return false;
            return true;
        }
        // Bind once for each contiguous evaluation. Do not cache across
        // elections, changes of leader, or changes to temporary modifiers.
        readonly struct PositionsForNation
        {
            readonly int start;
            readonly LawIndex rows;
            readonly sbyte[] calc;
            readonly byte[] leaders;
            readonly int[] additions;
            readonly bool depression;

            public PositionsForNation(NativeWorld w,int nation)
            {
                start=nation*8;
                rows=IndexLaws(w);
                var p=w.State["politics"];
                calc=w.Column<sbyte>(p["calc"]);
                leaders=w.Column<byte>(p["leader"]);
                depression=w.State["banks"] is JObject bank && bank["phase"] is JObject phase &&
                    NativeWorld.IntegerAt(w.Column(phase),nation)==4;
                additions=null;
                foreach(var mod in p["stanceMods"])
                {
                    if(Scalar.Integer(mod["nation"])!=nation || Scalar.Integer(mod["until"])<=Scalar.Integer(w.State["week"]))continue;
                    int group=Scalar.Integer(mod["group"]),step=Scalar.Integer(mod["step"]);
                    if((uint)group>=8 || (uint)step>=(uint)rows.Count)continue;
                    additions??=new int[8*rows.Count];
                    additions[group*rows.Count+step]+=Scalar.Integer(mod["add"]);
                }
            }

            public int At(int g,int row)
            {
                int s=calc[(start+g)*rows.Count+row];
                if(s==127)s=rows.Base[g*rows.Count+row];
                int lt=leaders[start+g];
                if(lt<2)
                {
                    int k=g*4+lt*2;
                    if(rows.Shift[k]==row)s++;
                    if(rows.Shift[k+1]==row)s++;
                }
                if(additions!=null)s+=additions[g*rows.Count+row];
                if(g==0 && depression && (row==rows.DepressionTariff||row==rows.DepressionSpend))s++;
                return Math.Max(-2,Math.Min(2,s));
            }
        }

        public static int Stance(NativeWorld w,int n,int g,int row) => new PositionsForNation(w,n).At(g,row);
        public static void InitHead(NativeWorld w)
        {
            var p=w.State["politics"];
            var rows=(JArray)w.Data["nations"]["rows"];int count=rows.Count;
            p["governance"]=w.AddColumn(rows.Select(r=>(byte)(Scalar.Text(r["governance"]) switch {
                "presidential_republic"=>2,"parliamentary_republic"=>3,"none"=>4,_=>1})).ToArray());
            void Set(string key,Func<JToken> value){if(p[key]==null||p[key].Type==JTokenType.Null)p[key]=value();}
            Set("headGroup",()=>w.AddColumn(w.Column<sbyte>(p["ruling"]).ToArray()));
            Set("insurrection",()=>w.AddColumn(new byte[count]));
            Set("rulers",()=>new JArray(new object[count]));
            Set("confidence",()=>w.AddColumn(Enumerable.Repeat(1d,count).ToArray()));
            Set("confidenceRelief",()=>w.AddColumn(new double[count]));
            Set("reliefEnd",()=>w.AddColumn(new int[count]));
            Set("reliefNow",()=>w.AddColumn(new double[count]));
            Set("impositionUntil",()=>w.AddColumn(new int[count]));
            Set("ideology",()=>new JArray(new object[count]));
            Set("impositionBonus",()=>w.AddColumn(new double[count]));
        }
        public static void Appoint(NativeWorld w,int n,int g)
        {
            var p=w.State["politics"];var old=p["rulers"][n] as JObject;
            w.Column<sbyte>(p["headGroup"])[n]=(sbyte)g;
            var ruler=new JObject{["serial"]=(Scalar.OptionalInteger(old?["serial"])??0)+1,["group"]=g,["since"]=w.State["week"]};
            if(g>=0)ruler["ideology"]=LeaderNames[g*2+(w.Column<byte>(p["leader"])[n*8+g]==1?1:0)];
            p["rulers"][n]=ruler;
        }
        static JObject FiscalInputs(NativeWorld w,int n)
        {
            if(!(w.State["fiscal"] is JObject f) || !(f["on"] is JObject))return null;
            bool On(int k)=>NativeWorld.IntegerAt(w.Column(f["on"]), 5*n+k)!=0;
            double Rate(int k)=>On(k)?w.Column<double>(f["rate"])[n*5+k]:0;
            int goods=Scalar.Integer(w.State["dims"]["nGoods"]);
            JArray Slice(string k,int size)=>new JArray(w.Column<double>(f[k]).Skip(n*size).Take(size));
            return new JObject{["head"]=Rate(0),["land"]=Rate(1),["profit"]=Rate(3),
                ["income"]=On(4)?Slice("band",3):new JArray(),["duty"]=On(2)?Slice("duty",goods):new JArray()};
        }
        internal static JArray PositionView(NativeWorld w,JArray positions)
            => positions?.Annotation<GovernmentRefresh.Positions>()?.Export(LawRows(w))??positions;

        static JArray BuildPositions(NativeWorld w,int n)
        {
            var laws=LawRows(w);
            var order=OrderedLaws(w);
            var table=new GovernmentRefresh.Positions(laws.Count,LawKeys.Length);
            var positions=new PositionsForNation(w,n);
            for(int lg=0;lg<order.Length;lg++)
            {
                int start=table.Count;
                foreach(int i in order[lg])
                {
                    if(!LawOpen(w,n,Scalar.Text(laws[i]["id"])))continue;
                    table.Laws[table.Count]=i;
                    for(int g=0;g<8;g++)table.Values[table.Count*8+g]=positions.At(g,i);
                    table.Count++;
                }
                if(start==table.Count)continue;
                table.Weights[table.Groups]=GovernmentRefresh.Weight(LawKeys[lg]);
                table.Starts[++table.Groups]=table.Count;
            }
            var result=new JArray();
            result.AddAnnotation(table);
            return result;
        }

        public static JObject GovernmentPacket(NativeWorld w,bool rebuild=false,int only=-1) =>
            GovernmentInputs(w,rebuild,only,false);

        static JObject GovernmentInputs(NativeWorld w,bool rebuild,int only,bool direct=true)
        {
            var nations=new JArray();var cards=new JArray();
            var packet=new JObject{["week"]=w.State["week"],["nations"]=nations,["cards"]=cards,
                ["laws"]=new JArray(LawKeys),["headMax"]=1.5,["bandMax"]=new JArray(.05,.1,.2)};
            if(!(w.State["politics"] is JObject p) || !(p["cabinet"] is JObject))return packet;
            if(w.State["events"] is JObject ev)
                foreach(var card in ev["cards"] as JArray ?? new JArray())
                    if(Scalar.Text(card["event"])=="L11")cards.Add(new JArray(card["nation"],(card["unit"] as JObject)?["rebels"]??new JArray()));
            var cabinet=w.Column<byte>(p["cabinet"]);
            for(int n=0;n<cabinet.Length;n++)
            {
                if(cabinet[n]==0 || (only>=0 && only!=n))continue;
                if(!(p["rulers"] is JArray))InitHead(w);
                var groups=new JArray();var positions=new JArray();
                bool cached=!rebuild && p["ideology"][n] is JArray;
                if(cached)
                {
                    if(!direct)foreach(var list in PositionView(w,(JArray)p["ideology"][n]))
                        groups.Add(new JObject{["weights"]=new JArray(list.Select(r=>r["weight"])),["values"]=new JArray(list.Select(r=>r["values"]))});
                }
                else if(direct && w.LiveAccounts)positions=BuildPositions(w,n);
                else for(int lg=0;lg<LawKeys.Length;lg++)
                {
                    var rows=new JArray();
                    foreach(int i in Ordered(w,lg))
                    {
                        var r=LawRows(w)[i];if(!LawOpen(w,n,Scalar.Text(r["id"])))continue;
                        rows.Add(new JObject{["weight"]=1,["group"]=r["groupName"]??r["group"],["name"]=r["name"]??r["id"],
                            ["values"]=new JArray(Enumerable.Range(0,8).Select(g=>Stance(w,n,g,i)))});
                    }
                    if(rows.Count==0)continue;
                    positions.Add(rows);
                    groups.Add(new JObject{["lg"]=lg,["values"]=new JArray(rows.Select(r=>r["values"]))});
                }
                JArray Slice(string key)
                {
                    var source=w.Column(p[key]);
                    var result=new JArray();
                    for(int i=n*8;i<n*8+8;i++)
                        if(key=="party")result.Add(NativeWorld.IntegerAt(source,i));
                        else result.Add(NativeWorld.NumberAt(source,i));
                    return result;
                }
                int? tier=null;
                if(direct && p["taxPressure"] is JObject && w.State["fiscal"] is JObject fiscal &&
                    fiscal["on"] is JObject active && w.Column(active) is byte[] enabled)
                {
                    double[] Rates(string k)=>fiscal[k] is JObject marker?w.Column<double>(marker):null;
                    tier=GovernmentRefresh.FiscalTier(n,Scalar.Integer(w.State["dims"]["nGoods"]),
                        enabled,Rates("rate"),Rates("band"),Rates("duty"));
                }
                var nation=new JObject{["n"]=n,["mask"]=cabinet[n],["head"]=w.Column<sbyte>(p["headGroup"])[n],
                    ["ruling"]=w.Column<sbyte>(p["ruling"])[n],["appoint"]=!(p["rulers"][n] is JObject),
                    ["franchise"]=w.Column<byte>(p["law"])[n*21+13],["kind"]=w.Column<byte>(p["governance"])[n],
                    ["clout"]=direct?null:Slice("clout"),["party"]=direct?null:Slice("party"),["votes"]=direct?null:Slice("votes"),["groups"]=groups,
                    ["confidence"]=w.Column<double>(p["confidence"])[n],["relief"]=w.Column<double>(p["confidenceRelief"])[n],
                    ["end"]=w.Column<int>(p["reliefEnd"])[n],["until"]=w.Column<int>(p["impositionUntil"])[n],
                    ["tax"]=!tier.HasValue && p["taxPressure"] is JObject?FiscalInputs(w,n):null};
                if(!cached)nation.AddAnnotation(positions);
                if(direct)nation.AddAnnotation(new GovernmentRefresh.CachedGroups(cached?(JArray)p["ideology"][n]:positions.Annotation<GovernmentRefresh.Positions>()!=null?positions:null,
                    n,w.Column<double>(p["clout"]),w.Column<double>(p["votes"]),w.Column<sbyte>(p["party"])){TaxTier=tier});
                nations.Add(nation);
            }
            return packet;
        }
        public static void RefreshGovernment(NativeWorld w,bool rebuild=true,int only=-1)
        {
            var packet=GovernmentInputs(w,rebuild,only);var result=GovernmentRefresh.Run(packet);
            var p=w.State["politics"];int index=0;
            foreach(var r in result["rows"])
            {
                var nation=packet["nations"][index++];int n=Scalar.Integer(nation["n"]);
                w.Column<byte>(p["insurrection"])[n]=(byte)r["rebels"];
                if(r["appoint"].Type!=JTokenType.Null)Appoint(w,n,Scalar.Integer(r["appoint"]));
                if(p["taxPressure"] is JObject)w.Column<byte>(p["taxPressure"])[n]=(byte)r["tax"];
                w.Column<double>(p["reliefNow"])[n]=Scalar.Real(r["relief"]);
                w.Column<double>(p["impositionBonus"])[n]=Scalar.Real(r["bonus"]);
                if(nation.Annotation<JArray>() is JArray positions)
                {
                    for(int i=0;i<positions.Count;i++)
                        foreach(var row in positions[i])row["weight"]=result["weights"][Scalar.Integer(nation["groups"][i]["lg"])];
                    p["ideology"][n]=positions;
                }
                w.Column<byte>(p["legitimacy"])[n]=(byte)r["score"];
            }
        }
    }
}
