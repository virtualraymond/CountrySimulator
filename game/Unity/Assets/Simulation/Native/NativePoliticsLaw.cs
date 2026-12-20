using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        static readonly string[] MirrorFields="econ tariffLevel standard banking hours combination poorRelief landReform immigration education press publicSpending smoke franchise patents housing healthSystem bureaucracy churchState policing internalSecurity".Split(' ');
        static readonly int[] TaxPositions={0,1,0,-1,-2,-1,0,0,1,1,0,1,-2,1,0,0,0,0,0,-1,-1,0,0,0,-2,0,0,1,0,1,0,0,-1,-1,0,2,0,1,0,0};
        static readonly string[] TaxKeys={"head","land","duty","profit","income"};
        static void PutNumber(NativeWorld w,JToken field,int i,int value)
        {
            var a=w.Column(field);NativeWorld.SetNumber(a, i, value);
        }
        static void ChangeMirror(NativeWorld w,int n,int lg,int step)
        {
            var state=w.State;var nat=state["nations"];string key=MirrorFields[lg];
            int count=Scalar.Integer(state["dims"]["nNations"]);
            if(lg>=4)
            {
                if(!(nat[key] is JObject)||w.Column(nat[key]).Length!=count)nat[key]=w.AddColumn(new byte[count]);
                if(lg==10)
                {
                    if(!(nat["pressFree"] is JObject)||w.Column(nat["pressFree"]).Length!=count)nat["pressFree"]=w.AddColumn(new byte[count]);
                    PutNumber(w,nat["pressFree"],n,step==3?1:0);
                }
            }
            if(lg==2)
            {
                if(!(nat[key] is JObject)||!((state["continent"] as JObject)?["bullion"] is JObject b))return;
                double par=w.Column<double>(nat["par"])[n];
                if(step!=3)w.Column<double>(nat["metalPar"])[n]=step==0?par/Scalar.Real(b["silverPrice"]):par;
                w.Column<double>(b["parNoted"])[n]=par;
            }
            if(lg==3 && state["central"] is JObject central && central["on"] is JObject on)PutNumber(w,on,n,step==3?1:0);
            if(!(nat[key] is JObject))return;
            PutNumber(w,nat[key],n,step);
            if(lg==1 && step==0)
            {
                int goods=Scalar.Integer(state["dims"]["nGoods"]);
                foreach(string side in new[]{"tariffImp","tariffExp"})if(nat[side] is JObject)
                {
                    var values=w.Column<sbyte>(nat[side]);
                    for(int i=n*goods;i<(n+1)*goods;i++)if(values[i]>0)
                    {
                        values[i]=0;w.Column<int>(nat[side+"Wk"])[i]=-1000000;
                    }
                }
                if(state["ai"] is JObject ai && ai["aimed"] is JArray aims)ai["aimed"]=new JArray(aims.Where(x=>Scalar.OptionalInteger(x["n"])!=n));
                if(state["diplo"] is JObject d && d["warPts"] is JArray pts)d["warPts"]=new JArray(pts.Where(x=>Scalar.OptionalInteger(x["importer"])!=n));
            }
            if(lg==19||lg==20)
            {
                if(!(state["security"] is JObject))state["security"]=new JObject();
                string id=lg==19?"police":"home_affairs";
                if(!(state["security"][id] is JObject))state["security"][id]=new JObject{
                    ["level"]=new JArray(new int[count]),["size"]=new JArray(new int[count])};
                var s=state["security"][id];
                int cap=lg==19&&step>=2?2:0;
                foreach(string tech in lg==19?new[]{"S-SEC1","S-SEC2"}:new[]{"S-AD7","S-AD8","S-SEC3","S-ST6","S-SEC4"})
                    if(w.Data["techs"]==null||!(nat["tech"] is JObject)||HasTech(w,n,tech))cap+=tech=="S-SEC1"?2:1;
                s["level"][n]=step==0?0:Math.Max(1,Math.Min(Math.Min(5,cap),Scalar.Integer(s["level"][n])));
                if(step==0)s["size"][n]=0;
            }
        }
        public static void Enact(NativeWorld w,JArray reasons,JObject scratch,int n,int lg,int step,string how,JArray because=null)
        {
            int week=Scalar.Integer(w.State["week"]),i=n*21+lg;var p=w.State["politics"];
            var laws=w.Column<byte>(p["law"]);int old=laws[i];laws[i]=(byte)step;
            if(lg==13 && old!=step)
            {
                if(p["confidence"] is JObject)
                {
                    double value=1;
                    if(week>0&&step!=0)
                    {
                        var pin=scratch["politicsPin"] as JObject??Gather(w);
                        var headCounts=new NativeWorld.NumericColumn(w,pin["heads"]);
                        var literacy=new NativeWorld.NumericColumn(w,pin["lit"]);
                        double heads=0,city=0,lit=0;int np=Scalar.Integer(pin["nP"]);
                        var owner=w.Column(w.State["states"]["nation"]);
                        for(int s=0;s<owner.Length;s++)if(NativeWorld.IntegerAt(owner, s)==n)
                            for(int j=s*np;j<(s+1)*np;j++)
                            {
                                double h=headCounts.At(j);heads+=h;city+=Scalar.Real(pin["city"][s])*h;lit+=literacy.At(j)*h;
                            }
                        double Factor(double x)=>Math.Min(1,Math.Max(.05,x));
                        if(heads>0)value=Math.Min(1,Factor(city/heads/.25)*Factor(lit/heads/.5)*(laws[n*21+17]==3?1.1:1));
                    }
                    w.Column<double>(p["confidence"])[n]=value;
                    w.Column<double>(p["confidenceRelief"])[n]=w.Column<double>(p["reliefNow"])[n]=value<.8?1-value:0;
                    w.Column<int>(p["reliefEnd"])[n]=week+1040;
                }
                if(step==0)ClearElection(w,n);
            }
            RefreshGovernment(w,true,n);
            ChangeMirror(w,n,lg,step);w.Column<int>(p["since"])[i]=week;
            if(old!=step)LawMethods(w,reasons,scratch,n);
            string nation=Scalar.Text(w.Data["nations"]["rows"][n]["id"]),law=Scalar.Text(LawRows(w)[LawRow(w,lg,step)]["id"]);
            var factors=new JArray(new JObject{["factor"]="how",["value"]=how});
            if(because!=null)foreach(var x in because)factors.Add(x);
            reasons.Add(new JObject { ["week"]=week, ["kind"]="law", ["actor"]=new JObject { ["type"]="nation", ["id"]=nation },
                ["act"]="enact", ["target"]=new JObject { ["type"]="law", ["id"]=law }, ["amount"]=step, ["because"]=factors });
            ((JArray)w.State["alerts"]).Add(new JObject { ["week"]=week, ["kind"]="law-enacted", ["nation"]=nation, ["law"]=law, ["how"]=how });
            var keep=new JArray();
            foreach(var pr in p["promises"])
            {
                if(Scalar.Integer(pr["nation"])!=n||Scalar.Integer(pr["lg"])!=lg){keep.Add(pr);continue;}
                if(Scalar.Integer(pr["step"])==step)continue;
                if(how=="campaign"||how=="decree")((JArray)p["memory"]).Add(new JObject { ["nation"]=n,
                    ["group"]=Scalar.Integer(pr["group"]), ["value"]=-4, ["until"]=week+260, ["code"]="promise_broken" });
                else keep.Add(pr);
            }
            p["promises"]=keep;
        }
        public static string BudgetAct(NativeWorld w,JArray reasons,JObject scratch,int n,int tax)
        {
            if(!(w.State["politics"] is JObject p)||tax<0)return "pass";
            int mask=w.Column<byte>(p["cabinet"])[n];double opp=0;
            for(int g=0;g<8;g++)if((mask&(1<<g))!=0 && TaxPositions[tax*8+g]<0)opp+=w.Column<double>(p["clout"])[n*8+g];
            if(opp<=.5)return "pass";
            int week=Scalar.Integer(w.State["week"]);string nation=Scalar.Text(w.Data["nations"]["rows"][n]["id"]);
            if(p["campaign"][n] is JObject)
                ((JArray)w.State["alerts"]).Add(new JObject { ["week"]=week, ["kind"]="command-rejected", ["command"]="budgetAct",
                    ["code"]="busy", ["nation"]=nation });
            else
            {
                NewCampaign(w,n,"tax:"+TaxKeys[tax],1)["half"]=1;
                reasons.Add(new JObject { ["week"]=week, ["kind"]="law", ["actor"]=new JObject { ["type"]="nation",
                    ["id"]=nation }, ["act"]="campaign", ["target"]=new JObject { ["type"]="tax", ["id"]=TaxKeys[tax] },
                    ["amount"]=opp, ["because"]=new JArray { new JObject { ["factor"]="opposition", ["value"]=opp } } });
            }
            return "campaign";
        }
    }
}
