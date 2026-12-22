#if !SLOTS_ONLY
using System;
using System.IO;
using System.Linq;
using Ledger.Player;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

internal static class PanelChecks
{
    static readonly string[] Names = {
        "markets", "budget", "buildings", "laws", "research", "construction", "events",
        "trade", "population", "verdict", "alerts", "history", "diplomacy", "debt", "workforce"
    };

    public static void Run(string root, string content)
    {
        CheckStorage();
        CheckJournal();
        bool hasCatalog = File.Exists(Path.Combine(content, "aurelith.trees.json"));
        var catalog = JArray.Parse(File.ReadAllText(Path.Combine(content, "catalog.json")));
        foreach (string id in new[] { "aurelith" })
        {
            var setup = new CampaignSetup(content, catalog.OfType<JObject>().Single(e => (string)e["id"] == id));
            var nation = (string)setup.Nations.First()["id"];
            var start = SaveEnvelope.NewGame(content, setup, nation, "1", "standard", false);
            var slots = new SaveSlots(Path.Combine(root, id));
            using var session = new CampaignSession(content, root, slots, setup, start, true);
            Inspect(session, setup, nation, 0, hasCatalog);
            session.Advance(true);
            Inspect(session, setup, nation, 1, hasCatalog);
        }
    }

    // Paused Earth campaign. No week, month-end budget pass or new borrowing is required.
    public static void Repayment(string root,string content)
    {
        var catalog=JArray.Parse(File.ReadAllText(Path.Combine(content,"catalog.json")));
        var setup=new CampaignSetup(content,catalog.OfType<JObject>().Single(e=>(string)e["id"]=="earth1836"));
        int n=setup.Tables["nations"].IndexOf("usa");
        var data=NativeData.Load(content,setup);
        var slots=new SaveSlots(Path.Combine(root,"slots"));
        using var opening=EarlyReportChecks.Fresh(root,content,"earth1836","usa");
        var w=new NativeWorld(opening.Snapshot(),data);
        double[] Field(NativeWorld world,string table,string key)=>world.Column<double>(world.State[table][key]);
        var book=(JArray)w.State["credit"]["bonds"];
        foreach(var row in book.Where(b=>(int)b["issuer"]==n).ToArray()) row.Remove();
        void Bond(int id,double face,double rate,string holder) => book.Add(JObject.FromObject(new {
            id,issuer=n,kind="perpetual",face,rate,start=0,term=0,holderType=holder,holder=n,purpose="start"}));
        Bond(99001,500,.03,"bank");
        Bond(99002,100,.08,"owners");
        Field(w,"banks","bondsHeld")[n]=500;
        Field(w,"nations","debt")[n]=600;
        Field(w,"nations","serviceYear")[n]=23;
        Field(w,"nations","treasury")[n]=700;
        Field(w,"fiscal","pace")[n]=.01;
        Field(w,"fiscal","keep")[n]=100;
        double owners=Field(w,"nations","ownersCash")[n], spent=Field(w,"fiscal","spendTotal")[18*n+10];
        CampaignSession Load(NativeWorld world)=>new CampaignSession(content,root,slots,setup,world.Capture(),false);
        using var session=Load(w);
        session.Issue(new JObject {["kind"]="set_works_pause",["nation"]="usa",["args"]=new JObject{["paused"]=true}});
        int version=session.OrderVersion;
        void Reject(CampaignSession s,double request,string reason)
        {
            int before=s.OrderVersion;
            try { s.RepayNow(request); throw new InvalidDataException("Accepted "+reason); }
            catch(InvalidOperationException e) { Require(e.Message.Contains(reason),e.Message); }
            Require(s.OrderVersion==before,"rejected payment invalidated the view");
        }
        foreach(var invalid in new[]{0,-1,double.NaN,double.PositiveInfinity}) Reject(session,invalid,"positive");
        Require(session.RepayNow(321.25)==321.25,"partial payment");
        Require(session.OrderVersion==version+1 && session.PendingOrders.Count==1 && session.DisplayDay.Index==0,"queued or advanced");
        Require((double)session.View["treasury"]==378.75 && (double)session.View["debt"]==278.75,"stale headline");
        var debt=session.Inspect("debt")["debt"];
        Require((double)debt["debt"]==278.75 && (double)debt["fiscal"]["pace"]==.01 &&
            (double)debt["fiscal"]["repay"]==0 && Math.Abs((double)debt["service"]-278.75*.03)<1e-8,"debt terms");
        Require(debt["bonds"].Where(b=>(bool)b["own"]).Sum(b=>(double)b["face"])==278.75,"stale holder rows");
        Require((double)session.Inspect("budget")["books"]["finance"]["debt"]==278.75,"stale Budget");
        var paid=new NativeWorld(session.Snapshot(),data);
        Require(Math.Abs(Field(paid,"nations","ownersCash")[n]-owners-100)<1e-6 &&
            Field(paid,"banks","bondsHeld")[n]==278.75,"highest rate first, bank and owner settlement");
        Require(Math.Abs(Field(paid,"fiscal","spendTotal")[18*n+10]-spent-321.25)<1e-6,"repayment accounting");
        using var restored=Load(paid);
        Require(restored.RepayNow(1000)==278.75 && (double)restored.View["treasury"]==100 &&
            (double)restored.View["debt"]==0,"reload and full payoff");
        Reject(restored,1,"No outstanding debt");
        Field(paid,"nations","treasury")[n]=.25;
        using var limited=Load(paid);
        Require(limited.RepayNow(100)==.25 && (double)limited.View["treasury"]==0 &&
            (double)limited.View["debt"]==278.50,"cash cap");
        Reject(limited,1,"no cash");
        // A stand-in for the settlement iterator exercises rollback and the
        // opening cutoff without playing a campaign or running the economy.
        var openingOrders=paid.Inbox.DeepClone();
        Require(paid.Inbox.Any(order=>(string)order["kind"]=="set_works_pause" &&
            (string)order["nation"]=="usa"),"lost player order");
        int cutoff=paid.Inbox.Count,starts=0;
        System.Collections.Generic.IEnumerable<string> Settle(NativeWorld candidate)
        {
            starts++;
            Require(JToken.DeepEquals(candidate.Inbox,openingOrders),"opening orders changed");
            candidate.Inbox.Clear();
            for(int day=0;day<6;day++)yield return "pause";
            candidate.State["dayOfWeek"]?.Parent.Remove();
            candidate.State["institutionDays"]?.Parent.Remove();
            candidate.State["week"]=1;
        }
        using var tx=new Transactions(paid,Settle);
        tx.StepDay();
        tx.Issue(new JObject{["kind"]="late"});
        try { tx.RepayNow(n,1,_=>throw new InvalidDataException("view failed")); }
        catch(InvalidDataException e) when(e.Message=="view failed") {}
        Require(Field(tx.Published,"nations","treasury")[n]==.25 && tx.Published.OpeningCount==cutoff,"failed payment leaked");
        Require(tx.RepayNow(n,1,_=>{})==.25 && tx.Next.DayOfWeek==1 && tx.Published.OpeningCount==cutoff,"midweek payment");
        while(tx.Next.Week==0)tx.StepDay();
        Require(starts==2 && Field(tx.Published,"nations","debt")[n]==278.5 && tx.Published.Inbox.Count==1 &&
            (string)tx.Published.Inbox[0]["kind"]=="late","old work overwrote payment or lost late order");
        Console.WriteLine("PASS paused USA repayment, both holders, reports, reload, debt/cash caps, invalid input, rollback and midweek orders");
    }

