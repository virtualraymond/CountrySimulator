using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeDiplomacy
    {
        public static void Run(NativeWorld w,JArray reasons,JObject scratch,int weeks)
            => new NativeDiplomacy(w,reasons,scratch).Month(weeks);

        static byte[] Pack(Array values)
        {
            var bytes=new byte[Buffer.ByteLength(values)];
            Buffer.BlockCopy(values,0,bytes,0,bytes.Length);
            return bytes;
        }
        byte[] Enc(string key) => d[key] is JObject m?Pack(w.Column(m)):null;
        JArray Values(JToken marker) => marker is JObject ? NativeWorld.NumericRows(w.Column(marker)) :
            marker as JArray ?? new JArray();
        public static byte[] Borders(NativeWorld w)
        {
            var t=Tables(w);
            int n=t["nations"].Count;
            var borders=new byte[n*n];
            var owner=w.Column(w.State["states"]["nation"]);
            foreach(var leg in t.Rows("legs"))
            {
                if(!(leg["modes"] is JArray modes) || !modes.Any(v=>Scalar.Text(v)=="road" || Scalar.Text(v)=="rail")) continue;
                int s=t["states"].IndexOf(Scalar.Text(leg["from"])),u=t["states"].IndexOf(Scalar.Text(leg["to"]));
                if(s<0 || u<0) continue;
                int a=NativeWorld.IntegerAt(owner, s),b=NativeWorld.IntegerAt(owner, u);
                if(a>=0 && b>=0 && a!=b) borders[a*n+b]=borders[b*n+a]=1;
            }
            return borders;
        }
        int Capital(int n)
        {
            string id=Scalar.Text(tables["nations"][n]["capital"]);
            int cap=id==null?-1:tables["states"].IndexOf(id);
            if(cap>=0) return cap;
            for(int s=0;s<Scalar.Integer(state["dims"]["nStates"]);s++) if(Read(state["states"]["nation"],s)==n) return s;
            return -1;
        }
        void Missions(int weeks)
        {
            if(!(d["embassy"] is JObject)) return;
            var senders=new JArray(); var missions=new JArray();
            var h=state["households"];
            int np=w.Column(h["cash"]).Length/Scalar.Integer(state["dims"]["nStates"]);
            int prof=Array.IndexOf(state["labour"]?["profIds"]?.Values<string>().ToArray() ?? Array.Empty<string>(),"professionals");
            for(int a=0;a<N;a++)
            {
                bool sent=false;
                for(int b=0;b<N;b++)
                {
                    int i=a*N+b;
                    if(D("embassy",i)==0) continue;
                    if(!sent)
                    {
                        int cap=Capital(a);
                        var sender=new JObject{["a"]=a,["cap"]=cap,["cash"]=Read(nations["treasury"],a),
                            ["output"]=Read(politics["weekOutput"],a)};
                        if(cap>=0 && (prof<0 || prof>=np))
                            sender["heads"]=new JArray(Enumerable.Range(0,np).Select(p=>Read(h["heads"],cap*np+p)));
                        senders.Add(sender); sent=true;
                    }
                    missions.Add(new JObject{["a"]=a,["b"]=b,["from"]=D("embassyFrom",i),["rel"]=D("rel",i),
                        ["stall"]=D("embassyStall",i),["earned"]=D("goodwill",i),["reverse"]=D("goodwill",b*N+a),
                        ["embargo"]=Embargo(a,b)});
                }
            }
            var packet=new JObject{["weeks"]=weeks,["week"]=week,["senders"]=senders,["missions"]=missions,
                ["wars"]=new JArray(d["wars"].Select(x=>new JArray(x["a"],x["b"])))};
            foreach(var order in Embassies.Run(packet,tables)["orders"])
            {
                int a=Scalar.Integer(order["a"]),b=Scalar.Integer(order["b"]),cap=Scalar.Integer(order["cap"]),i=a*N+b;
                double cost=Scalar.Real(order["cost"]);
                for(int k=0;k<Scalar.Integer(order["payments"]) && cost>0;k++)
                {
                    var weights=new double[np];
                    if(prof>=0 && prof<np) weights[prof]=1;
                    else for(int p=0;p<np;p++) weights[p]=Math.Max(0,Read(h["heads"],cap*np+p));
                    double sum=weights.Sum();
                    if(sum<=0) weights[0]=sum=1;
                    for(int p=0;p<np;p++) if(weights[p]>0)
                    {
                        int j=cap*np+p;
                        double amt=cost*(weights[p]/sum);
                        w.Column<double>(nations["treasury"])[a]-=amt;
                        w.Column<double>(h["cash"])[j]+=amt;
                        w.Column<double>(h["incomeAcc"])[j]+=amt;
                        if(state["flows"]?["treasuryOut"] is JObject outgoing) w.Column<double>(outgoing)[a]+=amt;
                    }
                    if(state["fiscal"] is JObject f)
                    {
                        w.Column<double>(state["flows"]["spendWeek"])[a*18+17]+=cost;
                        w.Column<double>(f["spendTotal"])[a*18+17]+=cost;
                        w.Column<double>(f["spendMonth"])[a]+=cost;
                    }
                }
                Set("goodwill",i,Scalar.Real(order["earned"]));
                if(order["rel"]!=null){Set("rel",i,Scalar.Real(order["rel"]));Set("rel",b*N+a,Scalar.Real(order["rel"]));}
                Set("embassyStall",i,Scalar.Integer(order["stall"]));
                if(Scalar.Flag(order["notify"])) Reason(a,"embassy_stall",b,cost);
                if(!string.IsNullOrEmpty(Scalar.Text(order["why"]))){Set("embassyStall",i,0);EndEmbassy(a,b,Scalar.Text(order["why"]));}
            }
        }
        void Month(int weeks)
        {
            var first=DiplomaticMonth.Run(new JObject{["stage"]="hegemon",["output"]=Values(nations["outputYear"]),
                ["par"]=Values(nations["par"])},tables);
            d["hegemon"]=first["hegemon"];
            Missions(weeks);
            var embargoes=new JArray();
            foreach(var o in state["trade"]?["overrides"] as JArray ?? new JArray())
                if(Scalar.Text(o["kind"])=="embargo" && Scalar.Integer(o["until"])>week)
                {
                    int a=tables["nations"].IndexOf(Scalar.Text(o["nation"])),b=tables["nations"].IndexOf(Scalar.Text(o["target"]));
                    if(a>=0 && b>=0) embargoes.Add(new JArray(a,b));
                }
            var credit=state["credit"];
            var defaults=credit?["defaults"] as JArray ?? new JArray();
            var pending=new JArray(defaults.Skip(Scalar.Integer(d["defaultsSeen"])).Select(x=>x["nation"]));
            var bonds=new JArray(); var loans=new JArray();
            foreach(var b in credit?["bonds"] as JArray ?? new JArray())
                if(Scalar.Text(b["holderType"])=="bank" && Scalar.Integer(b["holder"])!=Scalar.Integer(b["issuer"]))
                    bonds.Add(new JArray(b["holder"],b["issuer"],Scalar.Real(b["face"])>0));
            if(pending.Count>0) foreach(var l in credit["loans"] as JArray ?? new JArray())
                if(Scalar.Integer(l["bType"])==4 && Scalar.Integer(l["bank"])!=Scalar.Integer(l["bId"])) loans.Add(new JArray(l["bank"],l["bId"]));
            var input=new JObject{["stage"]="relations",["weeks"]=weeks,["week"]=week,["player"]=player,
                ["hegemon"]=d["hegemon"],["ally"]=Enc("ally"),
                ["agree"]=Enc("agree"),["strained"]=Enc("strained"),["border"]=Pack(Borders(w)),["goodwill"]=Enc("goodwill"),
                ["controls"]=Values(state["banks"]?["controls"]),["bonds"]=bonds,["loans"]=loans,["pending"]=pending,
                ["embargoes"]=embargoes,["memory"]=d["memory"],["commissions"]=d["commissions"],["wars"]=d["wars"],
                ["hits"]=new JArray(d["warPts"].Select(x=>new JArray(x["importer"],x["exporter"]))),
                ["tariff"]=Values(nations["tariffLevel"]),
                ["levels"]=nations["tariffImp"] is JObject imp?Pack(w.Column(imp)):null,
                ["prevTariff"]=Values(d["prevTariff"]),["prevProtect"]=d["prevProtect"]};
            var relations=w.Column<double>(d["rel"]);
            var targets=w.Column<double>(d["relTarget"]);
            // Never expose intermediate writes to claims, loans or command readers.
            var pool=System.Buffers.ArrayPool<double>.Shared;
            var nextRelations=pool.Rent(relations.Length);
            var nextTargets=pool.Rent(targets.Length);
            JObject r;
            try
            {
                relations.CopyTo(nextRelations,0);
                targets.CopyTo(nextTargets,0);
                r=DiplomaticMonth.Calculate(input,tables,year,nextRelations,nextTargets);
                Array.Copy(nextRelations,relations,relations.Length);
                Array.Copy(nextTargets,targets,targets.Length);
            }
            finally
            {
                pool.Return(nextRelations);
                pool.Return(nextTargets);
            }
            foreach(var x in r["lapses"])
            {
                int a=Scalar.Integer(x[0]),b=Scalar.Integer(x[1]); string kind=Scalar.Text(x[2]),act=Scalar.Text(x[3]);
                if(act=="lapse") Agreement(a,b,kind,act);
                else
                {
                    if(act=="alert") Alert(new JObject{["kind"]="agreement-strained",["nation"]=Id(a),["with"]=Id(b),["agreement"]=kind});
                    Set("strained",a*N+b,act=="clear"?0:1);
                }
            }
            foreach(var p in r["policy"])
            {
                int a=Scalar.Integer(p["a"]);
                Set("prevTariff",a,Scalar.Integer(p["level"])); d["prevProtect"][a]=p["protect"];
                foreach(var x in p["starts"])
                {
                    int b=Scalar.Integer(x[0]);
                    ((JArray)d["wars"]).Add(new JObject{["a"]=a,["b"]=b,["good"]=x[1],["since"]=week,
                        ["rounds"]=0,["lastMove"]=week,["lastA"]=-999,["lastB"]=-999});
                    foreach(int n in new[]{a,b}) Alert(new JObject{["kind"]="tariff-war",["nation"]=Id(n),["with"]=Id(n==a?b:a)});
                    Reason(a,"war_start",b,Scalar.Real(x[2]),Factor("trade_share",x[2]));
                    if(player==b && (politics==null || Scalar.OptionalInteger(politics["eventsOff"])==0))
                        Card("T03",b,new JObject{["with"]=a},"situation");
                }
            }
            foreach(var x in r["moves"]) Retaliate(Scalar.Integer(x[0]),Scalar.Integer(x[1]),Scalar.Integer(x[2]));
            foreach(var x in r["defaults"])
            {
                Memory(Scalar.Integer(x[0]),Scalar.Integer(x[1]),-30,520,"default");
                Card("P5_DEFAULT",Scalar.Integer(x[0]),new JObject{["debtor"]=x[1]});
            }
            if(credit?["defaults"]!=null) d["defaultsSeen"]=defaults.Count;
            Claims();
            var close=DiplomaticMonth.Closing(new JObject{["stage"]="close",["week"]=week,
                ["prev"]=Enc("lendPrev"),["embargoes"]=embargoes,
                ["memory"]=new JArray(d["memory"].Select(m=>new JArray(m["start"],m["fade"]))),
                ["commissions"]=new JArray(d["commissions"].Select(c=>c["until"]))},tables,w.Column<double>(d["rel"]));
            foreach(string key in new[]{"commissions","memory"}) d[key]=new JArray(close[key].Values<int>().Select(i=>d[key][i]));
            foreach(var x in close["flips"])
            {
                int a=Scalar.Integer(x[0]),b=Scalar.Integer(x[1]),open=Scalar.Integer(x[2]),i=a*N+b;
                Set("lendPrev",i,open);
                Reason(a,open!=0?"lend_open":"lend_closed",b,D("rel",i),Factor("relations",D("rel",i)));
            }
            Array.Clear(w.Column(d["tariffMonth"]),0,N);
        }
    }
}
