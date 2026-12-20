using System;
using System.Linq;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeDiplomacy
    {
        void Card(string name,int nation,JObject unit,string kind="diplo") =>
            NativeEvents.Open(w,reasons,scratch,new JObject{["event"]=name,["nation"]=nation,["unit"]=unit,["kind"]=kind});
        void Propose(int a,int b,string kind)
        {
            if(player==b) Card("P5_AGREE",b,new JObject{["from"]=a,["kind"]=kind});
            else if(Accepts(b,a,kind)) Agreement(a,b,kind,"sign");
            else Reason(b,"refuse",a,0);
        }

        static readonly string[] Groups={"millmasters","squires","devout","leagues","grange","reform_clubs","petty_bourgeoisie","armed_forces"};
        bool Accepts(int b,int a,string kind)
        {
            if(D("rel",b*N+a)<(int)Thresholds[kind]) return false;
            if((kind!="treaty" && kind!="pact") || !tables.Rows("laws").Any()) return true;
            return (double)Answer(b,a)["score"]>=0;
        }
        JObject Answer(int b,int a)
        {
            double ga=GdpGold(w,a),gb=GdpGold(w,b);
            double cmp=5*(ga-gb)/Math.Max(Math.Max(ga,gb),1e-9);
            double min=Math.Max(30000,Math.Min(ga,gb)),trade=Mutual(a,b)/52;
            var laws=tables.Has("laws")?tables["laws"]:null;
            int[] Rows(string group)=>Enumerable.Range(0,laws?.Count??0).Where(i=>(string)laws[i]["group"]==group)
                .OrderBy(i=>(int?)laws[i]["order"]??0).ToArray();
            var economy=Rows("economic_system"); var tariffs=Rows("tariff");
            bool Planned(int n)=>(string)laws[economy[(int)Read(politics["law"],n*21)]]["id"]=="economic_system.planned_economy";
            int own=(int)Read(politics?["law"],b*21+1);
            double Stance(int group,int step)
            {
                int row=tariffs[step],i=b*8+group;
                double s=Read(politics["calc"],i*laws.Count+row);
                if(s==127) s=(int?)laws[row]["stances"]?[Groups[group]] ?? 0;
                double leader=Read(politics["leader"],i);
                if((group==0 || group==6) && leader==0 && step==2 || group==0 && leader==1 && step==0) s++;
                foreach(var mod in politics["stanceMods"])
                    if((int)mod["nation"]==b && (int)mod["group"]==group && (int)mod["step"]==row &&
                        (int)mod["until"]>week) s+=(double)mod["add"];
                if(group==0 && step==2 && Read(state["banks"]?["phase"],b)==4) s++;
                return Math.Max(-2,Math.Min(2,s));
            }
            double groups=0;
            var parts=new JArray();
            var ids=tables.Rows("interest_groups").ToArray();
            for(int g=0;g<8;g++)
            {
                double v=politics!=null && tariffs.Length>0 ?
                    12.5*Read(politics["clout"],b*8+g)*(Stance(g,0)-Stance(g,own)):0;
                groups+=v;
                parts.Add(new JObject{["id"]=g<ids.Length?(string)ids[g]["id"]:g.ToString(),["v"]=v});
            }
            double econ=politics!=null && economy.Length>0 && Planned(a)!=Planned(b)?-50:0;
            JObject Side(double basis,double mult,double scale,double max) => new JObject{
                ["base"]=basis,["gdp"]=Math.Max(-10,Math.Min(10,mult*cmp)),
                ["trade"]=Math.Max(1,Math.Min(max,scale*trade/min))};
            var give=Side(-25,2,50000,10); var receive=Side(-5,4,100000,25);
            double score=(double)give["base"]+(double)give["gdp"]+(double)give["trade"]
                +(double)receive["base"]+(double)receive["gdp"]+(double)receive["trade"]+econ+groups;
            return new JObject{["score"]=score,["freeTrade"]=own==0 || tariffs.Length==0,
                ["give"]=give,["receive"]=receive,["econ"]=econ,["groups"]=groups,["parts"]=parts};
        }
        internal JArray ResolveCard(JObject card,string choice)
        {
            int n=(int)card["nation"];
            var unit=card["unit"];var options=new JArray();
            switch((string)card["event"])
            {
                case "P5_AGREE":
                    int from=(int)unit["from"];string kind=(string)unit["kind"];
                    if(player==n || Accepts(n,from,kind)) options.Add("A");
                    options.Add("B");
                    if(choice=="A" && CheckPropose(w,from,n,kind)==null) Agreement(from,n,kind,"sign");
                    else if(choice!=null) Reason(n,"refuse",from,0);
                    break;
                case "T03":
                    int other=(int)unit["with"];
                    options=new JArray("A","B","C");
                    if(choice=="B") Retaliate(n,other);
                    if(choice=="C" && CheckPropose(w,n,other,"treaty")==null) Propose(n,other,"treaty");
                    break;
                case "P5_DEFAULT":
                    int debtor=(int)unit["debtor"];
                    if(player==n || Read(politics["ruling"],n)==0) options.Add("C");
                    options.Add("B");
                    if(player==n) options.Add("A");
                    if(LandState(n,debtor)>=0) options.Add("D");
                    if(choice!=null) Default(n,debtor,choice);
                    break;
            }
            return options;
        }
        void Default(int m,int n,string choice)
        {
            void Mood(int nation,int g,int value,int weeks,string code) => ((JArray)politics["memory"]).Add(
                new JObject{["nation"]=nation,["group"]=g,["value"]=value,["until"]=week+weeks,["code"]=code});
            if(choice=="A"){Memory(m,n,20,260,"forgive");Mood(m,0,-3,104,"forgive");}
            else if(choice=="B")
            {
                foreach(var b in state["credit"]?["bonds"] as JArray ?? new JArray())
                    if((int)b["issuer"]==n && (string)b["holderType"]=="bank" && (int)b["holder"]==m)
                    {b["term"]=(double)b["term"]*2;b["rate"]=(double)b["rate"]*.5;}
            }
            else if(choice=="D") LandForDebt(m,n);
            else
            {
                int until=week+520;
                if(state["progress"]?["commissionUntil"] is JObject col)
                {
                    var ends=w.Column<int>(col); ends[n]=Math.Max(ends[n],until);
                }
                ((JArray)d["commissions"]).Add(new JObject{["debtor"]=n,["creditor"]=m,["until"]=until});
                foreach(int g in new[]{1,3,4}) Mood(n,g,-2,520,"commission");
                Reason(m,"commission",n,until);
            }
        }
    }
    public static partial class NativeEvents
    {
        static partial void DiplomaticCards(NativeWorld w,JObject card,ref JArray choices,ref bool stale,JArray reasons,JObject scratch,string choice)
        {
            string id=(string)card["event"];
            if(id=="P5_AGREE" || id=="T03" || id=="P5_DEFAULT")
                choices=new NativeDiplomacy(w,reasons,scratch).ResolveCard(card,choice);
            else if(id=="BLOC_INVITE" || id=="BLOC_ASK" || id=="BLOC_IMPOSE")
            {
                stale=NativeBlocs.Stale(w,card);
                choices=stale?new JArray():NativeBlocs.Choices(w,card);
                if(!stale && choice!=null) NativeBlocs.ApplyCard(w,reasons,scratch,card,choice);
            }
        }
    }
}
