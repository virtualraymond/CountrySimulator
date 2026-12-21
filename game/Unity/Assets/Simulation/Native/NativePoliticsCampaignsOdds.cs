using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.CampaignFields;

namespace Ledger.Simulation
{
    internal static class CampaignFields
    {
        internal static double Read(NativeWorld w, JToken col, int i, double fallback=0) =>
            col is JObject ? NativeWorld.NumberAt(w.Column(col), i) : fallback;
        internal static void Put(NativeWorld w,JToken col,int i,double value)
        {
            var a=w.Column(col);
            NativeWorld.SetNumber(a, i, value);
        }
        internal static double PVal(NativeWorld w,string key,int i,double fallback=0) =>
            Read(w,w.State["politics"][key],i,fallback);
        internal static string Country(NativeWorld w,int n) => Scalar.Text(w.Data["nations"]["rows"][n]["id"]);
        internal static void Notice(NativeWorld w,JObject alert)
        {
            alert["week"]=w.State["week"];
            ((JArray)w.State["alerts"]).Add(alert);
        }
        internal static string[] Taxes={"head","land","duty","profit","income"};
    }

    public static partial class NativePolitics
    {
        public static bool WindowOpen(NativeWorld w,int n,int lg) => PVal(w,"window",21*n+lg)>Scalar.Integer(w.State["week"]);
        public static bool ReservesOk(NativeWorld w,int n)
        {
            var s=w.State; var b=s["banks"]; var c=s["central"]; var nat=s["nations"];
            if(!(b is JObject)||!(nat["par"] is JObject))return true;
            double price=Scalar.Real(s["continent"]["bullion"]["silverPrice"]);
            double vault(JToken x)=>Read(w,x["gold"],n)+Read(w,x["silver"],n)*price;
            return vault(b)+(c is JObject&&c["gold"] is JObject?vault(c):0)>=
                (1d/3)*((Read(w,b["deposits"],n)+Read(w,b["hoard"],n))*Read(w,nat["par"],n));
        }
        static double[] CampaignGains(NativeWorld w,int n,JToken lg,int step)
        {
            if(lg.Type==JTokenType.String)
            {
                int t=Array.IndexOf(Taxes,(Scalar.Text(lg)).Substring(4));
                return t<0?new double[8]:w.Data["politicsConstants"]["TAX_STANCE"][t].Values<double>().ToArray();
            }
            int dest=LawRow(w,Scalar.Integer(lg),step),src=LawRow(w,Scalar.Integer(lg),(int)PVal(w,"law",n*21+Scalar.Integer(lg)));
            var positions=new PositionsForNation(w,n);
            var gains=new double[8];
            for(int g=0;g<8;g++)gains[g]=(double)positions.At(g,dest)-positions.At(g,src);
            return gains;
        }
        public static double[] CabinetVotes(NativeWorld w,int n,JToken lg,int step)
        {
            var v=CampaignGains(w,n,lg,step);
            int mask=(int)PVal(w,"cabinet",n);
            for(int g=0;g<8;g++) if((mask&(1<<g))==0)v[g]=0;
            return v;
        }
        static (JArray pass,JArray stall) CampaignMovements(NativeWorld w,int n,JToken lg,int step)
        {
            var pass=new JArray(); var stall=new JArray();
            if(lg.Type!=JTokenType.Integer||!(w.State["politics"]["mov"] is JObject mov))return(pass,stall);
            int group=Scalar.Integer(lg),cur=(int)PVal(w,"law",21*n+group);
            string name=Scalar.Text(w.Data["politicsConstants"]["LG_IDS"][group]);
            foreach(var m in mov["list"])
            {
                if(Scalar.Integer(m["nation"])!=n||Scalar.Real(m["activism"])<.25)continue;
                var row=w.Data["movements"]["rows"][Scalar.Integer(m["type"])];
                int Value(int k)=>Scalar.OptionalInteger(row["stances"]?[name]?[(Scalar.Text(w.Data["laws"]["rows"][LawRow(w,group,k)]["id"])).Substring(name.Length+1)])??0;
                int d=Value(step)-Value(cur);
                if(d!=0)(d>0?pass:stall).Add(new JObject{["id"]=m["typeId"],["name"]=row["name"],["value"]=Scalar.Real(m["support"])*Math.Min(1,Math.Abs(d)/2d)});
            }
            return(pass,stall);
        }
        public static string CampaignOpen(NativeWorld w,int n,int lg,int step)
        {
            var gate=CampaignGate(w,n,lg,step);
            return gate??(MovementRequired(w,n,lg,step)?"movement_required":null);
        }
        internal static string CampaignGate(NativeWorld w,int n,int lg,int step)
        {
            int row=LawRow(w,lg,step);
            if(row<0)return "unknown_law";
            if(!LawOpen(w,n,Scalar.Text(w.Data["laws"]["rows"][row]["id"]))||
                (lg==20&&step==3&&Read(w,w.State["nations"]["press"],n)<2))return "gate";
            return lg==9&&step==0&&NativeBlocs.Fx(w,n,"noSchools")>0?"bloc_schools":null;
        }
        public static bool MovementRequired(NativeWorld w,int n,JToken lg,int step) =>
            PVal(w,"cabinet",n)!=0&&PVal(w,"legitimacy",n,50)<25&&lg.Type==JTokenType.Integer&&
            !CampaignMovements(w,n,lg,step).pass.Any(x=>Scalar.Real(x["value"])>0);

