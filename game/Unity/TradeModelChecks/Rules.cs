using System; using System.Collections.Generic; using System.IO; using System.Linq;
using Ledger.Simulation; using Newtonsoft.Json.Linq;

// Independent weekly check of the agreed freight rules. It keeps its own formulas
// and never asks the game what infrastructure, fees or reach should be.
static class RuleAudit
{
    static double[] last,pars,motors; static int[] owners; static readonly SortedDictionary<string,(int Count,string First)> bad=new(); static double worstBasic,worstToll; static long rows,refused,unexplained,cash; static int firstOrder,firstRail; static Dictionary<string,double> feeLast=new();
    const double PerInfra=1, HalfFee=.12, Exchange=.005;   // the agreed values, written out here on purpose
    static (int From,int To)[] Legs(GameTables t)=>legs??=t.Rows("legs").Select(l=>(t["states"].IndexOf((string)l["from"]),t["states"].IndexOf((string)l["to"]))).ToArray();
    static (int From,int To)[] legs;
    static double Made(NativeWorld w,GameTables t,int G,int S){ int g=t["goods"].IndexOf("transportation"); if(g<0||!(w.State["flows"]["made"] is JObject m))return -1; var a=w.Column<double>(m); double z=0; for(int s=0;s<S;s++)z+=a[s*G+g]; return z; }
    static void Fail(string rule,int week,string text){ bad.TryGetValue(rule,out var v); bad[rule]=(v.Count+1,v.First??$"week {week}: {text}"); }
    // Each nation's own par and each state's owner as the coming week is planned.
    internal static void Before(NativeWorld w){ motors=w.State["infra"]?["autos"] is JObject cars ? (double[])w.Column<double>(cars).Clone() : null; pars=(double[])w.Column<double>(w.State["nations"]["par"]).Clone(); owners=(int[])w.Column<int>(w.State["states"]["nation"]).Clone(); }
    internal static void Week(NativeWorld w,int week)
    {
        var t=NativeData.Tables(w.Data); int S=(int)w.State["dims"]["nStates"],G=t["goods"].Count,N=(int)w.State["dims"]["nNations"];
        double[] I(string k)=>(double[])w.Column<double>(w.State["infra"][k]).Clone();
        double[] basic=I("basic"),rail=I("rail"),port=I("port"),used=I("used"),next=I("half");
        // The saved fee is in gold. A quote is that amount in the owner's money.
        var rested=last??Enumerable.Repeat(HalfFee,S).ToArray(); last=next;
        var half=new double[S]; for(int s=0;s<S;s++)half[s]=owners[s]<0?rested[s]:rested[s]/pars[owners[s]];
        var owner=w.Column<int>(w.State["states"]["nation"]); var units=RouteUnits.For(t); var ends=Legs(t);
        int[] Join(bool own){ var id=Enumerable.Range(0,S).ToArray(); int F(int x){while(id[x]!=x)x=id[x]=id[id[x]];return x;}
            foreach(var (from,to) in ends)if((uint)from<(uint)S&&(uint)to<(uint)S&&(!own||owner[from]==owner[to]))id[F(from)]=F(to); return Enumerable.Range(0,S).Select(F).ToArray(); }
        var land=Join(false); var block=Join(true); var harbour=new HashSet<int>(); for(int s=0;s<S;s++)if(port[s]>0)harbour.Add(block[s]);
        var pop=w.Column<double>(w.State["households"]["pop"]); int P=pop.Length/S; int plan=t["techs"].IndexOf("S-AD8"); var tech=w.Column(w.State["nations"]["tech"] as JObject);
        int paved=t["techs"].IndexOf("T-24");
        for(int s=0;s<S;s++)
        {
            double people=0; for(int k=0;k<P;k++)people+=pop[s*P+k]*1000; int n=owner[s];
            bool sea=t["states"][s]["seaZone"]?.Type==JTokenType.String||t["states"][s]["seaZone"]?.Type==JTokenType.Integer, cap=n>=0&&(string)t["nations"][n]["capital"]==(string)t["states"][s]["id"], town=n>=0&&Convert.ToDouble(tech.GetValue(n*t["techs"].Count+plan))==1;
            double top=40,rate=2,mult=1; if(sea){top+=10;mult+=.05;} if(cap){top+=20;mult+=.1;} if(town){top+=20;rate+=1;}
            // Motorcars households bought the week before add a flat part.
            double car=n>=0&&Convert.ToDouble(tech.GetValue(n*t["techs"].Count+paved))==1 ? .5 : .25;
            double expect=(3+Math.Min(top,people/100000*rate)*mult+(motors==null?0:motors[s]*car))*PerInfra; double gap=Math.Abs(basic[s]/expect-1); worstBasic=Math.Max(worstBasic,gap);
            if(gap>.02)Fail("3 basic roads",week,$"state {s} has {basic[s]:F2}, expected {expect:F2}");
            double supply=basic[s]+rail[s]+port[s];
            if(used[s]>supply+1e-6)Fail("2/4 over space",week,$"state {s} {used[s]:F3} of {supply:F3}");
            if(next[s]<HalfFee-1e-9)Fail("5 fee below base",week,$"state {s} {next[s]:F4}");
            if(used[s]<supply-1e-6){ double e=rested[s]+.25*(1-used[s]/supply)*(HalfFee-rested[s]); if(Math.Abs(e-next[s])>1e-6)Fail("5 fee fall",week,$"state {s} used {used[s]:F2}/{supply:F2} {rested[s]:F4}->{next[s]:F4} expected {e:F4}"); }
            else if(next[s]<rested[s]-1e-9)Fail("5 full state fell",week,$"state {s}");
        }
        var list=ShipmentList.Get(w); var load=new double[S]; var toll=new double[N]; var inn=new HashSet<int>(); var outt=new HashSet<int>();
        for(int k=0;k<list.Count;k++)
        {
            var r=list.Rows[k]; rows++; double bulk=units.BulkAt(r.Good); string at=$"row {k} {r.Src}->{r.Dst} good {r.Good}";
            if(!(r.Order>=0)||double.IsInfinity(r.Order)||!(r.Bought>=0))Fail("bad quantity",week,at);
            if(r.Bought>r.Order*(1+1e-9)+1e-9)Fail("bought over order",week,$"{at} {r.Bought} of {r.Order}");
            if(units.ClassAt(r.Good)==RouteUnits.Local)Fail("local good moved",week,at);
            if(r.Src==r.Dst||r.Src<0&&r.Dst<0)Fail("no journey",week,at);
            if(r.Src>=0){ load[r.Src]+=r.Order*bulk; if(Math.Abs(r.HalfOut-half[r.Src])>1e-9)Fail("5 quote not honoured",week,at+" out"); if(r.Guarantor<0&&r.Order>1e-9)outt.Add(r.Src*G+r.Good); toll[owner[r.Src]]+=(owner[r.Src]==r.Nation?1:1-Exchange)*r.HalfOut*bulk*r.Bought*basic[r.Src]/(basic[r.Src]+rail[r.Src]+port[r.Src]); }
            if(r.Dst>=0){ load[r.Dst]+=r.Order*bulk; if(Math.Abs(r.HalfIn-half[r.Dst])>1e-9)Fail("5 quote not honoured",week,at+" in"); if(r.Guarantor<0&&r.Order>1e-9)inn.Add(r.Dst*G+r.Good); toll[owner[r.Dst]]+=(owner[r.Dst]==r.Nation?1:1-Exchange)*r.HalfIn*bulk*r.Bought*basic[r.Dst]/(basic[r.Dst]+rail[r.Dst]+port[r.Dst]); }
            if(r.Src<0||r.Dst<0){ if(!harbour.Contains(block[Math.Max(r.Src,r.Dst)]))Fail("7 overseas without port",week,at); if(r.Lag<2)Fail("8 delivery",week,at); if(r.Nation!=owner[Math.Max(r.Src,r.Dst)])Fail("merchant nation",week,at); continue; }
            if(r.Nation!=owner[r.Dst])Fail("merchant nation",week,at);
            bool home=block[r.Src]==block[r.Dst],same=land[r.Src]==land[r.Dst];
            if(!same&&!(harbour.Contains(block[r.Src])&&harbour.Contains(block[r.Dst])))Fail("7 sea without port",week,at);
            if(home&&r.Lag!=1||!home&&same&&r.Lag!=2||!same&&r.Lag<2)Fail("8 delivery",week,$"{at} lag {r.Lag}");
        }
        // Rule 4: a refused row needs a full end where nothing kept pays less.
        var weakest=Enumerable.Repeat(double.PositiveInfinity,S).ToArray(); var full=new bool[S];
        // Earnings are in the buyer's money, so they are compared in gold.
        double Gold(in Shipment r)=>r.Dst>=0&&owners[r.Dst]>=0 ? r.Earn*pars[owners[r.Dst]] : r.Earn;
        for(int s=0;s<S;s++)full[s]=used[s]>=basic[s]+rail[s]+port[s]-1e-6;
        for(int k=0;k<list.Count;k++){ var r=list.Rows[k]; if(r.Guarantor>=0||!(r.Order>1e-9)||!(units.BulkAt(r.Good)>0))continue; if(r.Src>=0)weakest[r.Src]=Math.Min(weakest[r.Src],Gold(r)); if(r.Dst>=0)weakest[r.Dst]=Math.Min(weakest[r.Dst],Gold(r)); }
        for(int k=0;k<list.Count;k++){ var r=list.Rows[k]; if(r.Order>1e-9)continue; if(r.Unfunded){cash++;continue;} refused++; double worth=Gold(r);
            bool Fair(int e)=>e>=0&&full[e]&&(r.Guarantor>=0||weakest[e]>=worth-1e-9);
            if(!Fair(r.Src)&&!Fair(r.Dst)){ if((r.Src<0||!full[r.Src])&&(r.Dst<0||!full[r.Dst]))unexplained++; else Fail("4 better cargo refused",week,$"row {k} {r.Src}->{r.Dst} good {r.Good} earns {r.Earn:F3}"); } }
        // Rule 6: ports get their share of the fee.
        var due=new double[S];
        for(int k=0;k<list.Count;k++){ var r=list.Rows[k]; double q=units.BulkAt(r.Good)*r.Bought; foreach(var (e,h) in new[]{(r.Src,r.HalfOut),(r.Dst,r.HalfIn)})if(e>=0)due[e]+=(owner[e]==r.Nation?1:1-Exchange)*h*q; }
        var gotPort=new double[S]; var gotRail=new double[S]; foreach(var b in ((JArray)w.State["buildings"]).OfType<JObject>()){ string y=(string)b["type"]; if(y!="port"&&y!="railway"||b["acct"]==null)continue; (y=="port"?gotPort:gotRail)[(int)b["state"]]+=WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.Revenue); }
        // Railway fees, recovered from the smoothed figure hiring reads.
        var now=new Dictionary<string,double>(); var railGot=new double[S];
        foreach(var b in ((JArray)w.State["buildings"]).OfType<JObject>()){ if((string)b["type"]!="railway")continue; string id=(string)b["state"]+":"+(string)b["ownerType"]+":"+(b["id"]??b["serial"]??"?")+":"+b["owner"]; double f=(double?)b["fees"]??0; feeLast.TryGetValue(id,out double was); if(now.ContainsKey(id))Fail("audit id clash",week,id); now[id]=f; railGot[(int)b["state"]]+=(f-.75*was)/.25; }
        feeLast=now; double R1=0,R2=0; for(int s=0;s<S;s++){ double e=due[s]*rail[s]/(basic[s]+rail[s]+port[s]); R1+=e; R2+=railGot[s]; if(rail[s]>0&&Math.Abs(e-railGot[s])>.01*(e+.01))Fail("6 railway share",week,$"state {s} got {railGot[s]:F4}, expected {e:F4}"); }
        // One shortage, one carrier: railway and port must not both be on order for a state whose block already has a port.
        var onOrder=new HashSet<(int,string)>(); foreach(var q in (w.State["fiscal"]?["queue"] as JArray??new JArray()).Concat(w.State["sites"] as JArray??new JArray())){ string y=(string)q["type"]; if(y!="railway"&&y!="port"||q["done"]!=null&&(string)q["done"]=="1")continue; int at=(int)q["state"]; if(y=="railway"&&firstOrder==0){firstOrder=week;Console.WriteLine($"week {week}: first railway on order, state {at}, owner {owner[at]}, {q.ToString(Newtonsoft.Json.Formatting.None)}");} if(q["leg"]!=null&&q["leg"].Type!=JTokenType.Null)Fail("10 leg on railway",week,""+at); onOrder.Add((at,y)); }
        foreach(var (at,y) in onOrder)if(y=="railway"&&onOrder.Contains((at,"port"))&&harbour.Contains(block[at]))Fail("railway and port for one shortage",week,$"state {at}");
        double levels=rail.Sum(); if(levels>0&&firstRail==0){firstRail=week;Console.WriteLine($"week {week}: first working railway, infrastructure {levels:F1}");}
        double P1=0,P2=0; for(int s=0;s<S;s++){ double e=due[s]*port[s]/(basic[s]+rail[s]+port[s]); P1+=e; P2+=gotPort[s]; if(Math.Abs(e-gotPort[s])>.01*(e+.01))Fail("6 port share",week,$"state {s} got {gotPort[s]:F4}, expected {e:F4}"); }
        if(week%7==0)Console.WriteLine($"week {week}: ports due {P1:F2} got {P2:F2}, refused rows {refused}, zero rows without a full end {unexplained}, no cash {cash}, full {full.Count(x=>x)}");
        for(int s=0;s<S;s++)if(Math.Abs(load[s]-used[s])>1e-6*(1+used[s]))Fail("2 use not equal to cargo",week,$"state {s} {load[s]:F4} vs {used[s]:F4}");
        foreach(int c in inn)if(outt.Contains(c))Fail("buys and sells same good",week,$"state {c/G} good {c%G}");
        var got=w.State["flows"]["roadTolls"] is JObject m?w.Column<double>(m):null;
        if(got==null)Fail("6 road tolls missing",week,""); else for(int n=0;n<N;n++){ double gap=Math.Abs(got[n]-toll[n]); worstToll=Math.Max(worstToll,gap/(1+toll[n])); if(gap>.01*(1+toll[n]))Fail("6 road toll",week,$"nation {n} got {got[n]:F3}, expected {toll[n]:F3}"); }
        Before(w);
        foreach(var b in ((JArray)w.State["buildings"]).OfType<JObject>())if((string)b["type"]=="wagonyard"&&(b["closed"]==null||(int)b["closed"]==0)&&(double?)b["capacity"]>0){Fail("9 wagon yard open",week,"building");break;}
    }
    // True when every rule held in every week.
    internal static bool Report(){ Console.WriteLine($"shipments {rows}, worst road-number gap {worstBasic:P2}, worst toll gap {worstToll:P2}"); if(bad.Count==0)Console.WriteLine("ALL RULES HELD"); foreach(var p in bad)Console.WriteLine($"FAIL {p.Key}: {p.Value.Count} times. First {p.Value.First}"); return bad.Count==0; }

    // rules CONTENT MAP SEED WEEKS
    internal static int Run(string[] args)
    {
        string content=args[1],map=args[2],seed=args[3]; int weeks=int.Parse(args[4]);
        var catalog=JArray.Parse(File.ReadAllText(Path.Combine(content,"catalog.json")));
        var setup=new CampaignSetup(content,catalog.OfType<JObject>().Single(x=>(string)x["id"]==map));
        var save=SaveEnvelope.NewGame(content,setup,(string)setup.Nations.First()["id"],seed,"standard",false);
        var world=new NativeWorld(save,NativeData.Load(content,setup));
        NativeRoutes.EnableTable(world); NativeMigration.EnableOrigins(world); world.EnableAccountRows();
        using var tx=new Transactions(world,w=>NativeWeek.Run(w,new JArray()),reuseColumns:true);
        Before(tx.Published);
        for(int week=1;week<=weeks;week++)
        {
            for(int d=0;d<7;d++)tx.StepDay();
            Week(tx.Published,week);
        }
        return Report() ? 0 : 1;
    }
}
