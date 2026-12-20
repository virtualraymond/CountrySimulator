using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static void Groups(NativeWorld w,JArray reasons,JObject scratch) =>
            new GroupContext(w).Approve(reasons,scratch);

        sealed partial class GroupContext
        {
            JArray ShiftRows() => new JArray(c["LEADER_SHIFT"].Select(group=>new JArray(group.Select(list=>
                new JArray(list.Select(pair=>Row(Scalar.Integer(pair[0]),Scalar.Integer(pair[1]))))))));
            JObject ApprovalPacket(JObject pin,JObject scratch)
            {
                var law=new JArray(Enumerable.Range(0,N*21).Select(i=>Row(i%21,(int)Get("law",i))));
                var opposition=new JArray(Enumerable.Range(0,N).Select(n=>{
                    double value=Get("legitimacy",n);return value>=75?0:value>=50?-1:value>=25?-2:-3;
                }));
                var calc=world.Column(p["calc"]);
                var bytes=new byte[calc.Length];Buffer.BlockCopy(calc,0,bytes,0,bytes.Length);
                var q=new JObject{["N"]=N,["S"]=S,["P"]=P,["week"]=week,["months"]=p["months"],["grainPos"]=p["grainPos"],
                    ["law"]=Pack(law),["nL"]=info["nL"],["stance"]=info["stance"],["calc"]=bytes,
                    ["shifts"]=ShiftRows(),["tariff"]=Row(Law("TARIFF"),2),["spending"]=Row(Law("PUBLIC_SPENDING"),0),
                    ["stanceMods"]=p["stanceMods"],["memory"]=p["memory"],["opposition"]=Pack(opposition),
                    ["tax"]=c["TAX_STANCE"],["budget"]=c["BUDGET_STANCE"],["phases"]=c["PHASE_APPROVAL"]};
                void Add(string key,JToken t){if(Exists(t))q[key]=Pack(t);}
                foreach(string key in "leader cabinet rank mood clout phaseEnd".Split(' '))Add(key,p[key]);
                Add("fix",(p["fix"] as JObject)?["approval"]);Add("ended",p["endedPhase"]);
                Add("grain",p["grainRing"]);Add("profit",p["profRing"]);Add("phase",state["banks"]?["phase"]);
                Add("lent",state["central"]?["lent"]);Add("debt",state["nations"]["debt"]);Add("output",state["nations"]["outputYear"]);
                Add("union",state["diplo"]["union"]);Add("owner",owner);
                foreach(string key in "heads lsr jobless".Split(' '))Add(key,pin[key]);
                Add("rate",pin["taxRate"]);Add("spend",pin["spendRatio"]);Add("works",pin["worksOn"]);
                Add("bread",scratch["politicsBread"]);Add("weight",scratch["politicsWPG"]);
                if(Exists(p["rad"])&&world.Column(p["rad"]).Length==S*P&&Exists(scratch["politicsWSPG"]))
                {
                    Add("local",scratch["politicsWSPG"]);Add("rad",p["rad"]);Add("loy",p["loy"]);
                }
                return q;
            }
            void DemandsFor(JObject pin,int n)
            {
                double jobs=Jobless(pin,n);int relief=Law("POOR_RELIEF"),next=LawAt(n,"POOR_RELIEF")+1;
                // Eligibility does not depend on the interest group. Preserve
                // law and step order so equal gains still choose the first row.
                int hours=Law("WORKING_HOURS");
                var choices=new System.Collections.Generic.List<(int Group,int Step,int Row,int Current)>();
                for (int lg=0;lg<21;lg++)
                {
                    int cur=(int)Get("law",n*21+lg),current=Row(lg,cur);
                    int steps=Scalar.Integer(info["nSteps"][lg]);
                    for (int j=0;j<steps;j++)
                    {
                        if (cur==j) continue;
                        int row=Row(lg,j);
                        if (row>=0 && LawOpen(world,n,lg,j)) choices.Add((lg,j,row,current));
                    }
                }
                for(int g=0;g<8;g++)
                {
                    int best=-1,gain=0;
                    if(g==3&&jobs>=.08&&next<Scalar.Integer(info["nSteps"][relief])&&LawOpen(world,n,relief,next))best=Row(relief,next);
                    else
                    {
                        int previous=-1,basis=0;
                        foreach (var option in choices)
                        {
                            if (g==3 && option.Group==hours && option.Step==2 && jobs>=.08) continue;
                            if (previous!=option.Group)
                            {
                                previous=option.Group;
                                basis=Stance(world,n,g,option.Current);
                            }
                            int delta=Stance(world,n,g,option.Row)-basis;
                            if(delta>gain){gain=delta;best=option.Row;}
                        }
                    }
                    int k=n*8+g;
                    if(Get("demand",k)!=best){Put("demand",k,best);Put("demandSince",k,week);}
                }
            }
            public void Approve(JArray reasons,JObject scratch)
            {
                var pin=(JObject)scratch["politicsPin"];
                var result=Approval.Run(ApprovalPacket(pin,scratch));
                var changes=(byte[])result["changes"];
                if(world.Column(p["parts"]).Length!=N*80)p["parts"]=world.AddColumn(new double[N*80]);
                using var reader=ReadPacket(result);
                for(int n=0;n<N;n++)
                {
                    for(int k=n*8;k<n*8+8;k++)
                    {
                        for(int j=0;j<10;j++)Put("parts",k*10+j,reader.ReadDouble());
                        Put("approval",k,reader.ReadDouble());
                    }
                    var entering=new List<int>();
                    for(int g=0;g<8;g++)
                    {
                        int k=n*8+g,offset=k*5,m=unchecked((sbyte)changes[offset]);
                        if(Get("mood",k)==m)continue;
                        if(changes[offset+1]!=0)entering.Add(g);
                        Put("mood",k,m);
                        var because=new JArray();
                        for(int j=2;j<5;j++)
                        {
                            int i=changes[offset+j];because.Add(new JObject{["factor"]=c["PARTS"][i],["value"]=Get("parts",k*10+i)});
                        }
                        reasons.Add(new JObject{["week"]=week,["kind"]="politics",["actor"]=Actor(n,g),
                            ["act"]=new[]{"defiant","angry","content","pleased"}[m+2],["amount"]=Get("approval",k),["because"]=because});
                        if(m<0)((JArray)state["alerts"]).Add(new JObject{["week"]=week,["kind"]=m==-2?"defiant":"group-angry",
                            ["nation"]=Nation(n),["group"]=c["G"][g]});
                    }
                    if((Scalar.OptionalInteger(p["eventsOff"])??1)!=1)foreach(int g in entering)Defiant(world,reasons,scratch,n,g);
                    DemandsFor(pin,n);
                }
                Effects(pin,reasons);
            }
            void Effects(JObject pin,JArray reasons)
            {
                JArray Values(string key)=>new JArray(world.Column(p[key]).Cast<object>());
                var rows=PoliticalEffects.Run(new JObject{["week"]=week,["ruling"]=Values("ruling"),["clout"]=Values("clout"),
                    ["leaders"]=Values("leader"),["moods"]=Values("mood"),["ranks"]=Values("rank"),
                    ["nation"]=new JArray(world.Column(owner).Cast<object>()),["heads"]=new JArray(Enumerable.Range(0,S).Select(s=>Heads(pin,s))),
                    ["unrest"]=Values("unrest"),["mods"]=p["mods"],["boycott"]=Values("boycott")})["rows"];
                string[] keys={"investMult","confAdd","premiumAdd","farmTaxMult","researchMult","campaignCostMult"};
                for(int n=0;n<N;n++)
                {
                    var row=rows[n];
                    for(int j=0;j<keys.Length;j++)Put(keys[j],n,Scalar.Real(row[j]));
                    for(int j=0;j<4;j++)
                    {
                        Put("moodOut",4*n+j,j==3?1:Scalar.Real(row[j==0?6:7]));
                        Put("moodOffer",4*n+j,j==0?Scalar.Real(row[8]):1);
                    }
                    int lead=Scalar.Integer(row[9]),ruling=Scalar.Integer(row[10]),temper=Scalar.Integer(row[11]);
                    double amount=Get("clout",n*8+lead);
                    void Reason(string act,int g,double value)=>reasons.Add(new JObject{["week"]=week,["kind"]="politics",
                        ["actor"]=new JObject{["type"]="nation",["id"]=Nation(n)},["act"]=act,["target"]=new JObject{["type"]="group",["id"]=c["G"][g]},
                        ["amount"]=value,["because"]=new JArray(new JObject{["factor"]="clout",["value"]=amount})});
                    if(Get("lead",n)!=lead){Put("lead",n,lead);Put("leadSince",n,week);Reason("lead",lead,amount);}
                    if(Get("ruling",n)<0){Put("ruling",n,ruling);Put("rulingSince",n,0);}
                    double was=Get("temper",n);
                    if(was==temper)continue;
                    Put("temper",n,temper);
                    if(was>=0)
                    {
                        ((JArray)state["alerts"]).Add(new JObject{["week"]=week,["kind"]="temperament",["nation"]=Nation(n),
                            ["group"]=c["G"][ruling],["leader"]=c["LEADER_NAMES"][ruling][temper%2]});
                        Reason("temperament",ruling,temper);
                    }
                }
            }
        }
    }
}
