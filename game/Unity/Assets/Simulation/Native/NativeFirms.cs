using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFirms
    {
        static int Week(NativeWorld w) => Scalar.Integer(w.State["week"]);
        static double Col(NativeWorld w,JToken marker,int n,double fallback=0) =>
            !Has(marker)?fallback:marker is JArray ? Scalar.Real(marker[n]) : NativeWorld.NumberAt(w.Column(marker), n);
        static JObject Row(NativeWorld w,string table,string key) => Scalar.OptionalInteger(w.Data[table]?["index"]?[key]) is int i ?
            (JObject)w.Data[table]["rows"][i] : null;
        static JObject Actor(NativeWorld w,string type,int n) => new JObject {["type"]=type,["id"]=w.Data["nations"]["rows"][n]["id"]};
        static JObject Factor(string name,double value) => new JObject {["factor"]=name,["value"]=value};
        static JObject Note(NativeWorld w,JArray reasons,string actor,int n,string act,JObject target,double amount,JArray why,string kind="building")
        {
            var rec=new JObject { ["week"]=Week(w), ["kind"]="default", ["actor"]=Actor(w,actor,n), ["act"]=act,
                ["target"]=new JObject {["type"]=kind,["id"]=target["id"]}, ["amount"]=amount, ["because"]=why };
            reasons.Add(rec);
            return rec;
        }
        static void OwnerNote(NativeWorld w,JArray reasons,JObject b,string act,double amount,JArray why,int? n=null) =>
            Note(w,reasons,Scalar.OptionalInteger(b["ownerType"])==4?"nation":"owners",n??Scalar.OptionalInteger(b["ownerNation"])??Host(w,b),act,b,amount,why);
        static double Level(NativeWorld w,JObject b)
        {
            var row=Row(w,"buildings",BuildingMetrics.KindOf(b));
            if (D(row,"levelSize")>0) return D(row,"levelSize");
            return row?["output"]?.Type==JTokenType.String ? .1*Math.Max(0,D(b,"built",D(b,"capacity"))) : 1;
        }
        static double Moth(JObject b) => Math.Max(0,Flag(b,"mothballed")?D(b,"capacity"):Math.Min(D(b,"moth"),D(b,"capacity")));
        public static double MothballLevel(NativeWorld w,JArray reasons,JObject scratch,int b,JArray because=null)
        {
            var bd=Building(w,b);
            double cap=D(bd,"capacity"), m=Moth(bd), open=cap-m, lv=Math.Min(Level(w,bd),open);
            BuildingMetrics.Put(bd,BuildingMetrics.Field.LossWeeks,0);
            if (lv<=0) return 0;
            bd["moth"]=m+lv;
            if (open-lv<=1e-9*cap) { bd["moth"]=cap; bd["mothballed"]=true; BuildingMetrics.PutCount(bd,BuildingMetrics.Field.Run,0); }
            else BuildingMetrics.Put(bd,BuildingMetrics.Field.Run,Math.Min((BuildingMetrics.Read(bd,BuildingMetrics.Field.Run)??0),(cap-D(bd,"moth"))/cap));
            var why=because==null?new JArray():new JArray(because);
            why.Add(Factor("book",D(bd,"book"))); why.Add(Factor("mothballed",D(bd,"moth"))); why.Add(Factor("capacity",cap));
            OwnerNote(w,reasons,bd,"mothball",lv,why);
            return lv;
        }
        public static double ReopenLevel(NativeWorld w,JArray reasons,JObject scratch,int b,JArray because=null)
        {
            var bd=Building(w,b);
            double m=Moth(bd),cap=D(bd,"capacity");
            if (m<=0 || Flag(bd,"closed")) return 0;
            double lv=Math.Min(Level(w,bd),m), left=m-lv;
            bd["mothballed"]=false;
            if (left>1e-9*cap) bd["moth"]=left; else bd.Remove("moth");
            if (!Flag(bd,"plot") && bd["emp"] is JArray && cap>0 && Has(w.State["labour"]?["wage"]))
            {
                var e=NativeLabour.ExpectedWeek(w,bd,Scalar.OptionalReal(bd["wage"]));
                double share=(cap-Moth(bd))/cap;
                BuildingMetrics.Put(bd,BuildingMetrics.Field.Revenue,D(e,"rev")*share); BuildingMetrics.Put(bd,BuildingMetrics.Field.Cost,D(e,"cost")*share);
                bd["opened"]=Week(w);
            }
            BuildingMetrics.Put(bd,BuildingMetrics.Field.LossWeeks,0);
            var why=because==null?new JArray():new JArray(because);
            why.Add(Factor("mothballed",left>1e-9*cap?left:0));
            OwnerNote(w,reasons,bd,"reopen",lv,why);
            return lv;
        }
        public static void SwitchNow(NativeWorld w,JArray reasons,JObject scratch,int b,string method)
        {
            var bd=Building(w,b);
            bool staffed=Flag(w.State["labour"],"p10") && bd["emp"] is JArray && !Flag(bd,"plot");
            if (staffed && !Has(bd["empP"])) NativeLabour.EnsureStaff(w,bd);
            RecipeSlot.Change(bd,method);
            if (staffed) NativeLabour.EnsureStaff(w,bd,null,true);
            bd["ramp"]=null; bd["retool"]=0; bd["methodWeek"]=Week(w);
            if (scratch!=null) scratch["prod"]=null;
        }
        static double Empty(JObject b) => D(b,"levels")*(1-(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0)*(BuildingMetrics.Read(b,BuildingMetrics.Field.StaffFill)??1));

        public static void Run(NativeWorld w,JArray reasons,JObject scratch)
        {
            var buildings=(JArray)w.State["buildings"];
            var date=new GameDate(Week(w));
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.FirmBuildings, buildings.Count);
            int blocks=w.LiveAccounts && buildings.Count>=1024 ? Math.Min(6,Math.Max(1,Environment.ProcessorCount/2)) : 1;
            void RecordLoss(int block)
            {
                int end=buildings.Count*(block+1)/blocks;
                for(int i=buildings.Count*block/blocks;i<end;i++)
                {
                    var b=(JObject)buildings[i];
                    if(BuildingMetrics.Plot(b))continue;
                    bool lost=(BuildingMetrics.Read(b,BuildingMetrics.Field.Revenue)??double.NaN)<(BuildingMetrics.Read(b,BuildingMetrics.Field.Cost)??double.NaN) && !Flag(b,"closed") &&
                        !Flag(b,"mothballed") && D(b,"capacity")>0 &&
                        !Flag(Row(w,"buildings",BuildingMetrics.KindOf(b)),"public");
                    BuildingMetrics.Put(b,BuildingMetrics.Field.LossWeeks,
                        lost?(BuildingMetrics.Read(b,BuildingMetrics.Field.LossWeeks)??0)+1:0);
                }
            }
            if(blocks==1)RecordLoss(0);
            else System.Threading.Tasks.Parallel.For(0,blocks,RecordLoss);
            if (!date.MonthEnd) return;
            int start=Week(w)-date.WeekOfMonth;
            LoanLookup lookup=default;
            for (int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];
                if (Flag(b,"closed") || Flag(b,"plot")) continue;
                if(CloseSoleOwner(w,b,start))continue;
                var shares=NormShares(w,b);
                if (shares.Any(s=>Has(s["heldBy"])))
                {
                    foreach (var s in shares.Where(s=>Has(s["heldBy"]))) { s["missedMonths"]=0; s["arrearsWeek"]=-1; }
                    SyncOwner(b,Week(w)); SellHeld(w,reasons,scratch,i);
                    shares=NormShares(w,b);
                }
                System.Collections.Generic.List<JObject> defaults=null;
                foreach (JObject s in shares)
                {
                    if (Has(s["heldBy"])) continue;
                    bool missed=D(s,"arrearsWeek",-1)>=start;
                    double debt=0;
                    foreach (var id in Loans(s))
                    {
                        var loan=lookup.Find(w,id);
                        missed|=D(loan,"arrears")>0 || D(loan,"arrWeek",-1)>=start;
                        debt+=Owed(loan);
                    }
                    double count=missed?D(s,"missedMonths")+1:0;
                    s["missedMonths"]=count;
                    if (missed) Note(w,reasons,Scalar.Integer(s["type"])==4?"nation":"owners",Scalar.Integer(s["id"]),"missed",b,count,
                        new JArray(Factor("missed_months",count),Factor("debt",debt-Math.Min(0,D(shares.Count>1?s:b,"cash")))));
                    if (count>=3) (defaults??=new System.Collections.Generic.List<JObject>()).Add(s);
                }
                SyncOwner(b,Week(w));
                if(defaults!=null)foreach (var s in defaults) Bankrupt(w,reasons,scratch,i,s);
            }
            for (int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i]; var row=Row(w,"buildings",BuildingMetrics.KindOf(b));
                if (Flag(b,"closed") || Flag(b,"plot") || Scalar.OptionalInteger(b["ownerType"])==4 || Flag(row,"public") ||
                    BuildingMetrics.KindOf(b)=="construction" || D(b,"levels")<=0 || row?["output"]?.Type==JTokenType.String) continue;
                double empty=Empty(b), lv=D(b,"levels");
                double count=empty>=1-1e-9 && empty>=.1*lv-1e-9?D(b,"emptyMonths")+1:0;
                b["emptyMonths"]=count>=6?0:count;
                if (count<6) continue;
                if (lv>=2) DownsizeLevel(w,reasons,scratch,i); else Scrap(w,reasons,scratch,i);
            }
            if (w.State["sites"] is JArray sites) foreach (JObject site in sites)
            {
                if (Flag(site,"done")) continue;
                var loan=lookup.Find(w,site["loanId"]);
                if (loan==null) continue;
                double count=D(loan,"arrears")>0?D(loan,"missedMonths")+1:0;
                loan["missedMonths"]=count;
                if (count>0) Note(w,reasons,"owners",Scalar.Integer(site["owner"]),"missed",site,count,
                    new JArray(Factor("missed_months",count),Factor("debt",Owed(loan))),"site");
            }
        }
    }
}
