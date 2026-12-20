using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeProfessions
    {
        static double Gentry(string type,bool traditional)
        {
            double scale=traditional ? .5 : 1;
            return type switch {
                "farm"=>1/1.5, "stock"=>1/(1+.5*scale),
                "opiump" or "orchard" or "cottonp" or "sugarp" or "tobaccop" or "teap" or "coffeep" or "silkp" or "vineyard"=>1/(1+.75*scale),
                "rubberp" or "timbercamp"=>.1/(.1+scale), "fishery"=>.25/(.25+scale), _=>0
            };
        }

        static void Owners(NativeWorld w,GameTables t,Professions.Inputs data)
        {
            var nation=Values(w,w.State["states"]["nation"]);
            var econ=Values(w,w.State["nations"]["econ"]);
            foreach (var bd in w.State["buildings"])
            {
                if (Scalar.OptionalFlag(bd["plot"])==true || Scalar.OptionalFlag(bd["closed"])==true || Scalar.OptionalFlag(bd["bankHeld"])==true ||
                    !(Scalar.OptionalReal(bd["levels"])>0) || bd["shares"] is not JArray shares) continue;
                int state=Scalar.Integer(bd["state"]), home=(int)nation[state];
                if(shares.Count==1 && shares[0].Annotation<NativeFirms.SoleOwner>() is NativeFirms.SoleOwner owner)
                {
                    if(owner.Type!=3)continue;
                    int id=owner.Id;
                    int location=home==id?state:t["states"].IndexOf(Scalar.Text(t["nations"][id]["capital"]));
                    if(location<0)continue;
                    double founding=id==home?Math.Min(1,(Scalar.OptionalReal(bd["foundingLevels"])??0)/Scalar.Real(bd["levels"])):0;
                    data.Owner(location,owner.Levels,founding,Gentry(BuildingMetrics.KindOf(bd),econ[id]==0));
                    continue;
                }
                bool Owner(JToken h) => Scalar.Integer(h["type"])==3 && (h["heldBy"]==null || h["heldBy"].Type==JTokenType.Null);
                foreach (var share in shares.Where(Owner))
                {
                    int n=Scalar.Integer(share["id"]);
                    int s=home==n ? state : t["states"].IndexOf(Scalar.Text(t["nations"][n]["capital"]));
                    if (s<0) continue;
                    double levels=shares.Count>1 ? shares.Where(x=>Owner(x) && Scalar.Integer(x["id"])==n).Sum(x=>Scalar.Real(x["lv"])) : Scalar.Real(bd["levels"]);
                    double old=n==home && levels>0 ? Math.Min(1,(Scalar.OptionalReal(bd["foundingLevels"])??0)/levels) : 0;
                    data.Owner(s,Scalar.Real(share["lv"]),old,Gentry(Scalar.Text(bd["type"]),econ[n]==0));
                }
            }
        }

        public static void Run(NativeWorld w,JArray reasons,JObject scratch,JObject inputs,double mf)
        {
            var t=NativeData.Tables(w.Data);
            var meta=w.Data["populationMeta"];
            var ids=meta["ids"];
            var slots=w.Data["popSlots"];
            var pw=meta["pw"].ToObject<double[]>();
            int P=pw.Length;
            var p=w.State["pop"];
            var data=Prepare(w,t,mf);
            data.Slots=slots.Select(r=>new Professions.Slot(r)).ToArray();
            data.Weights=pw;
            data.Cash=Values(w,w.State["households"]["cash"]);
            data.Poor=w.Column<short>(p["poorMonths"]);
            data.Land=w.Column<double>(p["freeLand"]);
            data.Prior=w.Column<double>(p["profNoted"]);
            data.Wage=Values(w,inputs["wage"]);
            data.FarmWage=Values(w,inputs["wfh"]);
            data.Plot=Values(w,inputs["plotIncome"]);
            data.Spend=Values(w,inputs["spendWeek"]);
            data.Jobless=Values(w,inputs["u"]);
            data.Openings=Values(w,inputs["openings"]);
            data.Level=Values(w,inputs["level"]);
            if(Scalar.Integer(meta["pr"])>=0 || Scalar.Integer(meta["ge"])>=0)Owners(w,t,data);
            // All requests must see pre-transfer age and qualification columns.
            var moves=new List<Professions.Transfer>();
            Store(w,Professions.Calculate(data,t,moves.Add));
            var transfers=new NativeMigration.Transfers(w);
            foreach(var move in moves)
            {
                int k=move.Key,s=k/data.Width;
                var slot=slots[k%data.Width];
                int from=Scalar.Integer(slot["from"]), to=Scalar.Integer(slot["to"]);
                if(move.Move)transfers.Move(s*P+from,s*P+to,move.Young,move.Workers,move.Old,Scalar.OptionalFlag(slot["litOne"])==true);
                if(!move.Note)continue;
                double amount=move.Amount,gap=move.Gap,open=move.Open;
                data.Prior[k]=amount>0?amount:0;
                JObject Factor(string key,JToken value) => new JObject { ["factor"]=key, ["value"]=value };
                reasons.Add(new JObject { ["week"]=w.State["week"],["kind"]="profession",
                    ["actor"]=new JObject { ["type"]="state",["id"]=t["states"][s]["id"] },["act"]=slot["act"],
                    ["target"]=new JObject { ["type"]="profession",["id"]=ids[to] },["amount"]=amount,
                    ["because"]=new JArray(Factor("wage_gap",gap),Factor("openings",open),Factor("rule",slot["rule"]),Factor("from",ids[from])) });
            }
            foreach (var job in scratch["lowerJobs"] as JArray ?? new JArray())
            {
                int s=Scalar.Integer(job["s"]), q=Scalar.Integer(job["p"]), g=s*P+q;
                transfers.Family(g,s*P+Scalar.Integer(job["q"]),Scalar.Real(job["workers"])/pw[q]);
            }
        }
    }
}
