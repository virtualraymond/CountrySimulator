using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeBlocs
    {
        // Levels in core/politics/consts.js, in browser tie-break order.
        static readonly JObject Effects = JObject.Parse(@"{""food_standardization"":[{""agri"":0.1},{""agri"":0.1,""mortality"":-0.1},{""agri"":0.1,""mortality"":-0.1}],""internal_trade"":[{""port"":0.05,""infra"":0.1},{""port"":0.1,""infra"":0.1,""company"":0.05},{""port"":0.1,""infra"":0.1,""company"":0.05,""portCost"":-0.25}],""external_trade"":[{""tradeCap"":0.25,""tradeAdv"":0.25},{""tradeCap"":0.25,""tradeAdv"":0.25},{""tradeCap"":0.25,""tradeAdv"":0.25}],""market_unification"":[{""infra"":0.1,""noEmbargo"":1},{""infra"":0.1,""noEmbargo"":1},{""infra"":0.1,""noEmbargo"":1}],""foreign_investment"":[{""depMult"":0.5},{""depMult"":0.5,""natNonMember"":-0.5},{""depMult"":0.5,""natNonMember"":-0.5,""investLower"":1}],""transport"":[{""infra"":0.1},{""infra"":0.1,""port"":0.2},{""infra"":0.1,""port"":0.2,""eosCap"":10}],""construction"":[{""carrierCost"":-0.25},{""carrierCost"":-0.25,""buildSpeed"":0.1},{""carrierCost"":-0.25,""buildSpeed"":0.1}],""advanced_research"":[{""schoolsCost"":-0.1,""instSpeed"":0.25,""noSchools"":1,""imposeEdu"":1,""spread"":0.05},{""schoolsCost"":-0.25,""instSpeed"":0.4,""noSchools"":1,""imposeEdu"":1,""spread"":0.05,""aheadPerSchool"":-0.05},{""schoolsCost"":-0.5,""instSpeed"":0.5,""noSchools"":1,""imposeEdu"":1,""spread"":0.05,""aheadPerSchool"":-0.05,""innovCap"":5}],""freedom_of_movement"":[{""quota"":0.25},{""quota"":0.25,""attract"":0.5},{""quota"":0.25,""attract"":0.5,""wide"":1}]}");
        static readonly JObject Weights = JObject.Parse(@"{""UPGRADE"":1000,""food_standardization"":{""base"":100,""gov"":[4,3],""govAdd"":100},""internal_trade"":{""base"":200,""tariffStep"":2,""planned"":true,""lawAdd"":100,""halfWith"":""external_trade""},""external_trade"":{""base"":100,""tariffStep"":0,""lawAdd"":100,""halfWith"":""internal_trade""},""market_unification"":{""base"":200},""foreign_investment"":{""base"":100,""gov"":[0,1],""govAdd"":100},""transport"":{""base"":100,""gov"":[0],""govAdd"":100},""construction"":{""base"":100,""gov"":[0],""govAdd"":100},""advanced_research"":{""base"":100,""gov"":[5],""govAdd"":100},""freedom_of_movement"":{""base"":100,""gov"":[5],""govAdd"":100,""halfIfImmigrationStep"":1}}");
        static int Size(NativeWorld w) => Scalar.Integer(w.State["dims"]["nNations"]);
        static int At(NativeWorld w,JToken marker,int i) => NativeWorld.IntegerAt(w.Column(marker), i);
        static int Law(NativeWorld w,int n,int lg) => At(w,w.State["politics"]["law"],n*21+lg);
        static JObject Led(NativeWorld w,int n) => (w.State["diplo"]?["blocs"] as JArray)?.OfType<JObject>().FirstOrDefault(b=>Scalar.Integer(b["leader"])==n);
        static JObject Member(NativeWorld w,int n) => (w.State["diplo"]?["blocs"] as JArray)?.OfType<JObject>().FirstOrDefault(b=>b["members"].Values<int>().Contains(n));
        static JObject Active(NativeWorld w,int n)
        {
            if (!(w.State["diplo"]?["union"] is JObject union) || n<0 || n>=Size(w)) return null;
            int leader=At(w,union,n);
            return leader<0 ? null : Led(w,leader);
        }
        public static bool SameBloc(NativeWorld w,int n,int m) => Active(w,n)?["members"].Values<int>().Contains(m) == true;
        static double Effect(JObject b,string key)
        {
            double sum=0;
            if (b?["principles"] is JObject p)
                foreach(var group in p.Properties())
                    if (Scalar.Integer(group.Value)>0) sum+=Scalar.OptionalReal(Effects[group.Name]?[Math.Min(3,Scalar.Integer(group.Value))-1]?[key])??0;
            return sum;
        }
        public static double Fx(NativeWorld w,int n,string key) => Effect(Active(w,n),key);
        public static double DepMult(JObject bloc) => Effect(bloc,"depMult");
        public static double ResistanceLaws(NativeWorld w,int n)
        {
            if(w.State["politics"]?["law"]==null) return 0;
            int economy=Law(w,n,0);
            return .25*((economy==0||economy==3?1:0)+Law(w,n,1)-1+1-Law(w,n,8)+2-Law(w,n,10));
        }

        sealed class Dependence { public int Week; public double[] Values; }
        public static double[] Dependency(NativeWorld w)
        {
            int week=Scalar.Integer(w.State["week"]);
            var cache=w.State.Annotation<Dependence>();
            if(cache?.Week==week) return cache.Values;
            int count=Size(w),goods=Scalar.Integer(w.State["dims"]["nGoods"]);
            var held=new double[count*count];
            var total=new double[count];
            foreach(var b in w.State["buildings"])
            {
                if((Scalar.OptionalFlag(b["closed"]))==true) continue;
                int t=At(w,w.State["states"]["nation"],Scalar.Integer(b["state"]));
                if(t<0) continue;
                void Account(int type,int owner,double book,bool bank)
                {
                    if(!bank && type==4) return;
                    total[t]+=book;
                    if(!bank && owner>=0 && owner<count && owner!=t) held[t*count+owner]+=book;
                }
                if(b["shares"] is JArray shares && shares.Count>1)
                    foreach(var s in shares) Account(Scalar.OptionalInteger(s["type"])??3,Scalar.OptionalInteger(s["id"])??-1,Scalar.OptionalReal(s["book"])??0,Scalar.OptionalInteger(s["heldBy"])!=null);
                else Account(Scalar.OptionalInteger(b["ownerType"])??3,Scalar.OptionalInteger(b["ownerNation"])??t,Scalar.OptionalReal(b["book"])??0,Scalar.OptionalFlag(b["bankHeld"])==true && Scalar.OptionalInteger(b["heldBy"])!=null);
            }
            var year=w.State["trade"]?["book"]?["year"] is JObject y?w.Column<double>(y):null;
            for(int t=0;t<count;t++)
            {
                var from=new double[count];
                double all=0;
                for(int m=0;m<count;m++) if(m!=t)
                {
                    for(int g=0;g<goods;g++) from[m]+=year?[(t*count+m)*goods+g]??0;
                    all+=from[m];
                }
                for(int m=0;m<count;m++)
                {
                    int i=t*count+m;
                    held[i]=Math.Min(5,5*((total[t]>0?held[i]/total[t]:0)+(all>0?from[m]/all:0)));
                }
            }
            w.State.RemoveAnnotations<Dependence>();
            w.State.AddAnnotation(new Dependence{Week=week,Values=held});
            return held;
        }
    }
}