    static void CheckStorage()
    {
        const int width=701;
        var ring=new NativeWorld.TradeColumn(12*width);
        var pending=new NativeWorld.TradeColumn(width);
        var dense=new double[12*width];
        var totals=new double[width];
        for(int month=0;month<27;month++)
        {
            int slot=month%12;
            Array.Clear(dense,slot*width,width);
            if(month%4!=1)
                foreach(int cell in new[]{700,0,209})
                    dense[slot*width+cell]=pending[cell]=(month+1)*.01;
            var old=ring;
            var before=old.Expand();
            ring=old.Fork();
            ring.RollMonth(pending,slot,totals);
            Require(before.SequenceEqual(old.Expand()),"rollover wrote through a fork");
            Require(!pending.Keys.Any(),"outgoing month not cleared");
            for(int cell=0;cell<width;cell++)
            {
                double expected=0;
                for(int m=0;m<12;m++) expected+=dense[m*width+cell];
                Require(expected==totals[cell],"trade accumulation order");
            }
        }
        var sparse=new NativeWorld.TradeColumn(524291);
        sparse[524290]=-0.0;
        sparse[512]=1.25;
        sparse[511]=-12;
        var encoded=SaveArrays.SparsePages(sparse.Length,(int[])sparse.Positions(),i=>sparse[i]);
        Require(JToken.DeepEquals(encoded,SaveArrays.Encode("Float64Array",sparse.Expand())),"sparse page encoding");
        var decoded=(double[])SaveArrays.Decode(encoded);
        Require(BitConverter.DoubleToInt64Bits(decoded[524290])==long.MinValue,"lost signed zero");
        var sales=new NativeWorld.TradeColumn(524291,-1);
        sales[12]=0;
        Require(!sales.ZeroDefault && sales.Expand()[13]==-1,"nonzero sales history default");
    }

