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
            // Failure snapshots all precede any recapitalization. Gather each
            // holder class once, preserving the original order within each bank.
            void SnapshotHolders(BankMonth.Bank[] banks,List<(int type,int id)>[] groups)
            {
                var nation=w.Column(S["states"]["nation"]);
                int np=Professions;
                for(int state=0;state<nation.Length;state++)
                {
                    int n=NativeWorld.IntegerAt(nation,state);
                    if((uint)n>=(uint)groups.Length || groups[n]==null)continue;
                    for(int p=0;p<np;p++)groups[n].Add((2,state*np+p));
                }
                for(int n=0;n<groups.Length;n++)
                {
                    groups[n]?.Add((3,n));
                    groups[n]?.Add((4,n));
                }
                var buildings=(JArray)S["buildings"];
                for(int i=0;i<buildings.Count;i++)
                {
                    int n=NativeWorld.IntegerAt(nation,Scalar.Integer(buildings[i]["state"]));
                    if((uint)n<(uint)groups.Length)groups[n]?.Add((1,i));
                }
                var sites=(JArray)S["sites"];
                for(int i=0;i<sites.Count;i++)
                {
                    int n=Scalar.Integer(sites[i]["nation"]);
                    if((uint)n<(uint)groups.Length)groups[n]?.Add((6,i));
                }
                for(int n=0;n<groups.Length;n++)
                {
                    if(groups[n]==null)continue;
                    var row=banks[n];
                    var ids=row.HolderIds=groups[n].ToArray();
                    row.Holders=new (int,double)[ids.Length];
                    for(int i=0;i<ids.Length;i++)
                    {
                        var h=ids[i];
                        row.Holders[i]=(h.type==3?1:h.type==4?2:0,Cash(h.type,h.id));
                    }
                }
            }
            BankMonth.Bank Inputs(int n)
            {
                double extra=0,speed=1;
                if (S["politics"] is JObject p)
                {
                    extra=D(p["confAdd"])[n];
                    speed=new[]{.75,.75,1,1.25}[I(p["law"],n*21+10)];
                }
                var row=new BankMonth.Bank {
                    Capital=Bank("capital")[n],Deposits=Bank("deposits")[n],Conf=Bank("conf")[n],Panic=I(B["panic"],n)==1,
                    Loans=Bank("loans")[n],Foreign=Bank("foreign")[n],Bonds=Bank("bondsHeld")[n],ForeignBonds=Bank("foreignBonds")[n],
                    Phase=I(B["phase"],n),Strain=I(B["strainUntil"],n),NoFail=I(B["noFailUntil"],n),PanicWeek=I(Crisis["panicWeek"],n),
                    Par=Par(n),Clearing=Tech(n,"T-34"),Average=N["avgSet"]!=null && I(N["avgSet"],n)!=0?(double?)D(N["outAvg"])[n]:null,
                    Extra=extra,Speed=speed,OldLend=Bank("loansRing")[n*13+1],OldConf=Bank("confRing")[n*4+1],LastConf=Bank("confRing")[n*4+3],
                    Profit=Bank("profitRing"),ProfitStart=n*36
                };
                var losses=Bank("lossRing");
                for(int i=n*12;i<n*12+12;i++)row.Loss+=losses[i];
                return row;
            }
            void Alert(JObject fields)
            {
                var alert=fields;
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
                // Only a panic needs a scan of foreign claims. The kernel runs
                // before balances change, with loans ordered ahead of bonds.
                IEnumerable<(int,int,double)> Claims()
                {
                    foreach(JObject l in Loans)
                    {
                        int debtor=Scalar.Integer(l["cur"]),lender=Scalar.Integer(l["bank"]);
                        if(debtor!=lender && Scalar.Integer(l["bType"])!=8)
                            yield return (debtor,lender,Scalar.Real(l["principal"])+Scalar.Real(l["arrears"]));
                    }
                    foreach(JObject b in C["bonds"])
                    {
                        int issuer=Scalar.Integer(b["issuer"]),holder=Scalar.Integer(b["holder"]);
                        if(issuer!=holder && Scalar.Text(b["holderType"])!="owners")
                            yield return (issuer,holder,Scalar.Real(b["face"]));
                    }
                }
                var banks=new BankMonth.Bank[Count];
                List<(int type,int id)>[] groups=null;
                for(int n=0;n<banks.Length;n++)
                {
                    var row=banks[n]=Inputs(n);
                    if(!(row.Capital<0 && Week>=row.NoFail))continue;
                    row.Bailout=S["central"]?["card"] is JObject cards && I(cards,n)==2;
                    groups??=new List<(int,int)>[banks.Length];
                    groups[n]=new List<(int,int)>();
                }
                if(groups!=null)SnapshotHolders(banks,groups);
                var result=BankMonth.Calculate(Week,Scalar.OptionalInteger(Crisis["lastWeek"])??Week,banks,Claims());
                for (int n=0;n<Count;n++)
                {
                    var row=result.Rows[n];
                    Post(n,4,3,n,row.Dividend);
                    Bank("loss12")[n]=row.Loss;
                    Bank("confTarget")[n]=row.Target;
                    Bank("conf")[n]=row.BeforeFailure;
                    double share=row.Share;
                    if (row.Act is string act)
                    {
                        Set(B["panic"],n,act=="panic"?1:0);
                        Reason("bank",n,act,row.Loss,("loss_share",share),("normal_capital",row.Norm));
                        if (act=="panic")
                        {
                            Set(Crisis["panicWeek"],n,Week);
                            Alert(new JObject { ["kind"]="panic", ["nation"]=n, ["loss_share"]=share });
                        }
                        foreach (var hit in row.Hits)
                        {
                            int m=hit.Nation;
                            Bank("conf")[m]=hit.Confidence;
                            reasons.Add(new JObject { ["week"]=Week, ["kind"]="bank", ["actor"]=new JObject { ["type"]="bank",
                                ["id"]=m }, ["act"]="contagion", ["target"]=new JObject { ["type"]="nation", ["id"]=n },
                                ["amount"]=hit.Hit, ["because"]=new JArray { new JObject { ["factor"]="exposure",
                                ["value"]=hit.Exposure }, new JObject { ["factor"]="capital", ["value"]=Bank("capital")[m] } } });
                        }
                    }
                    if (row.Failure is BankMonth.Resolution failure) Fail(n,failure,banks[n].HolderIds);
                    Bank("conf")[n]=row.Conf;
                    Roll("loansRing",n,13,row.Lend);
                    Roll("confRing",n,4,row.Conf);
                    int phase=row.Phase;
                    if (I(B["phase"],n)!=phase)
                    {
                        Set(B["phase"],n,phase);
                        Reason("bank",n,"phase",phase,("conf",Bank("conf")[n]),("lend_growth",row.Growth),("loss_share",share));
                    }
                    if (row.Timer!=0)
                    {
                        int timer=row.Timer;
                        Set(B["strainUntil"],n,Week+timer);
                        Alert(new JObject { ["kind"]="strain", ["nation"]=n, ["timer"]=timer, ["conf_drop"]=row.Drop,
                            ["defaults"]=Bank("lossRing")[n*12+11] });
                    }
                    Roll("lossRing",n,12,0);
                }
                if (result.Crisis.HasValue)
                {
                    Crisis["count"]=Scalar.Integer(Crisis["count"])+1;
                    Crisis["lastWeek"]=Week;
                    Alert(new JObject { ["kind"]="continent-crisis", ["panic_deposit_share"]=result.Crisis.Value });
                    reasons.Add(new JObject { ["week"]=Week, ["kind"]="bank", ["actor"]=new JObject { ["type"]="continent" },
                        ["act"]="crisis", ["amount"]=Scalar.Integer(Crisis["count"]),
                        ["because"]=new JArray { new JObject { ["factor"]="panic_deposit_share",
                        ["value"]=result.Crisis.Value } } });
                }
            }
            void Fail(int n,BankMonth.Resolution f,(int type,int id)[] holders)
            {
                double capital=Bank("capital")[n],deposits=Bank("deposits")[n];
                double recap=f.Recap,rescued=f.Rescued,share=f.Share;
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
                foreach (var cut in f.Cuts)
                {
                    var (type,id)=holders[cut.Holder];
                    double loss=Post(n,10,type,id,cut.Charge);
                    if (type==4) { treasuryLoss=loss; D(F["treasuryDepositLoss"])[n]+=loss; }
                    else if (type==2)
                    {
                        households+=loss;
                        if (!professions.Contains(id%Professions)) professions.Add(id%Professions);
                    }
                    else businesses+=loss;
                }
                Bank("conf")[n]=f.Conf;
                Array.Clear(Bank("lossRing"),n*12,12);
                Bank("loss12")[n]=0;
                Set(B["panic"],n,0);
                Set(B["freezeUntil"],n,f.Freeze);
                Set(B["noFailUntil"],n,f.Until);
                Set(B["failures"],n,I(B["failures"],n)+1);
                Bank("room")[n]=0;
                Reason("bank",n,"fail",f.Cut,("capital",capital),("deposits",deposits),("cut_share",share),
                    ("treasury_loss",treasuryLoss),("rescue",rescued));
                Reason("bank",n,"recap",recap);
                Alert(new JObject { ["kind"]="bank-failure", ["nation"]=n, ["cut_share"]=share, ["bailout"]=f.Bailout,
                    ["professions"]=new JArray(professions), ["recap"]=recap, ["rescued"]=rescued, ["treasuryLoss"]=treasuryLoss,
                    ["households"]=households, ["businesses"]=businesses, ["shortfall"]=f.Shortfall });
                if (!(S["politics"] is JObject p)) return;
                const string code="bank_failure";
                double value=-Math.Min(3,share/.05);
                if (value<0) for (int group=0;group<8;group++)
                    ((JArray)p["memory"]).Add(new JObject { ["nation"]=n, ["group"]=group, ["value"]=value, ["until"]=Week+260,
                        ["code"]=code });
                for (int s=0;s<Scalar.Integer(S["dims"]["nStates"]);s++)
                    if (I(S["states"]["nation"],s)==n) NativeMovements.AddUnrest(w,s,10);
                void Stance(int group,int step,int weeks)
                {
                    if (step>=0) ((JArray)p["stanceMods"]).Add(new JObject { ["nation"]=n, ["group"]=group, ["step"]=step,
                        ["add"]=1, ["until"]=Week+weeks, ["code"]=code });
                }
                int cb=Scalar.Integer(p["lawRows"]["central"]);
                Stance(0,cb,520); Stance(3,cb,260); Stance(5,cb,260); Stance(4,Scalar.Integer(p["lawRows"]["free"]),260);
                int index=n*21+3;
                Set(p["window"],index,Math.Max(I(p["window"],index),Week+52));
            }
        }
    }
}