        public static (double win,double checks) Outlook(double pass,double adv,double stall,int phase=0,int setbacks=0)
        {
            double go=pass+adv+stall;
            if(!(go>0))return (0,double.PositiveInfinity);
            (double win,double checks) Solve(int p,int s)
            {
                if(p>=3)return(1,0);
                if(s>=3)return(0,0);
                var a=Solve(p+1,s);var b=Solve(p,s+1);
                return((pass+adv*a.win+stall*b.win)/go,(1+adv*a.checks+stall*b.checks)/go);
            }
            return Solve(phase,setbacks);
        }
        public static JObject Odds(NativeWorld w,int n,JToken lg,int step,JObject campaign=null)
        {
            var st=CabinetVotes(w,n,lg,step);
            var supG=new double[8];var stallG=new double[8];var stallM=new double[8];
            var conc=new int[8];var pat=new int[8];
            double S=0,sup=0,stall=0;
            for(int g=0;g<8;g++)
            {
                int k=n*8+g;
                double c=PVal(w,"clout",k),md=PVal(w,"mood",k),weight=Math.Max(-1,Math.Min(1,st[g]/2));
                S+=c*weight*((st[g]>0&&md==1)||(st[g]<0&&md<0)?1.25:1);
                if(st[g]>0)sup+=supG[g]=c*weight*(md==1?1.25:1);
                else if(st[g]<0)
                {
                    if(campaign?["patron"]?.Values<int>().Contains(g)==true){pat[g]=1;continue;}
                    conc[g]=campaign?["conceded"]?.Values<int>().Contains(g)==true?1:0;
                    stallM[g]=md==-2?1.5:md==-1?1:.5;
                    stall+=stallG[g]=c*stallM[g]*(conc[g]!=0?.5:1);
                }
            }
            var mv=CampaignMovements(w,n,lg,step);
            foreach(var x in mv.pass)sup+=Scalar.Real(x["value"]);
            foreach(var x in mv.stall)stall+=Scalar.Real(x["value"]);
            int lead=(int)PVal(w,"lead",n,-1);
            bool boost=lead>=0&&st[lead]>0&&PVal(w,"mood",n*8+lead)==1;
            bool half=lg.Type==JTokenType.String||WindowOpen(w,n,Scalar.Integer(lg));
            var mods=campaign?["mods"] as JArray??new JArray();
            double legit=PVal(w,"legitimacy",n,50),speed=legit>=90?.25:legit>=25&&legit<50?-.25:0,success=0;
            foreach(var m in mods){success+=Scalar.OptionalReal(m["success"])??0;speed+=Scalar.OptionalReal(m["speed"])??0;}
            double duration=14*(half?.5:1)*(boost?.8:1)/Math.Max(.1,1+speed);
            int interval=Math.Max(1,(int)Math.Floor(duration)+(duration-Math.Floor(duration)>=.5?1:0));
            stall=Math.Max(0,Math.Min(.75,stall));
            double pass=.05+.25*Math.Max(0,Math.Min(1,sup)),adv=2*pass,f=1;
            if(success!=0){pass=Math.Max(0,pass+success/3);adv=Math.Max(0,adv+2*success/3);}
            if(pass+adv>1-stall){f=(1-stall)/(pass+adv);pass*=f;adv*=f;}
            var o=Outlook(pass,adv,stall,Scalar.OptionalInteger(campaign?["phase"])??0,Scalar.OptionalInteger(campaign?["setbacks"])??0);
            return new JObject { ["S"]=Math.Max(-1,Math.Min(1,S)), ["interval"]=interval, ["pass"]=pass, ["adv"]=adv,
                ["stall"]=stall, ["debate"]=Math.Max(0,1-pass-adv-stall), ["win"]=o.win, ["W"]=o.checks*interval,
                ["st"]=new JArray(st), ["supG"]=new JArray(supG), ["stallG"]=new JArray(stallG), ["stallM"]=new JArray(stallM),
                ["conc"]=new JArray(conc), ["pat"]=new JArray(pat), ["sup"]=sup, ["f"]=f, ["mods"]=mods, ["mSucc"]=success,
                ["mSpeed"]=speed, ["movP"]=mv.pass, ["movS"]=mv.stall };
        }
    }
}
