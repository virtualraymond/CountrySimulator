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
        foreach (string id in new[] { "test5", "mid12", "aurelith" })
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
