using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One monthly pass. Pause for a draw only when an old movement with low
    // support can disband. Earlier disbands can change later trigger checks.
    public sealed class PoliticalMovements
    {
        sealed class Movement
        {
            public int Id, Type, Born, Since;
            public string Key, Action;
            public double Support, Activism, Target;
            public Dictionary<int,double> Shares = new Dictionary<int,double>();
            public JObject Update, Detail;
            public double[] Weights;
            public double Share(int g) => Shares.TryGetValue(g, out var x) ? x : 0;
        }

        // Gameplay passes columns directly. The packet adapter remains for
        // standalone inputs and recorded comparisons.
        internal sealed class LiveInputs
        {
            internal double[][] Columns;
            internal readonly Dictionary<int,NativeWorld.TradeColumn> Prior=new Dictionary<int,NativeWorld.TradeColumn>();
            internal readonly Dictionary<int,Dictionary<int,double>> Updated=new Dictionary<int,Dictionary<int,double>>();
        }
        internal LiveInputs Live;
        int week, months, weeks, next, np, ng, n, group;
        JToken nation, types, laws, professions, security;
        int[] law, groups;
        double[] heads, rad, loy, lit, expected, city, jobless, sol, weights, acc, strength;
        double peasant, press;
        List<Movement> own;
        JArray recent, failed;
        HashSet<string> current;
        IEnumerator<JObject> run;
        double? roll;

        static double[] Decode(JToken data)
        {
            if (!Present(data)) return null;
            var b = (byte[])data;
            var a = new double[b.Length/8];
            Buffer.BlockCopy(b,0,a,0,b.Length);
            return a;
        }
        static byte[] Encode(double[] a)
        {
            if (a == null) return null;
            var b = new byte[a.Length*8];
            Buffer.BlockCopy(a,0,b,0,b.Length);
            return b;
        }
        static bool Present(JToken t) => t != null && t.Type != JTokenType.Null;
        static double Clip(double v, double min=0, double max=1) => v < min ? min : v > max ? max : v;
        static bool Has(JToken array,string value) => Present(array) && array.Any(t => (string)t == value);
        static JObject Line(string key, double value) => new JObject { ["factor"]=key, ["value"]=value };
        int Stance(int t,int lg,int step) => (int?)types[t]["stances"][lg].ElementAtOrDefault(step) ?? 0;
        double Term(int t,int lg,int from,int to) =>
            (Stance(t,lg,to)-Stance(t,lg,from)) * -.25 * ((double?)types[t]["enactMult"] ?? 1);

        // Match the script's order of predicates and its strict inequalities.
        bool Test(JToken c)
        {
            if (!Present(c)) return true;
            if (c["all"] != null) return c["all"].All(Test);
            if (c["any"] != null) return c["any"].Any(Test);
            if (c["not"] != null) return !Test(c["not"]);
            if (c["never"]?.Type == JTokenType.String ? !string.IsNullOrEmpty((string)c["never"]) : (bool?)c["never"] == true) return false;
            if (Present(c["tech"])) return Has(nation["known"],(string)c["tech"]);
            if (c["governance"] != null) return Has(c["governance"],(string)nation["governance"]);
            if (c["law"] != null) return c["law"].Any(id=>current.Contains((string)id));
            if (c["igNotMarginal"] != null) return Has(nation["relevant"],(string)c["igNotMarginal"]);
            if (c["modernization"] != null)
            {
                var kind = (string)c["modernization"];
                return current.Contains("economic_system.traditional_order") || current.Contains("land_reform.serfdom")
                    || (kind!="critical" && kind!="focus" && current.Contains("education.no_public_schools"));
            }
            if (c["movementExists"] != null) return own.Any(m=>m.Key==(string)c["movementExists"]);
            var req = c["movement"];
            if (req != null) return own.Any(m=>Has(req["types"],m.Key) && m.Support >= (double)req["minSupport"]);
            if (c["peasantShare"] != null) return peasant > (double)c["peasantShare"];
            if (group < 0) return false;
            var prof = professions[group%np];
            if (c["strata"] != null) return (string)c["strata"]==(string)prof["stratum"];
            if (c["prof"] != null) return Has(c["prof"],(string)prof["type"]);
            if (c["sol"] != null) return (string)c["sol"]=="below" ? sol[group]<expected[group] : sol[group]>expected[group];
            if (c["rural"] != null) return (bool)prof["rural"];
            throw new InvalidOperationException("Unknown movement condition "+c);
        }

        double Weight(JToken ops, string type, double v)
        {
            int g=group, s=g/np;
            foreach (var op in ops)
            {
                if (op["add"] != null) v+=(double)op["add"];
                else if (op["addUrban"] != null) v+=(double)op["addUrban"]*city[s];
                else if (op["addLin"] != null) v+=(double)op["addLin"][0]+(double)op["addLin"][1]*city[s];
                else if (op["pop"] != null) v+=(double?)op["pop"][type]??(double?)op["def"]??0;
                else if (op["mul"] != null) v*=(double)op["mul"];
                else if (op["mulLit"] is JObject l) v*=Math.Min(lit[g]+(double)l["add"],(double?)l["max"]??double.PositiveInfinity);
                else if (op["mulRad"] is JObject r) v*=(double)r["add"]+(double)r["k"]*rad[g];
                else if (op["mulLoy"] is JObject a) v*=(double)a["add"]+(double)a["k"]*loy[g];
                else if (op["solGap"] is JObject gap) v+=Math.Min((double?)gap["max"]??double.PositiveInfinity,expected[g]-sol[g]);
                else if (op["solGapAbove"] is JObject surplus) v+=Math.Max((double?)surplus["min"]??double.NegativeInfinity,expected[g]-sol[g]);
                else if (op["mulUnemployed"] != null) v*=1+((double)op["mulUnemployed"]-1)*jobless[s];
                else if (op["mulYears"] != null) v*=1+(double)op["mulYears"]*(week/52.0);
                else if (op["mulMovRad"] is JObject mr)
                {
                    double sum=0;
                    bool apply=false;
                    foreach (var m in own) if (Has(mr["types"],m.Key))
                    {
                        if (m.Support>=(double)mr["minSupport"]) apply=true;
                        sum+=m.Activism;
                    }
                    if (apply) v*=(double)mr["base"]+sum;
                }
                else if (op["if"] != null)
                {
                    var branch=op[Test(op["if"])?"then":"else"];
                    if (Present(branch)) v=Weight(branch,type,v);
                }
                else throw new InvalidOperationException("Unknown movement operation "+op);
            }
            return v;
        }

        void Change(Movement m,double fraction,bool loyal)
        {
            acc ??= new double[city.Length*4];
            var opposite=loyal?rad:loy;
            var target=loyal?loy:rad;
            double factor=(double)nation[loyal?"loyal":"radical"];
            foreach (int g in groups)
            {
                double x=fraction*m.Share(g)*factor;
                if (!(x>0)) continue;
                double lost=Math.Min(opposite[g],x);
                opposite[g]-=lost;
                double gain=Math.Min(x-lost,Math.Max(0,1-rad[g]-loy[g]));
                target[g]+=gain;
                acc[g/np*4+(loyal?2:0)]+=gain*heads[g];
                acc[g/np*4+(loyal?1:3)]+=lost*heads[g];
            }
        }

        void Policy(JObject output,int cost)
        {
            var seen=nation["seen"];
            for (int lg=0;lg<law.Length;lg++)
            {
                int old=(int)seen[lg],now=law[lg];
                if (old<0 || old==now) continue;
                recent.Add(JObject.FromObject(new { nation=n,lg,from=old,to=now,week }));
                foreach (var m in own) if (Stance(m.Type,lg,now)>Stance(m.Type,lg,old))
                    Change(m,.25*(1+(double)security["loyalists"]),true);
            }
            var camp=nation["campaign"];
            string key=Present(camp)?(string)camp[2]:null, prev=(string)nation["previous"];
            if (key!=prev)
            {
                void Shift(int lg,int target,double k)
                {
                    foreach (var m in own) m.Activism=Clip(m.Activism+k*Term(m.Type,lg,law[lg],target));
                }
                if (key!=null && (int)seen[0]!=-1) Shift((int)camp[0],(int)camp[1],.5);
                else if (prev!=null && key==null)
                {
                    var parts=prev.Split(':');
                    int lg=int.Parse(parts[0]),to=int.Parse(parts[1]);
                    if (law[lg]!=to) Shift(lg,to,-.5);
                }
            }
            output["campaign"]=key;
            output["changes"]=new JArray(own.Select(m=>new JArray(m.Id,m.Activism)));
            var cuts=new JArray();
            var actions=own.Where(m=>m.Action!=null).ToList();
            if (press==0)
            {
                foreach (var m in actions)
                {
                    cuts.Add(new JArray(m.Id,new JArray(Line("protected_speech",1))));
                    m.Action=null;
                }
            }
            else
            {
                double capacity=(double)nation["capacity"];
                int usage=cost*actions.Count;
                foreach (var m in actions.OrderByDescending(m=>m.Since).ThenByDescending(m=>m.Id))
                {
                    if (usage<=capacity+1e-9) break;
                    cuts.Add(new JArray(m.Id,new JArray(Line("authority_short",capacity),Line("usage",usage))));
                    m.Action=null;
                    usage-=cost;
                }
            }
            output["cuts"]=cuts;
        }

        double Support(double[] target,Movement m,out double popular,out double power)
        {
            double pop=0,pt=0,st=0,sw=0;
            for (int i=0;i<groups.Length;i++)
            {
                int g=groups[i];
                double share=target!=null?target[i]:m.Share(g);
                pt+=heads[g]; pop+=share*heads[g];
                sw+=strength[g]; st+=share*strength[g];
            }
            popular=pt>0?pop/pt:0;
            power=sw>0?st/sw:0;
            return .5*popular+.5*power;
        }

        Dictionary<int,double[]> Form(JObject batch)
        {
            var active=new Dictionary<int,Movement>();
            var order=new List<int>();
            var candidates=new List<int>();
            foreach (var m in own)
                if (!active.ContainsKey(m.Type)) { active.Add(m.Type,m); order.Add(m.Type); }
            var blocked=new HashSet<int>(failed.Where(f=>(int)f["nation"]==n).Select(f=>(int)f["type"]));
            group=-1;
            for (int t=0;t<types.Count();t++)
                if (!active.ContainsKey(t) && !blocked.Contains(t) && Test(types[t]["create"]))
                { candidates.Add(t); order.Add(t); }
            var targets=order.ToDictionary(t=>t,t=>new double[groups.Length]);
            for (int i=0;i<groups.Length;i++)
            {
                group=groups[i];
                if (!(heads[group]>0)) continue;
                string prof=(string)professions[group%np]["type"];
                double total=0;
                foreach (int t in order)
                {
                    var row=types[t];
                    if (Has(row["exclude"],prof)) continue;
                    active.TryGetValue(t,out var m);
                    double bonus=m?.Action=="suppress"?5*(-.5-press):m?.Action=="bolster"?10*(.5+press):0;
                    double v=Math.Max(0,Weight(row["weight"],prof,bonus))*.01;
                    targets[t][i]=v;
                    total+=v;
                }
                if (total>1) foreach (int t in order) targets[t][i]/=total;
            }
            group=-1;
            var created=new JArray();
            foreach (int t in candidates)
            {
                double score=Support(targets[t],null,out double pop,out double power);
                if (score>=.025)
                {
                    var m=new Movement { Id=next++, Type=t, Key=(string)types[t]["id"], Born=months };
                    own.Add(m);
                    created.Add(new JArray(m.Id,t,score,.5*pop,.5*power));
                }
                else failed.Add(JObject.FromObject(new { nation=n,type=t,until=week+52 }));
            }
            batch["created"]=created;
            return targets;
        }

        void Update(Movement m,double[] targets)
        {
            // Nonlocal shares (border changes) decay too, except in empty groups.
            var local=new HashSet<int>(groups);
            void Move(int g,double target)
            {
                if (!(heads[g]>0)) return;
                double value=m.Share(g);
                value=Clip(value+Clip(target-value,-.1,.1));
                if (value==0) m.Shares.Remove(g); else m.Shares[g]=value;
            }
            foreach (int g in m.Shares.Keys.ToArray()) if (!local.Contains(g)) Move(g,0);
            for (int i=0;i<groups.Length;i++) Move(groups[i],targets[i]);
            m.Support=Support(null,m,out double pop,out double power);
            m.Update=new JObject { ["id"]=m.Id };
            if(Live!=null)Live.Updated[m.Id]=m.Shares;
            else
            {
                var pairs=new double[m.Shares.Count*2];
                int pos=0;
                foreach(var x in m.Shares){pairs[pos++]=x.Key;pairs[pos++]=x.Value;}
                m.Update["share"]=Encode(pairs);
            }
            m.Update["support"]=m.Support;
            m.Update["popular"]=pop;
            m.Update["strength"]=power;
        }

        void Activism(Movement m)
        {
            int t=m.Type;
            var row=types[t];
            var lines=new JArray();
            double total=0;
            void Add(string key,double value) { lines.Add(Line(key,value)); total+=value; }
            for (int lg=0;lg<law.Length;lg++)
            {
                int stance=Stance(t,lg,law[lg]);
                if (stance!=0) Add("law:"+(string)laws[lg][law[lg]],stance*-.05*((double?)row["activeLawMult"]??1));
            }
            bool floor=false;
            var camp=nation["campaign"];
            if (Present(camp))
            {
                int lg=(int)camp[0],to=(int)camp[1];
                double v=Term(t,lg,law[lg],to);
                if (v!=0) Add("enacting:"+(string)laws[lg][to],v);
                floor=Stance(t,lg,to)!=0 || Stance(t,lg,law[lg])!=0;
            }
            foreach (var r in recent)
            {
                if ((int)r["nation"]!=n) continue;
                int lg=(int)r["lg"],to=(int)r["to"];
                double v=Term(t,lg,(int)r["from"],to);
                if (v!=0) Add("enacted:"+(string)laws[lg][to],v);
            }
            double sup=0,rads=0,loys=0;
            foreach (int g in groups)
            {
                double x=m.Share(g)*heads[g];
                sup+=x; rads+=x*rad[g]; loys+=x*loy[g];
            }
            if (sup>0)
            {
                Add("radical_supporters",rads/sup);
                Add("loyalist_supporters",-.75*loys/sup);
            }
            if (row["extras"] is JArray extras) foreach (var extra in extras)
            {
                string kind=(string)extra["kind"];
                double value=kind switch
                {
                    "self_support"=>Math.Min((double)extra["max"],m.Support),
                    "no_universal_suffrage"=>(int)nation["franchise"]<2?(double)extra["value"]:0,
                    "turmoil"=>(double)extra["k"]*(double)nation["unrest"]/100,
                    _=>0
                };
                if (value!=0) Add(kind=="turmoil"?kind:(string)extra["label"]??kind,value);
            }
            double relief=(double)security["activism"];
            if (relief!=0) Add("home_affairs",-relief);
            double target=Clip(total),valueNow=Clip(m.Activism+Clip(target-m.Activism,-.01*weeks,.01*weeks));
            if (floor) valueNow=Math.Max(valueNow,.25);
            double f=0;
            if (valueNow>.5)
            {
                f=(1-(double)security["radicals"])*(.005+(.025-.005)*(valueNow-.5)/(1-.5));
                Change(m,f,false);
            }
            m.Detail=new JObject {
                ["prevActivism"]=m.Activism,["prevTarget"]=m.Target,["target"]=target,["targetLines"]=lines,
                ["targetTotal"]=total,["activism"]=valueNow,["radicalised"]=f
            };
            m.Update["detail"]=m.Detail;
        }

        void Influence(JObject batch)
        {
            foreach (var m in own)
            {
                var w=m.Weights=new double[ng];
                if (weights!=null)
                {
                    var tot=new double[ng];
                    foreach (int g in groups)
                        for (int k=0;k<ng;k++)
                        {
                            tot[k]+=weights[g*ng+k];
                            w[k]+=m.Share(g)*weights[g*ng+k];
                        }
                    for (int k=0;k<ng;k++) w[k]=tot[k]>0?w[k]/tot[k]:0;
                    m.Detail["supports"]=new JArray(Enumerable.Range(0,ng).Where(k=>w[k]>=.05));
                }
                m.Detail["influences"]=new JArray();
                m.Update["weights"]=new JArray(w);
            }
            var ig=new JArray();
            for (int k=0;k<ng;k++)
            {
                var was=new HashSet<int>(nation["ig"][k].Values<int>());
                var ordered=own.Where(m=>m.Weights[k]>=.10)
                    .OrderByDescending(m=>m.Weights[k]*(was.Contains(m.Id)?1.25:1)).ThenBy(m=>m.Id).Take(3);
                var chosen=new JArray();
                foreach (var m in ordered)
                {
                    chosen.Add(m.Id);
                    ((JArray)m.Detail["influences"]).Add(k);
                }
                ig.Add(chosen);
            }
            batch["ig"]=ig;
        }

        void Prepare(JToken entry,int cottager)
        {
            nation=entry;
            n=(int)nation["n"];
            security=nation["security"];
            law=nation["law"].Values<int>().ToArray();
            ng=nation["ig"].Count();
            press=(double)nation["press"];
            current=new HashSet<string>();
            for (int lg=0;lg<law.Length;lg++)
                if (law[lg]>=0 && law[lg]<laws[lg].Count()) current.Add((string)laws[lg][law[lg]]);
            groups=nation["states"].Values<int>().SelectMany(s=>Enumerable.Range(s*np,np)).ToArray();
            double total=0,peasants=0;
            foreach (int g in groups)
            {
                total+=heads[g];
                if (g%np==cottager) peasants+=heads[g];
                if (weights==null) strength[g]=heads[g];
                else for (int k=0;k<ng;k++) strength[g]+=weights[g*ng+k];
            }
            peasant=total>0?peasants/total:0;
            own=new List<Movement>();
            foreach (var input in nation["list"])
            {
                var action=input["action"] as JObject;
                var m=new Movement {
                    Id=(int)input["id"], Type=(int)input["type"], Key=(string)input["typeId"],
                    Born=(int)input["bornMonth"], Support=(double)input["support"], Activism=(double)input["activism"],
                    Target=(double)input["target"], Since=(int?)action?["since"]??0, Action=(string)action?["kind"]
                };
                if(Live!=null)
                {
                    var share=Live.Prior[m.Id];
                    if(share.Length==heads.Length)
                        foreach(int index in share.Positions())
                            if(share[index]!=0)m.Shares[index]=share[index];
                }
                else
                {
                    var pairs=Decode(input["share"]);
                    for(int i=0;i<pairs.Length;i+=2)m.Shares[(int)pairs[i]]=pairs[i+1];
                }
                own.Add(m);
            }
        }

        IEnumerable<JObject> Calculate(JObject p)
        {
            week=(int)p["week"]; months=(int)p["months"]; weeks=(int)p["weeks"]; next=(int)p["nextId"];
            types=p["types"]; professions=p["professions"]; laws=p["laws"]; np=professions.Count();
            var cols=Live?.Columns??p["cols"].Select(Decode).ToArray();
            heads=cols[0]; rad=cols[1]; loy=cols[2]; lit=cols[3]; expected=cols[4]; city=cols[5];
            jobless=cols[6]; sol=cols[7]; weights=cols[8]; acc=cols[9];
            strength=new double[heads.Length];
            var batches=new JArray();
            bool active=p["nations"].Any();
            recent=new JArray(p["recent"].Where(r=>!active || week-(int)r["week"]<=52));
            failed=new JArray(p["failed"].Where(f=>!active || (int)f["until"]>week));
            foreach (var entry in p["nations"])
            {
                Prepare(entry,(int)p["cottager"]);
                var batch=new JObject { ["n"]=n };
                Policy(batch,(int)p["cost"]);
                var targets=Form(batch);
                var updated=new JArray();
                foreach (var m in own)
                {
                    Update(m,targets[m.Type]);
                    var trigger=types[m.Type]["disband"];
                    if (Present(trigger) && Test(trigger)) m.Update["gone"]="trigger";
                    else if (m.Support<.01 && months-m.Born>12 && m.Activism<=.75)
                    {
                        yield return new JObject { ["draw"]=n };
                        if (roll.HasValue && roll.Value<.0004*(months-m.Born-12)) m.Update["gone"]="support";
                    }
                    updated.Add(m.Update);
                }
                batch["updated"]=updated;
                own.RemoveAll(m=>m.Update["gone"]!=null);
                foreach (var m in own) Activism(m);
                Influence(batch);
                batches.Add(batch);
            }
            if(Live!=null)
            {
                yield return new JObject { ["batches"]=batches,["failed"]=failed,["recent"]=recent };
                yield break;
            }
            yield return new JObject {
                ["batches"]=batches,["failed"]=failed,["recent"]=recent,
                ["rad"]=Encode(rad),["loy"]=Encode(loy),["acc"]=Encode(acc)
            };
        }

        public JObject Run(JObject packet)
        {
            if (run==null) run=Calculate(packet).GetEnumerator();
            else roll=(double?)packet["roll"];
            if (!run.MoveNext()) throw new InvalidOperationException("Missing movements result");
            var reply=run.Current;
            if (reply["draw"]==null) { run.Dispose(); run=null; }
            return reply;
        }
    }
}