    static void CheckJournal()
    {
        foreach(int distinct in new[]{5,24000})
        {
            var buffer=new ReportEvent.Buffer();
            var routes=new ReportEvent.TradeHistory();
            var reasons=new JArray();
            for(int i=0;i<24000;i++)
                buffer.Add((0,new ReportEvent { Kind="trade",Target="good",Item=i%distinct,From="a",To="b" }));
            for(int i=0;i<5000;i++) buffer.Add((0,new ReportEvent { Kind="finance" }));
            buffer.Publish(reasons,52,routes);
            var journal=reasons.Annotation<ReportEvent.Journal>();
            Require(journal.Count==4000 && journal[0].Index==25000 && journal[3999].Index==28999,"general journal limit");
            Require(routes.Find(distinct-1,"a","b")?.Index==23999,"latest route index");
            if(distinct==24000)
                Require(routes.Find(3999,"a","b")==null && routes.Find(4000,"a","b")?.Index==4000,"route eviction");
        }
    }

    static void Inspect(CampaignSession session, CampaignSetup setup, string nation, int week, bool hasCatalog)
    {
        string where = setup.Map + " week " + week;
        var before = session.Snapshot().Serialize();
        var clock = session.Clock.Next.Index;
        int goods = setup.Tables["goods"].Count;
        foreach (string panel in Names)
        {
            try
            {
                var view = session.Inspect(panel);
                Require((string)view["nation"] == nation && (int)view["week"] == week, "wrong nation or date");
                int states = Rows(view,"states").Count;
                Require(states > 0, "no owned states");
                Rows(view,"population",states);
                switch (panel)
                {
                    case "markets":
                        int count = states * goods;
                        foreach (var field in new[]{"price","base","demand","supply","fill","band"})
                            Rows(view, "markets."+field, count);
                        var prices = Rows(view,"markets.price");
                        var history = Rows(view,"markets.weekly",count);
                        for (int i = 0; i < count; i++)
                            Require(history[i] is JArray line && line.Count == week+1 &&
                                (double)line.Last == (double)(float)(double)prices[i], "stale price "+i);
                        Fields(view,"marketUI.stocks","marketUI.output","marketUI.food");
                        break;
                    case "budget":
                        Rows(view,"fiscal.duty",goods);
                        Fields(view,"books.duties[0].good","books.duties[0].max");
                        Fields(view,"fiscal.taxWeek","fiscal.spendWeek","books.lines","books.forecast");
                        break;
                    case "buildings":
                        Rows(view,"buildings");
                        Fields(view,"buildings[0].id","buildings[0].type","buildings[0].state","directory.byId","methodInputs");
                        break;
                    case "laws":
                        Fields(view,"laws.groups[0].steps[0]","laws.seats[0].name","laws.government","laws.services");
                        break;
                    case "research":
                        // Reduced simulation content omits the optional fallback trees on maps without research.
                        if (!setup.Tables.Has("techs") && !hasCatalog)
                            Require(view["research"]?.Type == JTokenType.Null, "expected unavailable research");
                        else
                            Fields(view,"research.techs[0].id","research.techs[0].needs","research.queue","research.limit");
                        break;
                    case "construction":
                        Rows(view,"construction.states",states);
                        Fields(view,"construction.states[0].choices","construction.queue","construction.points","construction.paused");
                        break;
                    case "events":
                        Rows(view,"events.cards");
                        Rows(view,"events.options");
                        Fields(view,"events.pending","events.pause","events.notices");
                        break;
                    case "trade":
                        Rows(view,"trade.goods",goods);
                        Fields(view,"trade.goods[0].good","trade.goods[0].imports","trade.goods[0].exports","trade.live","trade.orders");
                        break;
                    case "population":
                        Rows(view,"households",states);
                        Rows(view,"report.rows",states);
                        Fields(view,"report.rows[0].people","report.rows[0].profs","report.totals","report.strata");
                        break;
                    case "verdict":
                        Fields(view,"verdict.year","verdict.measures[0].weight","verdict.paths","verdict.risk");
                        break;
                    case "alerts":
                        // AlertScreen renders published alerts, not the empty list on an inspection response.
                        foreach (var alert in Rows(session.View,"alerts")) Fields(alert,"kind","info");
                        break;
                    case "history":
                        foreach (var field in new[]{"treasury","debt","ownersCash","conGov","conPriv"})
                            Rows(view, "history."+field, week+1);
                        break;
                    case "diplomacy":
                        Fields(view,"diplomacy.home","diplomacy.countries[0].id","diplomacy.countries[0].actions",
                            "diplomacy.countries[0].buy","diplomacy.countries[0].sell");
                        break;
                    case "debt":
                        Fields(view,"debt.banks[0].deposits","debt.banks[0].loans","debt.credit","debt.bonds","debt.service");
                        break;
                    case "workforce":
                        Rows(view,"workforce.states",states);
                        Fields(view,"workforce.rows[0].heads","workforce.rows[0].byState","workforce.rows[0].jobless");
                        break;
                    default: throw new InvalidDataException("missing panel contract");
                }
            }
            catch(Exception e) { throw new InvalidDataException(where + " " + panel, e); }
        }
        Require(clock == week*7 && session.Clock.Next.Index == clock, where+" changed the clock");
        Require(before == session.Snapshot().Serialize(), where+" inspection changed the save");
        Console.WriteLine(where+": "+Names.Length+" panel contracts passed, clock and serialized save unchanged");
    }

    static void Require(bool ok, string message)
    {
        if (!ok) throw new InvalidDataException(message);
    }

    static void Fields(JToken view, params string[] paths)
    {
        foreach (string path in paths)
            Require(view.SelectToken(path) is JToken value && value.Type != JTokenType.Null, "missing "+path);
    }

    static JArray Rows(JToken view, string path, int? count = null)
    {
        if (!(view.SelectToken(path) is JArray rows)) throw new InvalidDataException("missing list "+path);
        if (count.HasValue) Require(rows.Count == count, path+" expected "+count+" rows, found "+rows.Count);
        return rows;
    }
}
#endif
