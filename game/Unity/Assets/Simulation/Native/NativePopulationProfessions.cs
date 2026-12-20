using System;
using System.IO;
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

        static void Owners(NativeWorld w,GameTables t,JArray owners)
        {
            var nation=Values(w,w.State["states"]["nation"]);
            var econ=Values(w,w.State["nations"]["econ"]);
            foreach (var bd in w.State["buildings"])
            {
                if (Scalar.OptionalFlag(bd["plot"])==true || Scalar.OptionalFlag(bd["closed"])==true || Scalar.OptionalFlag(bd["bankHeld"])==true ||
                    !(Scalar.OptionalReal(bd["levels"])>0) || bd["shares"] is not JArray shares) continue;
                int state=Scalar.Integer(bd["state"]), home=(int)nation[state];
                bool Owner(JToken h) => Scalar.Integer(h["type"])==3 && (h["heldBy"]==null || h["heldBy"].Type==JTokenType.Null);
                foreach (var share in shares.Where(Owner))
                {
                    int n=Scalar.Integer(share["id"]);
                    int s=home==n ? state : t["states"].IndexOf(Scalar.Text(t["nations"][n]["capital"]));
                    if (s<0) continue;
                    double levels=shares.Count>1 ? shares.Where(x=>Owner(x) && Scalar.Integer(x["id"])==n).Sum(x=>Scalar.Real(x["lv"])) : Scalar.Real(bd["levels"]);
                    double old=n==home && levels>0 ? Math.Min(1,(Scalar.OptionalReal(bd["foundingLevels"])??0)/levels) : 0;
                    owners.Add(new JArray(s,share["lv"],old,Gentry(Scalar.Text(bd["type"]),econ[n]==0)));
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
            var packet=Packet(w,t,mf);
            packet["slots"]=slots;
            packet["pw"]=Encode(pw);
            packet["cash"]=Encode(Values(w,w.State["households"]["cash"]));
            packet["poor"]=Encode(w.Column(p["poorMonths"]));
            packet["land"]=Encode(w.Column(p["freeLand"]));
            packet["prior"]=Encode(w.Column(p["profNoted"]));
            foreach (var key in new[]{"wage","wfh","plotIncome","spendWeek","u","openings","level"}) packet[key]=Encode(w.Column(inputs[key]));
            if (Scalar.Integer(meta["pr"])>=0 || Scalar.Integer(meta["ge"])>=0) Owners(w,t,(JArray)packet["owners"]);
            var output=Professions.Run(packet,t);
            void Copy(string key,Array a)
            {
                var bytes=(byte[])output[key];
                Buffer.BlockCopy(bytes,0,a,0,bytes.Length);
            }
            var stock=new double[P*w.Column(p["lit"]).Length];
            Copy("qual",stock);
            Store(w,stock);
            Copy("poor",w.Column(p["poorMonths"]));
            Copy("land",w.Column(p["freeLand"]));
            using var r=new BinaryReader(new MemoryStream((byte[])output["moves"]));
            while (r.BaseStream.Position<r.BaseStream.Length)
            {
                int k=r.ReadInt32(), s=k/64, flags=r.ReadByte();
                var slot=slots[k%64];
                int from=Scalar.Integer(slot["from"]), to=Scalar.Integer(slot["to"]);
                if ((flags&1)!=0) NativeMigration.MoveGroup(w,s*P+from,s*P+to,new[]{r.ReadDouble(),r.ReadDouble(),r.ReadDouble()},Scalar.OptionalFlag(slot["litOne"])==true);
                if ((flags&2)==0) continue;
                double amount=r.ReadDouble(),gap=r.ReadDouble(),open=r.ReadDouble();
                w.Column<double>(p["profNoted"])[k]=amount>0?amount:0;
                JObject Factor(string key,JToken value) => new JObject { ["factor"]=key, ["value"]=value };
                reasons.Add(new JObject { ["week"]=w.State["week"],["kind"]="profession",
                    ["actor"]=new JObject { ["type"]="state",["id"]=t["states"][s]["id"] },["act"]=slot["act"],
                    ["target"]=new JObject { ["type"]="profession",["id"]=ids[to] },["amount"]=amount,
                    ["because"]=new JArray(Factor("wage_gap",gap),Factor("openings",open),Factor("rule",slot["rule"]),Factor("from",ids[from])) });
            }
            foreach (var job in scratch["lowerJobs"] as JArray ?? new JArray())
            {
                int s=Scalar.Integer(job["s"]), q=Scalar.Integer(job["p"]), g=s*P+q;
                NativeMigration.MoveGroup(w,g,s*P+Scalar.Integer(job["q"]),NativeMigration.FamilyTake(w,g,Scalar.Real(job["workers"])/pw[q]));
            }
        }
    }
}
