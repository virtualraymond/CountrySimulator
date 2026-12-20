using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFinance
    {
        sealed partial class Book
        {
            JToken Crisis => S["continent"]["crisis"];
            IEnumerable<(int type,int id)> Holders(int n)
            {
                var nat=S["states"]["nation"];
                int np=Professions;
                for (int s=0;s<w.Column(nat).Length;s++)
                    if (I(nat,s)==n) for (int p=0;p<np;p++) yield return (2,s*np+p);
                yield return (3,n);
                yield return (4,n);
                for (int i=0;i<((JArray)S["buildings"]).Count;i++) if (Home(1,i)==n) yield return (1,i);
                for (int i=0;i<((JArray)S["sites"]).Count;i++) if (Home(6,i)==n) yield return (6,i);
            }
            JObject Inputs(int n)
            {
                double extra=0,speed=1;
                if (S["politics"] is JObject p)
                {
                    extra=D(p["confAdd"])[n];
                    speed=new[]{.75,.75,1,1.25}[I(p["law"],n*21+10)];
                }
                var row=JObject.FromObject(new {
                    capital=Bank("capital")[n],deposits=Bank("deposits")[n],conf=Bank("conf")[n],panic=I(B["panic"],n)==1,
                    loans=Bank("loans")[n],foreign=Bank("foreign")[n],bonds=Bank("bondsHeld")[n],foreignBonds=Bank("foreignBonds")[n],
                    phase=I(B["phase"],n),strain=I(B["strainUntil"],n),noFail=I(B["noFailUntil"],n),panicWeek=I(Crisis["panicWeek"],n),
                    par=Par(n),clearing=Tech(n,"T-34"),avg=N["avgSet"]!=null && I(N["avgSet"],n)!=0?(double?)D(N["outAvg"])[n]:null,
                    extra,speed,oldLend=Bank("loansRing")[n*13+1],oldConf=Bank("confRing")[n*4+1],lastConf=Bank("confRing")[n*4+3],
                    loss=Bank("lossRing").Skip(n*12).Take(12),profit=Bank("profitRing").Skip(n*36).Take(36)
                });
                if (Bank("capital")[n]<0 && Week>=I(B["noFailUntil"],n))
                {
                    row["bailout"]=S["central"]?["card"] is JObject cards && I(cards,n)==2;
                    row["cash"]=new JArray(Holders(n).Select(h=>new JArray(h.type==3?1:h.type==4?2:0,Cash(h.type,h.id))));
                }
                return row;
            }
            void Alert(object fields)
            {
                var alert=JObject.FromObject(fields);
                alert.AddFirst(new JProperty("week",Week));
                ((JArray)S["alerts"]).Add(alert);
            }
            void Roll(string name,int n,int width,double value)
            {
                var a=Bank(name);
                Array.Copy(a,n*width+1,a,n*width,width-1);
                a[(n+1)*width-1]=value;
            }
            void Month()
            {
                var loans=new JArray();
                foreach (JObject l in Loans)
                    if (Scalar.Integer(l["cur"])!=Scalar.Integer(l["bank"]) && Scalar.Integer(l["bType"])!=8)
                        loans.Add(new JArray(l["cur"],l["bank"],l["principal"],l["arrears"]));
                var bonds=new JArray();
                foreach (JObject b in C["bonds"])
                    if (Scalar.Integer(b["issuer"])!=Scalar.Integer(b["holder"]) && Scalar.Text(b["holderType"])!="owners")
                        bonds.Add(new JArray(b["issuer"],b["holder"],b["face"]));
                var result=BankMonth.Run(new JObject {
                    ["week"]=Week,["last"]=Crisis["lastWeek"],["rows"]=new JArray(Enumerable.Range(0,Count).Select(Inputs)),
                    ["loans"]=loans,["bonds"]=bonds
                },null);
                for (int n=0;n<Count;n++)
                {
                    var row=result["rows"][n];
                    Post(n,4,3,n,Scalar.Real(row["dividend"]));
                    Bank("loss12")[n]=Scalar.Real(row["loss"]);
                    Bank("confTarget")[n]=Scalar.Real(row["target"]);
                    Bank("conf")[n]=Scalar.Real(row["beforeFailure"]);
                    double share=Scalar.Real(row["share"]);
                    if (Scalar.Text(row["act"]) is string act)
                    {
                        Set(B["panic"],n,act=="panic"?1:0);
                        Reason("bank",n,act,Scalar.Real(row["loss"]),("loss_share",share),("normal_capital",Scalar.Real(row["norm"])));
                        if (act=="panic")
                        {
                            Set(Crisis["panicWeek"],n,Week);
                            Alert(new {kind="panic",nation=n,loss_share=share});
                        }
                        foreach (var hit in row["hits"])
                        {
                            int m=Scalar.Integer(hit[0]);
                            Bank("conf")[m]=Scalar.Real(hit[1]);
                            reasons.Add(JObject.FromObject(new {week=Week,kind="bank",actor=new {type="bank",id=m},act="contagion",
                                target=new {type="nation",id=n},amount=Scalar.Real(hit[2]),because=new[] {
                                    new {factor="exposure",value=Scalar.Real(hit[3])},new {factor="capital",value=Bank("capital")[m]} }}));
                        }
                    }
                    if (row["failure"] is JObject failure) Fail(n,failure);
                    Bank("conf")[n]=Scalar.Real(row["conf"]);
                    Roll("loansRing",n,13,Scalar.Real(row["lend"]));
                    Roll("confRing",n,4,Scalar.Real(row["conf"]));
                    int phase=Scalar.Integer(row["phase"]);
                    if (I(B["phase"],n)!=phase)
                    {
                        Set(B["phase"],n,phase);
                        Reason("bank",n,"phase",phase,("conf",Bank("conf")[n]),("lend_growth",Scalar.Real(row["growth"])),("loss_share",share));
                    }
                    if (row["timer"]!=null)
                    {
                        int timer=Scalar.Integer(row["timer"]);
                        Set(B["strainUntil"],n,Week+timer);
                        Alert(new {kind="strain",nation=n,timer,conf_drop=Scalar.Real(row["drop"]),defaults=Bank("lossRing")[n*12+11]});
                    }
                    Roll("lossRing",n,12,0);
                }
                if (result["crisis"]!=null)
                {
                    Crisis["count"]=Scalar.Integer(Crisis["count"])+1;
                    Crisis["lastWeek"]=Week;
                    Alert(new {kind="continent-crisis",panic_deposit_share=Scalar.Real(result["crisis"])});
                    reasons.Add(JObject.FromObject(new {week=Week,kind="bank",actor=new {type="continent"},act="crisis",amount=Scalar.Integer(Crisis["count"]),
                        because=new[]{new {factor="panic_deposit_share",value=Scalar.Real(result["crisis"])}}}));
                }
            }
            void Fail(int n,JObject f)
            {
                var holders=Holders(n).ToArray();
                double capital=Bank("capital")[n],deposits=Bank("deposits")[n];
                double recap=Scalar.Real(f["recap"]),rescued=Scalar.Real(f["rescued"]),share=Scalar.Real(f["share"]);
                Post(n,11,3,n,recap);
                Post(n,12,4,n,rescued);
                if (rescued>0 && S["fiscal"] is JObject fiscal)
                {
                    int i=n*18+15;
                    D(F["spendWeek"])[i]+=rescued;
                    D(fiscal["spendTotal"])[i]+=rescued;
                    D(fiscal["spendMonth"])[n]+=rescued;
                }
                var professions=new List<int>();
                double treasuryLoss=0,households=0,businesses=0;
                foreach (var cut in f["cuts"])
                {
                    var (type,id)=holders[Scalar.Integer(cut[0])];
                    double loss=Post(n,10,type,id,Scalar.Real(cut[1]));
                    if (type==4) { treasuryLoss=loss; D(F["treasuryDepositLoss"])[n]+=loss; }
                    else if (type==2)
                    {
                        households+=loss;
                        if (!professions.Contains(id%Professions)) professions.Add(id%Professions);
                    }
                    else businesses+=loss;
                }
                Bank("conf")[n]=Scalar.Real(f["conf"]);
                Array.Clear(Bank("lossRing"),n*12,12);
                Bank("loss12")[n]=0;
                Set(B["panic"],n,0);
                Set(B["freezeUntil"],n,Scalar.Integer(f["freeze"]));
                Set(B["noFailUntil"],n,Scalar.Integer(f["until"]));
                Set(B["failures"],n,I(B["failures"],n)+1);
                Bank("room")[n]=0;
                Reason("bank",n,"fail",Scalar.Real(f["cut"]),("capital",capital),("deposits",deposits),("cut_share",share),
                    ("treasury_loss",treasuryLoss),("rescue",rescued));
                Reason("bank",n,"recap",recap);
                Alert(new {kind="bank-failure",nation=n,cut_share=share,bailout=Scalar.Flag(f["bailout"]),professions,recap,rescued,
                    treasuryLoss,households,businesses,shortfall=Scalar.Real(f["shortfall"])});
                if (!(S["politics"] is JObject p)) return;
                const string code="bank_failure";
                double value=-Math.Min(3,share/.05);
                if (value<0) for (int group=0;group<8;group++)
                    ((JArray)p["memory"]).Add(JObject.FromObject(new {nation=n,group,value,until=Week+260,code}));
                for (int s=0;s<Scalar.Integer(S["dims"]["nStates"]);s++)
                    if (I(S["states"]["nation"],s)==n) NativeMovements.AddUnrest(w,s,10);
                void Stance(int group,int step,int weeks)
                {
                    if (step>=0) ((JArray)p["stanceMods"]).Add(JObject.FromObject(new {nation=n,group,step,add=1,until=Week+weeks,code}));
                }
                int cb=Scalar.Integer(p["lawRows"]["central"]);
                Stance(0,cb,520); Stance(3,cb,260); Stance(5,cb,260); Stance(4,Scalar.Integer(p["lawRows"]["free"]),260);
                int index=n*21+3;
                Set(p["window"],index,Math.Max(I(p["window"],index),Week+52));
            }
        }
    }
}
