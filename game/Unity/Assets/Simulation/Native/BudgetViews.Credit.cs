using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BudgetViews
    {
        readonly JArray pins=new JArray(),failures=new JArray();
        void BankEvents(NativeWorld w,JArray reasons)
        {
            foreach(var r in reasons??new JArray())
            {
                if((string)r["kind"]!="bank") continue;
                var actor=r["actor"]?["id"];
                var entry=new JObject {["week"]=r["week"]};
                if(actor?.Type==JTokenType.Integer) entry["index"]=actor;
                else if(actor!=null && w.Data["nations"]["index"][(string)actor] is JToken index) entry["index"]=index;
                switch((string)r["act"])
                {
                    case "panic": case "crisis": entry["kind"]=r["act"]; pins.Add(entry); break;
                    case "fail":
                        var cut=r["because"]?.FirstOrDefault(x=>(string)x["factor"]=="cut_share")?["value"];
                        if(cut!=null) entry["cut"]=cut;
                        failures.Add(entry);
                        break;
                }
            }
            for(int i=pins.Count-1;i>=0;i--) if((int)pins[i]["week"]<Week(w)-52) pins.RemoveAt(i);
            while(failures.Count>200) failures.RemoveAt(0);
        }
        static JObject Crisis(NativeWorld w,int n,double reserveRatio)
        {
            var result=new JObject();
            if(B(w,"panic",n)==0 || V(w,w.State["central"]["card"],n)!=0) return result;
            double reserves=Reserves(w,n),capital=B(w,"capital",n),deposits=B(w,"deposits",n);
            result["lend"]=new JArray(Info("need","Reserves to 1.2 × the requirement","life-ring",
                CentralBank.LolrNeed(reserves,deposits,reserveRatio,capital),"money"),
                Info("held","Central bank gold","gold",V(w,w.State["central"]["gold"],n),"money"));
            result["suspend_gold"]=new JArray(Info("kept","Vault metal kept","gold",reserves,"money"));
            double protect=B(w,"noFailUntil",n)-Week(w),cash=0;
            double owners=N(w,"ownersCash",n),treasury=N(w,"treasury",n);
            if(protect<=0 && capital<0)
            {
                var s=w.State; var groups=w.Column<double>(s["households"]["cash"]);
                var nations=s["states"]["nation"] is JObject marker?w.Column(marker):null;
                bool Owned(int state)=>(nations==null?0:NativeWorld.NumberAt(nations,state))==n;
                int np=groups.Length/Count(w,"nStates");
                for(int i=0;i<groups.Length;i++) if(Owned(i/np)) cash+=Math.Max(0,groups[i]);
                cash+=Math.Max(0,owners); cash+=Math.Max(0,treasury);
                foreach(var bd in s["buildings"]) if(Owned((int)bd["state"])) cash+=Math.Max(0,(double)bd["cash"]);
                foreach(var site in s["sites"] as JArray??new JArray()) if((int)site["nation"]==n) cash+=Math.Max(0,(double)site["cash"]);
            }
            foreach(bool bailout in new[]{true,false})
            {
                double d=Math.Max(0,deposits),need=protect<=0 && capital<0?(.016*d-capital)/1.016:0;
                double recap=Math.Min(need,Math.Min(Math.Max(0,owners),d));
                double rescued=bailout?Math.Min(need-recap,Math.Min(Math.Max(0,treasury),d-recap)):0;
                double eligible=Math.Max(0,cash-recap-rescued),gap=need-recap-rescued;
                double cut=Math.Min(gap,.30*Math.Min(d-recap-rescued,eligible)),share=eligible>0?cut/eligible:0;
                var lines=new JArray(Info("recap","Private owners pay","coin",recap,"money"),
                    Info("rescue","Treasury bailout","treasury",rescued,"money"),
                    Info("loss","Treasury deposits lost","broken-bank",Math.Max(0,treasury-rescued)*share,"money"),
                    Info("cut","All deposit losses","coin",cut,"money"),
                    Info("share","Share lost per holder","coin",share,"pct"));
                if(protect>0) lines.Add(Info("protected","Weeks until another failure is possible","timer",protect,"qty"));
                if(gap>cut) lines.Add(Info("gap","Capital still needed","warning",(gap-cut)*1.016,"money"));
                result[bailout?"bailout":"fail"]=lines;
            }
            return result;
        }
        double? Growth(Func<Sample,double> get)
        {
            if(samples.Count<26) return null;
            double first=samples.Take(13).Sum(get);
            return first>0?samples.Skip(samples.Count-13).Sum(get)/first-1:(double?)null;
        }
        void CreditDetail(NativeWorld w,int n,JObject result,double reserveRatio,bool omitCapital)
        {
            if(!omitCapital) CapitalDetail(w,n,result,reserveRatio);
            result["displayRate"]=NativeFinance.BankRateOf(w,n)+N(w,"premium",n);
            result["credit"]["target"]=B(w,"confTarget",n);
            if(w.State["central"]["rateRule"] is JObject rule) result["credit"]["rule"]=V(w,rule,n);
            result["taxGrowth"]=Growth(x=>x.tax.Sum());
            result["interestGrowth"]=Growth(x=>x.spend[9]);
            var first=samples.FirstOrDefault(x=>x.ratio.HasValue);
            if(samples.Count<4) result["oldRatio"]=null;
            else if(first!=null) result["oldRatio"]=first.ratio;
        }

        void CapitalDetail(NativeWorld w,int n,JObject result,double reserveRatio)
        {
            var rows=(JArray)w.Data["nations"]["rows"];
            var neighbours=new JArray();
            for(int i=0;i<rows.Count;i++)
            {
                var row=rows[i];
                if((bool?)row["playable"]==false || i==n || row["capital"]?.Type!=JTokenType.String) continue;
                double output=N(w,"outputYear",i);
                if(output<=0) continue;
                double par=N(w,"par",i);
                neighbours.Add(new JObject {["id"]=row["id"],["name"]=row["name"]??row["id"],
                    ["size"]=output*(par>0?par:1),["phase"]=Phases[(int)B(w,"phase",i)],["conf"]=B(w,"conf",i),
                    ["panic"]=B(w,"panic",i)!=0,["rate"]=NativeFinance.BankRateOf(w,i),["strain"]=Math.Max(0,B(w,"strainUntil",i)-Week(w))});
            }
            foreach(var bank in result["banks"])
            {
                if(failures.Count==0) break;
                int index=(int)w.Data["nations"]["index"][(string)bank["id"]];
                for(int i=failures.Count-1;i>=0;i--)
                    if((int?)failures[i]["index"]==index) { bank["last"]=failures[i]; break; }
            }
            result["pins"]=new JArray(pins.Where(x=>(string)x["kind"]=="crisis" || (int?)x["index"]==n));
            result["neighbours"]=new JArray(neighbours.OrderByDescending(x=>(double)x["size"]).Take(5));
            result["cards"]=Crisis(w,n,reserveRatio);
        }
    }
}
