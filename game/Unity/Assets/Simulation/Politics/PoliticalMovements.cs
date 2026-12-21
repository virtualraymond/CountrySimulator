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
        internal sealed class Membership
        {
            internal Func<int,double> Read;
            internal IEnumerable<int> Candidates;
        }
        sealed class Movement
        {
            public int Id, Type, Born, Since;
            public string Key, Action;
            public double Support, Activism, Target;
            public Dictionary<int,double> Shares = new Dictionary<int,double>();
            public JObject Update, Detail;
            public double[] Weights;
            internal Membership Original;
            internal double[] Local;
            public double LocalShare(int i,int g) => Local!=null ? Local[i] : Share(g);
            public double Share(int g) => Shares.TryGetValue(g, out var x) ? x : Original?.Read(g)??0;
        }

        // Gameplay passes columns directly. The packet adapter remains for
        // standalone inputs and recorded comparisons.
        internal sealed class LiveInputs
        {
            internal double[][] Columns;
            internal List<int>[] States;
            internal List<JToken>[] Records;
            internal readonly Dictionary<int,double[]> Influence=new Dictionary<int,double[]>();
            internal readonly Dictionary<int,Membership> Prior=new();
            internal readonly Dictionary<int,List<(int Key,double Value)>> Updated=new();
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

        HashSet<string> known,relevant;
        string governance;
        readonly Dictionary<JToken,Func<bool>> conditions=new Dictionary<JToken,Func<bool>>();
        bool Test(JToken c)
        {
            if(!Present(c))return true;
            if(!conditions.TryGetValue(c,out var test))conditions[c]=test=Condition(c);
            return test();
        }

        // Resolve script fields once for a monthly calculation. All group and
        // nation inputs are read when each operation runs, in script order.
        sealed class Rule
        {
            internal bool[] Skip;
            internal Func<double,double> Apply;
        }
        Rule[] rules;

        bool[] Matches(Func<JToken,bool> match)
        {
            var values=new bool[np];
            for(int p=0;p<np;p++)values[p]=match(professions[p]);
            return values;
        }

        Func<bool> Condition(JToken c)
        {
            if(!Present(c))return ()=>true;
            if(c["all"]!=null || c["any"]!=null)
            {
                bool all=c["all"]!=null;
                var children=c[all?"all":"any"].Select(Condition).ToArray();
                return ()=>
                {
                    foreach(var child in children)if(child()!=all)return !all;
                    return all;
                };
            }
            if(c["not"]!=null)
            {
                var child=Condition(c["not"]);
                return ()=>!child();
            }
            if(c["never"]?.Type==JTokenType.String?!string.IsNullOrEmpty((string)c["never"]):(bool?)c["never"]==true)
                return ()=>false;
            if(Present(c["tech"]))
            {
                string key=(string)c["tech"];
                return ()=>known.Contains(key);
            }
            if(c["governance"]!=null)
            {
                var forms=c["governance"].Values<string>().ToArray();
                return ()=>Array.IndexOf(forms,governance)>=0;
            }
            if(c["law"]!=null)
            {
                var ids=c["law"].Values<string>().ToArray();
                return ()=>
                {
                    foreach(var id in ids)if(current.Contains(id))return true;
                    return false;
                };
            }
            if(c["igNotMarginal"]!=null)
            {
                string key=(string)c["igNotMarginal"];
                return ()=>relevant.Contains(key);
            }
            if(c["modernization"]!=null)
            {
                string kind=(string)c["modernization"];
                return ()=>current.Contains("economic_system.traditional_order") || current.Contains("land_reform.serfdom")
                    || (kind!="critical" && kind!="focus" && current.Contains("education.no_public_schools"));
            }
            if(c["movementExists"]!=null)
            {
                string key=(string)c["movementExists"];
                return ()=>
                {
                    foreach(var m in own)if(m.Key==key)return true;
                    return false;
                };
            }
            if(c["movement"] is JObject req)
            {
                var keys=new HashSet<string>(req["types"].Values<string>());
                double threshold=(double)req["minSupport"];
                return ()=>
                {
                    foreach(var m in own)if(keys.Contains(m.Key) && m.Support>=threshold)return true;
                    return false;
                };
            }
            if(c["peasantShare"]!=null)
            {
                double threshold=(double)c["peasantShare"];
                return ()=>peasant>threshold;
            }
            if(c["sol"]!=null && c["strata"]==null && c["prof"]==null)
            {
                bool below=(string)c["sol"]=="below";
                return ()=>group>=0 && (below?sol[group]<expected[group]:sol[group]>expected[group]);
            }
            bool[] match;
            if(c["strata"]!=null)match=Matches(p=>(string)c["strata"]==(string)p["stratum"]);
            else if(c["prof"]!=null)match=Matches(p=>Has(c["prof"],(string)p["type"]));
            else if(c["rural"]!=null)match=Matches(p=>(bool?)p["rural"]==true);
            else return ()=>group<0?false:throw new InvalidOperationException("Unknown movement condition "+c);
            return ()=>group>=0 && match[group%np];
        }

        Func<double,double> Operation(JToken op)
        {
            if(op["add"]!=null){double k=(double)op["add"];return v=>v+k;}
            if(op["addUrban"]!=null){double k=(double)op["addUrban"];return v=>v+k*city[group/np];}
            if(op["addLin"]!=null)
            {
                double a=(double)op["addLin"][0],k=(double)op["addLin"][1];
                return v=>v+(a+k*city[group/np]);
            }
            if(op["pop"]!=null)
            {
                var add=new double[np];
                for(int p=0;p<np;p++)add[p]=(double?)op["pop"][(string)professions[p]["type"]]??(double?)op["def"]??0;
                return v=>v+add[group%np];
            }
            if(op["mul"]!=null){double k=(double)op["mul"];return v=>v*k;}
            if(op["mulLit"] is JObject l)
            {
                double add=(double)l["add"],max=(double?)l["max"]??double.PositiveInfinity;
                return v=>v*Math.Min(lit[group]+add,max);
            }
            if(op["mulRad"] is JObject r)
            {
                double a=(double)r["add"],k=(double)r["k"];
                return v=>v*(a+k*rad[group]);
            }
            if(op["mulLoy"] is JObject loyalty)
            {
                double a=(double)loyalty["add"],k=(double)loyalty["k"];
                return v=>v*(a+k*loy[group]);
            }
            if(op["solGap"] is JObject gap)
            {
                double max=(double?)gap["max"]??double.PositiveInfinity;
                return v=>v+Math.Min(max,expected[group]-sol[group]);
            }
            if(op["solGapAbove"] is JObject surplus)
            {
                double min=(double?)surplus["min"]??double.NegativeInfinity;
                return v=>v+Math.Max(min,expected[group]-sol[group]);
            }
            if(op["mulUnemployed"]!=null)
            {
                double k=(double)op["mulUnemployed"]-1;
                return v=>v*(1+k*jobless[group/np]);
            }
            if(op["mulYears"]!=null)
            {
                double k=1+(double)op["mulYears"]*(week/52.0);
                return v=>v*k;
            }
            if(op["mulMovRad"] is JObject mr)
            {
                var keys=new HashSet<string>(mr["types"].Values<string>());
                double min=(double)mr["minSupport"],basis=(double)mr["base"];
                return v=>
                {
                    double sum=0;
                    bool apply=false;
                    foreach(var m in own)if(keys.Contains(m.Key))
                    {
                        if(m.Support>=min)apply=true;
                        sum+=m.Activism;
                    }
                    return apply?v*(basis+sum):v;
                };
            }
            if(op["if"]!=null)
            {
                var test=Condition(op["if"]);
                var yes=Program(op["then"]);
                var no=Program(op["else"]);
                return v=>test()?yes(v):no(v);
            }
            return v=>throw new InvalidOperationException("Unknown movement operation "+op);
        }

        Func<double,double> Program(JToken ops)
        {
            if(!Present(ops))return v=>v;
            var steps=ops.Select(Operation).ToArray();
            if(steps.Length==1)return steps[0];
            return v=>
            {
                foreach(var step in steps)v=step(v);
                return v;
            };
        }

        void Change(Movement m,double fraction,bool loyal)
        {
            acc ??= new double[city.Length*4];
            var opposite=loyal?rad:loy;
            var target=loyal?loy:rad;
            double factor=(double)nation[loyal?"loyal":"radical"];
            for(int i=0;i<groups.Length;i++)
            {
                int g=groups[i];
                double x=fraction*m.LocalShare(i,g)*factor;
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
                recent.Add(new JObject { ["nation"]=n, ["lg"]=lg, ["from"]=old, ["to"]=now, ["week"]=week });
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

        // All movement types in a nation use the same group membership.
        // Targets expire before the next nation, including after a random draw.
        double[][] targetRows;
        bool[] localGroup;
        readonly List<int> departed=new List<int>();

        double[][] Form(JObject batch)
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
            var targets=targetRows;
            foreach(int t in order)
            {
                if(targets[t]==null || targets[t].Length<groups.Length)targets[t]=new double[groups.Length];
                else Array.Clear(targets[t],0,groups.Length);
            }
            var weightsForNation=new (Rule Rule,double Bonus,double[] Target)[order.Count];
            for(int j=0;j<order.Count;j++)
            {
                int t=order[j];
                var row=types[t];
                var rule=rules[t]??=new Rule { Skip=Matches(p=>Has(row["exclude"],(string)p["type"])), Apply=Program(row["weight"]) };
                active.TryGetValue(t,out var m);
                double bonus=m?.Action=="suppress"?5*(-.5-press):m?.Action=="bolster"?10*(.5+press):0;
                weightsForNation[j]=(rule,bonus,targets[t]);
            }
            for (int i=0;i<groups.Length;i++)
            {
                group=groups[i];
                if (!(heads[group]>0)) continue;
                int profession=group%np;
                double total=0;
                foreach(var item in weightsForNation)
                {
                    if(item.Rule.Skip[profession])continue;
                    double v=Math.Max(0,item.Rule.Apply(item.Bonus))*.01;
                    item.Target[i]=v;
                    total+=v;
                }
                if(total>1)foreach(var item in weightsForNation)item.Target[i]/=total;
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
                else failed.Add(new JObject { ["nation"]=n, ["type"]=t, ["until"]=week+52 });
            }
            batch["created"]=created;
            return targets;
        }

        void Update(Movement m,double[] targets)
        {
            // Nonlocal shares (border changes) decay too, except in empty groups.
            departed.Clear();
            if(m.Original!=null)
            {
                foreach(int g in m.Original.Candidates)
                    if(!localGroup[g]&&m.Original.Read(g)!=0)departed.Add(g);
                departed.Sort();
            }
            else foreach(int g in m.Shares.Keys)if(!localGroup[g])departed.Add(g);
            if(Live!=null)
            {
                // Live states occur once in owner order. Departed keys are
                // unique, sorted, and disjoint from the local group slots.
                // Keep original shares untouched until the entire pass applies.
                var changes=new List<(int Key,double Value)>(groups.Length+departed.Count);
                double MoveLive(int g,double target)
                {
                    double previous=m.Original?.Read(g)??0;
                    if(!(heads[g]>0))return previous;
                    double value=Clip(previous+Clip(target-previous,-.1,.1));
                    if(value==previous)return previous;
                    changes.Add((g,value));
                    return value;
                }
                foreach(int g in departed)MoveLive(g,0);
                m.Local=new double[groups.Length];
                for(int i=0;i<groups.Length;i++)m.Local[i]=MoveLive(groups[i],targets[i]);
                Live.Updated[m.Id]=changes;
            }
            else
            {
                void Move(int g,double target)
                {
                    if(!(heads[g]>0))return;
                    double previous=m.Share(g);
                    double value=Clip(previous+Clip(target-previous,-.1,.1));
                    if(value==0)m.Shares.Remove(g);else m.Shares[g]=value;
                }
                foreach(int g in departed)Move(g,0);
                for(int i=0;i<groups.Length;i++)Move(groups[i],targets[i]);
            }
            m.Support=Support(m.Local,m,out double pop,out double power);
            m.Update=new JObject { ["id"]=m.Id };
            if(Live==null)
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
            for(int i=0;i<groups.Length;i++)
            {
                int g=groups[i];
                double x=m.LocalShare(i,g)*heads[g];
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
            double[] tot=null;
            if(weights!=null && own.Count>0)
            {
                tot=new double[ng];
                foreach(int g in groups)
                    for(int k=0;k<ng;k++)tot[k]+=weights[g*ng+k];
            }
            foreach (var m in own)
            {
                var w=m.Weights=new double[ng];
                if (weights!=null)
                {
                    for(int i=0;i<groups.Length;i++)
                    {
                        int g=groups[i];
                        double share=m.LocalShare(i,g);
                        for(int k=0;k<ng;k++)w[k]+=share*weights[g*ng+k];
                    }
                    for (int k=0;k<ng;k++) w[k]=tot[k]>0?w[k]/tot[k]:0;
                    m.Detail["supports"]=new JArray(Enumerable.Range(0,ng).Where(k=>w[k]>=.05));
                }
                m.Detail["influences"]=new JArray();
                if(Live==null)m.Update["weights"]=new JArray(w);
                else Live.Influence[m.Id]=w;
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
            known=new HashSet<string>(entry["known"]?.Values<string>()??Array.Empty<string>());
            relevant=new HashSet<string>(entry["relevant"]?.Values<string>()??Array.Empty<string>());
            governance=(string)entry["governance"];
            n=(int)nation["n"];
            security=nation["security"];
            law=nation["law"].Values<int>().ToArray();
            ng=nation["ig"].Count();
            press=(double)nation["press"];
            current=new HashSet<string>();
            for (int lg=0;lg<law.Length;lg++)
                if (law[lg]>=0 && law[lg]<laws[lg].Count()) current.Add((string)laws[lg][law[lg]]);
            if(Live==null)groups=nation["states"].Values<int>().SelectMany(s=>Enumerable.Range(s*np,np)).ToArray();
            else
            {
                var states=Live.States[n];
                groups=new int[states.Count*np];
                int nextGroup=0;
                foreach(int state in states)
                    for(int p=0;p<np;p++)groups[nextGroup++]=state*np+p;
            }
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
            IEnumerable<JToken> records=Live==null ? (IEnumerable<JToken>)nation["list"] : Live.Records[n];
            foreach (var input in records)
            {
                var action=input["action"] as JObject;
                var m=new Movement {
                    Id=(int)input["id"], Type=(int)input["type"], Key=(string)input["typeId"],
                    Born=(int)input["bornMonth"], Support=(double)input["support"], Activism=(double)input["activism"],
                    Target=(double)input["target"], Since=(int?)action?["since"]??0, Action=(string)action?["kind"]
                };
                if(Live!=null)m.Original=Live.Prior[m.Id];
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
            conditions.Clear();
            rules=new Rule[types.Count()];
            var cols=Live?.Columns??p["cols"].Select(Decode).ToArray();
            heads=cols[0]; rad=cols[1]; loy=cols[2]; lit=cols[3]; expected=cols[4]; city=cols[5];
            jobless=cols[6]; sol=cols[7]; weights=cols[8]; acc=cols[9];
            strength=new double[heads.Length];
            localGroup=new bool[heads.Length];
            targetRows=new double[rules.Length][];
            var batches=new JArray();
            bool active=p["nations"].Any();
            recent=new JArray(p["recent"].Where(r=>!active || week-(int)r["week"]<=52));
            failed=new JArray(p["failed"].Where(f=>!active || (int)f["until"]>week));
            foreach (var entry in p["nations"])
            {
                Prepare(entry,(int)p["cottager"]);
                var batch=new JObject { ["n"]=n };
                Policy(batch,(int)p["cost"]);
                foreach(int g in groups)localGroup[g]=true;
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
                foreach(int g in groups)localGroup[g]=false;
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
