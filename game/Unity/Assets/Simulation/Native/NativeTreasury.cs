using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // A single nation and week. Treasury observes the opening balances,
    // then budget planning sees updated counters and tax measurements.
    public sealed partial class NativeTreasury
    {
        readonly NativeWorld w;
        readonly JArray reasons;
        readonly JObject a, f, nations, politics, d;
        readonly int n, week, count, goods;
        readonly string mode;
        readonly GameDate date;
        readonly double cap;
        static readonly string[] Bands = { "freeze", "short", "in", "over", "surplus" };

        public static int Run(NativeWorld w, JArray reasons, JObject scratch, int n, JObject d, string mode)
            => new NativeTreasury(w, reasons, n, d, mode) { schedule=scratch }.Plan();

        JObject schedule;

        NativeTreasury(NativeWorld world, JArray log, int nation, JObject dials, string control)
        {
            w=world; reasons=log; n=nation; d=dials; mode=control;
            a=(JObject)w.State["ai"];
            f=w.State["fiscal"] as JObject;
            nations=(JObject)w.State["nations"];
            politics=w.State["politics"] as JObject;
            week=Scalar.Integer(w.State["week"]);
            count=Scalar.Integer(w.State["dims"]["nNations"]);
            goods=Scalar.Integer(w.State["dims"]["nGoods"]);
            date=new GameDate(week,Scalar.Integer(w.State["startYear"]));
            cap=f==null ? 0 : Get(nations,"publicSpending") switch { 1=>1.25, 2=>1.5, _=>1 };
        }

        JToken At(JToken field,int i)
        {
            if(field is JArray list) return i<list.Count ? list[i] : null;
            if(!(field is JObject obj)) return null;
            if(obj["$ta"]==null) return obj[i.ToString()];
            var values=w.Column(field);
            return i<values.Length ? new JValue(values.GetValue(i)) : null;
        }
        double Get(JToken obj,string key,int? i=null,double fallback=0)
        {
            var field=(obj as JObject)?[key];
            int index=i??n;
            if(field is JObject marker && marker["$ta"]!=null)
            {
                var values=w.Column(marker);
                return index<values.Length?NativeWorld.NumberAt(values,index):fallback;
            }
            return Scalar.OptionalReal(At(field,index))??fallback;
        }
        bool Flag(JToken obj,string key) => Get(obj,key)!=0;
        JArray Row(JToken obj,string key,int width) =>
            new JArray(Enumerable.Range(n*width,width).Select(i=>At(obj[key],i)));
        void Set(string key,double value,int? index=null)
        {
            int i=index??n;
            if(a[key] is JArray list) { list[i]=value; return; }
            var column=w.Column(a[key]);
            column.SetValue(Convert.ChangeType(value,column.GetType().GetElementType()),i);
        }

        double? Jobless()
        {
            var forced=(At((a["override"] as JObject)?["q"],n) as JObject)?["jobless"];
            if(forced?.Type==JTokenType.Integer || forced?.Type==JTokenType.Float) return Scalar.Real(forced);
            if(!(w.State["labour"] is JObject)) return null;
            double jobs=0, labour=0;
            var h=w.State["households"];
            if(w.LiveAccounts && schedule!=null && mode=="normal")
            {
                var states=NativeAi.Hosts(w,schedule).States[n];
                var unemployed=new NativeWorld.NumericColumn(w,h["jobless"]);
                var workers=new NativeWorld.NumericColumn(w,h["labour"]);
                foreach(int s in states)
                {
                    jobs+=unemployed.At(s);
                    labour+=workers.At(s);
                }
                return labour>0 ? jobs/labour : 0;
            }
            int count=Scalar.Integer(w.State["dims"]["nStates"]);
            for(int s=0;s<count;s++)
                if(Get(w.State["states"],"nation",s)==n)
                {
                    jobs+=Get(h,"jobless",s);
                    labour+=Get(h,"labour",s);
                }
            return labour>0 ? jobs/labour : 0;
        }
        bool Issue(string kind,JObject args) => NativeAi.Issue(w,n,kind,args);
        void Reason(string act,JObject details) => NativeAi.Reason(w,reasons,n,"treasury",act,details);
        static JObject Factor(string name,JToken value) => new JObject { ["factor"]=name,["value"]=value };

        int Plan()
        {
            bool preview=mode=="preview", on=Flag(a,"worksOn");
            var spend=At((a["override"] as JObject)?["spend"],n);
            var packet=new JObject {
                ["preview"]=preview, ["revenue"]=Get(nations,"revenueYear"), ["cash"]=Get(nations,"treasury"),
                ["factor"]=d["B"], ["ring"]=Row(a,"spendRing",13), ["weeks"]=Scalar.OptionalInteger(a["spendWeeks"])??13,
                ["override"]=spend?.Type==JTokenType.Float || spend?.Type==JTokenType.Integer ? spend : null,
                ["phase"]=At((w.State["banks"] as JObject)?["phase"],n), ["jobless"]=Jobless(), ["on"]=on,
                ["enabled"]=Flag(f,"works"), ["forced"]=Flag(f,"forced"), ["repay"]=d["repay"],
                ["surplus"]=Get(a,"surplusWeeks"), ["short"]=Get(a,"shortWeeks"),
                ["works"]=mode!="unclaimed" && f!=null, ["isAI"]=Flag(a,"isAI"),
                ["service"]=Get(nations,"serviceYear"), ["hold"]=Flag(a,"worksHold"),
                ["duration"]=Get(a,"worksWeeks"), ["threshold"]=d["worksOn"], ["lag"]=d["lag"],
                ["k"]=d["k"], ["cap"]=cap };
            var r=TreasuryDesk.Run(packet);
            int status=Scalar.Integer(r["st"]), was=(int)Get(a,"band");
            if(preview) { Set("band",status); return status; }
            Set("bandLo",Scalar.Real(r["lo"]));
            Set("bandHi",Scalar.Real(r["hi"]));
            Set("bandS",Scalar.Real(r["S"]));
            if(status!=was)
            {
                Set("band",status);
                Reason(status==-2?"freeze":"band",new JObject {
                    ["target"]=new JObject { ["type"]="band",["id"]=Bands[status+2] }, ["amount"]=r["cash"],
                    ["because"]=new JArray(Factor("cash",r["cash"]),Factor("band_low",r["lo"]),
                        Factor("band_high",r["hi"]),Factor("spend_week",r["S"]),Factor("was",was>=-2 && was<=2?Bands[was+2]:null)) });
            }
            Set("surplusWeeks",Scalar.Integer(r["surplus"]));
            Set("shortWeeks",Scalar.Integer(r["short"]));
            if(f==null) return 1;
            double pace=Scalar.Real(r["pace"]), keep=pace>0?Scalar.Real(r["keep"]):0;
            if(pace!=Get(a,"repayPace") || pace>0 && keep!=Get(a,"repayKeep"))
            {
                var args=new JObject { ["pace"]=pace };
                if(pace>0) args["keep"]=keep;
                if(Issue("set_repay",args))
                {
                    Set("repayPace",pace); Set("repayKeep",keep);
                    Reason("repay_pace",new JObject { ["amount"]=pace, ["because"]=new JArray(
                        Factor("good_year",Scalar.Flag(r["good"])?1:0), Factor("phase",packet["phase"]),
                        Factor("keep_weeks",keep), Factor("jobless",packet["jobless"])) });
                }
            }

            Track();
            if(Scalar.OptionalFlag(r["stop"])==true) Issue("set_works",new JObject { ["on"]=false });
            if(r["duration"]!=null)
            {
                var enable=new JObject { ["on"]=true,["level"]=r["level"] };
                if(Scalar.Flag(r["restart"])) Issue("set_works",enable);
                if(a["worksHold"]!=null) Set("worksHold",Scalar.Flag(r["hold"])?1:0);
                Set("worksWeeks",Scalar.Integer(r["duration"]));
                if(Scalar.Flag(r["change"]) && Issue("set_works",on?new JObject { ["on"]=false }:enable))
                {
                    Set("worksOn",on?0:1); Set("worksWeeks",0);
                    if(on && status==-2 && a["worksHold"]!=null) Set("worksHold",1);
                    Reason(on?"works_off":"works_on",new JObject { ["amount"]=on?0:r["level"],
                        ["because"]=new JArray(Factor("jobless",packet["jobless"]),Factor("threshold",on?.055:d["worksOn"]),
                        Factor("service_revenue",r["ratio"]),Factor("weeks_held",d["lag"]),Factor("slump_response",d["k"])) });
                }
            }
            Orders(r);
            return 1;
        }
    }
}
