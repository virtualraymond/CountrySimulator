"""Count native simulation batch inputs in a disposable pre-weave source tree."""
from pathlib import Path

# Insert immediately before one complete statement. Only read existing sizes.
# Keep labels explicit about inputs vs completed work (especially deferred AI).
W, M, Y = "weekly", "monthly", "annual"
PROBES = [
    (W, "Production", "plan.Plan(state,reasons,w.LiveAccounts);", "count", "ProductionBuildings", "buildings", "Building slots entering production planning"),
    (W, "LabourDecisions", "for(int i=0;i<buildings.Count;i++)", "buildings.Count", "LabourBuildings", "buildings", "Buildings checked for active staffing"),
    (W, "LabourDecisions", "Signals(w,rows,plan);", "rows.Count", "LabourDecisions", "rows", "Active staffing inputs sent to signals"),
    (W, "Freight", "foreach(var lot in lots)", "lots.Count", "TransitLots", "lots", "Lots inspected for delivery"),
    (W, "Freight", "for(int k=0;k<cargo.Count;k++)", "cargo.Count", "TransitCargo", "entries", "Cargo entries inspected for delivery"),
    (W, "Freight/PoolPlanner", "buffers=w.PoolBuffers??=new Buffers();", "last.Count", "PriorShipments", "shipments", "Shipment rows kept from the previous week at planning start"),
    (M, "Services", "if (active.Length==0) return;", "active.Length", "ActiveServices", "services", "Running services selected for costing"),
    (W, "HouseholdsBudgets", "for (int i=0;i<buildings.Count;i++)", "count", "BudgetGroups", "groups", "State and profession slots in household budgeting"),
    (W, "Clearing", "for (int o = 0; o < order.Length; o++)", "(long)order.Length * states", "GoodsBooks", "books", "State and good pairs scheduled for clearing"),
    (W, "Wages", "var emp = Employment(w, scratch, cash.Length, states);", "cash.Length", "WageGroups", "groups", "Household cash slots entering employment lookup"),
    (W, "FinanceWeekly", "for (int i=0;i<Loans.Count;i++)", "Loans.Count", "FinanceLoans", "loans", "Loan book size at start of servicing"),
    (W, "Firms", "int blocks=w.LiveAccounts && buildings.Count>=1024 ? Math.Min(6,Math.Max(1,Environment.ProcessorCount/2)) : 1;", "buildings.Count", "FirmBuildings", "buildings", "Building slots partitioned for loss accounting"),
    (W, "ConstructionSites", "for(int i=0;i<sites.Count;i++)", "sites.Count", "ConstructionSites", "sites", "Construction site rows entering review"),
    (W, "AiSchedule", "foreach(var job in plan.Jobs)Job(job.Nation,job.Desk,false);", "plan.Jobs.Count", "AiJobs", "jobs", "New desk jobs offered to scheduler including deferrals"),
    (M, "Investment", "for(int i=0;i<buildings.Count;i++)", "buildings.Count", "InvestmentBuildings", "buildings", "Buildings considered for owner grouping"),
    (M, "PopulationMonth", "var inputs = Inputs();", "G", "PopulationGroups", "groups", "State and profession slots for demography"),
    (M, "MigrationPlans", "var geography=Resolve(w,t,count);", "count", "MigrationStates", "states", "States entering migration planning"),
    (M, "MigrationPlans", "for(int i=0;i<effective.Length;i++)", "effective.Length", "TravelEdges", "edges", "Travel edges checked while resolving geography"),
    (M, "Research", "var old = (byte[])known.Clone();", "known.Length", "ResearchKnowledge", "bytes", "Knowledge array copied at month start"),
    (M, "Politics", "NativeDiplomacy.Run(w,reasons,scratch,weeks);", "count", "PoliticalNations", "nations", "Nation slots in political output synchronization"),

    (W, "Commands/NativeOrders", "w.Inbox.Clear();", "batch.Length", "OpeningOrders", "commands", "Commands copied for opening dispatch"),
    (W, "AiSchedule", 'if(w.LiveAccounts)a["deferred"].AddAnnotation(later);', "profileProcessed", "AiProcessed", "jobs", "Queued or new desk jobs completed through Job"),
    (W, "AiSchedule", 'if(w.LiveAccounts)a["deferred"].AddAnnotation(later);', "later.Count", "AiDeferred", "jobs", "Desk jobs carried into the next queue"),
    (W, "AiSchedule", 'if(w.LiveAccounts)a["deferred"].AddAnnotation(later);', "units", "AiUnits", "units", "Scheduler units charged including unclaimed and budget desks"),
    (W, "AiSchedule", 'if(w.LiveAccounts)a["deferred"].AddAnnotation(later);', "profileLookups - profileMisses", "AiDialHits", "hits", "Nation dial lookups served from the weekly cache"),
    (W, "AiSchedule", 'if(w.LiveAccounts)a["deferred"].AddAnnotation(later);', "profileMisses", "AiDialMisses", "misses", "Nation dial lookups requiring initialization"),
    (W, "Allocation", "work.Rows=rows;", "next", "SeparationLines", "rows", "Occupied employment lines prepared for separation"),
    (W, "Allocation", "solver.MatchRegions(qualifications,from);", "solver.buildings.Count", "MatchingPlants", "buildings", "Plants submitted for regional matching"),
    (W, "Allocation", "foreach(var plant in solver.buildings)", "profileTransfers", "LabourTransfers", "moves", "Regional labour transfer records applied"),
    (W, "Allocation", "foreach(var plant in solver.buildings)", "profileLines", "MatchingLines", "lines", "Job lines in the regional matching lists"),
    (W, "Clearing", "balances?.Flush();", "profileBuys", "GoodsBids", "orders", "Buy orders entering uniform goods clearing"),
    (W, "Clearing", "balances?.Flush();", "profileSells", "GoodsOffers", "orders", "Sell orders entering uniform goods clearing"),
    (W, "Clearing", "balances?.Flush();", "profileSettlements", "GoodsSettlements", "books", "Books submitted to SettleBook under the active clearing predicate"),
    (W, "Freight/FlatDispatch", "Carry(w,list,states);", "profileShipments", "DispatchedLots", "lots", "New shipments added to transit"),
    (W, "Freight", "if(remaining.Count!=lots.Count)", "lots.Count - remaining.Count", "DeliveredLots", "lots", "Lots removed from the transit array"),
    (W, "Freight", "cargo.RemoveRange(keep,cargo.Count-keep);", "cargo.Count - keep", "DeliveredCargo", "entries", "Delivered cargo removed from the live list"),
    (W, "Freight/PoolPlanner", "list.Chain(G);", "list.Count", "PlannedShipments", "shipments", "Shipment rows after planning, funding and space booking"),
    (W, "PoliticsGovernment", 'foreach(var r in result["rows"])', '((JArray)result["rows"]).Count', "GovernmentResults", "rows", "Government refresh results ready to apply"),
    (W, "Events", "if(due!=null)foreach(var t in due)", "due?.Count ?? 0", "DueTimers", "timers", "Timers selected for event dispatch"),
    (W, "Events", 'if(keep!=null)e["cards"]=keep;', "profileApplied", "AppliedCards", "cards", "Event cards resolved by choice or default"),
    (W, "Week", "if(journalOnly && deferJournal)", "reports.Count", "PendingReports", "reports", "Buffered reports remaining at settlement close"),
    (W, "./GoodsLedger", "opening = null;", "qty.Length + (long)(stock?.Length ?? 0)", "GoodsLedgerChecks", "cells", "Goods and input stock ownership comparisons"),
    (W, "./MoneyLedger", "for (int i=0;i<loans;i++)", "loans", "MoneyLedgerLoans", "entries", "Loan rows examined by money reconciliation"),
    (W, "./MoneyLedger", "for (int i=0;i<count;i++)", "count", "MoneyLedgerBonds", "entries", "Bond rows examined by money reconciliation"),
    (W, "./ShipmentLedger", "for (int i = 0; i < have.Length; i++)", "have.Length", "ShipmentLedgerChecks", "cells", "Shipment inventory cells checked"),
    (M, "Investment", "if(queue.Length<required)", "required", "InvestmentProposals", "proposals", "Building and switch candidates entering proposal ranking"),
    (W, "InvestmentCandidates", "if(!reuse)scan.StartHost(cells.Count,nt);", "reuse ? 1 : 0", "InvestmentHostReuse", "hits", "Host scans served from previously built bid rows"),
    (W, "InvestmentCandidates", "if(!reuse)scan.StartHost(cells.Count,nt);", "reuse ? 0 : 1", "InvestmentHostBuild", "misses", "Fresh host bid row scans"),
    (M, "MigrationPlans", "var matrix=MigrationPlans.LandWeeks(count,effective);", "1", "TravelRebuilds", "solves", "Travel matrix cache misses requiring a new solve"),
    (M, "MigrationPlans", "var travel=geography.Travel;", "1", "TravelLookups", "lookups", "Travel matrix lookups including rebuilds"),
    (M, "MigrationPlans", "return travel;", "exits.Domestic.Count", "MigrationProposals", "moves", "Domestic moves proposed before limits"),
    (M, "Population/MigrationPlans", "int best = -1, column = -1;", "count", "MigrationTargets", "visits", "Reachable destinations visited per positive mobility search before reform filters"),
    (W, "Allocation", "foreach(var plant in solver.buildings)", "profilePoach", "LabourWageChecks", "comparisons", "Same-profession wage comparisons before the sorted tail is skipped"),
    (W, "Allocation", "foreach(var plant in solver.buildings)", "profileSkilled", "LabourSkilledChecks", "visits", "Donor candidates examined for skilled moves"),
    (W, "PostingSettlement", 'int nations = p.T["nations"].Count;', "p.ProfileOutput", "PositiveOutputs", "rows", "Building and good pairs adding positive production to stock"),
    (W, "PostingSettlement", 'int nations = p.T["nations"].Count;', "p.ProfileReads-p.ProfileLoads", "ProducerHits", "hits", "Producer lookups served from prepared data before posting settlement"),
    (W, "PostingSettlement", 'int nations = p.T["nations"].Count;', "p.ProfileLoads", "ProducerLoads", "misses", "Producer lookups that initialized data before posting settlement"),
    (Y, "Politics", "Yearly(w,reasons,scratch);", "count", "AnnualPoliticalNations", "nations", "Nation slots at entry to year-end politics"),
    (Y, "PopulationMonth", 'year.CopyTo(Values(p["lastYear"]),0);', "year.Length", "AnnualPopulationValues", "values", "Population history values copied in January"),
]


# Aggregate on existing passes. Each line is inserted
# before the given statement. No worker writes to a shared probe variable.
LOCAL = [
    ("Posting", "readonly Producer[] producers;", "internal long ProfileOutput, ProfileReads, ProfileLoads;"),
    ("Posting", "if(!item.Ready)", "ProfileReads++;"),
    ("Posting", "item.Ready=true;", "ProfileLoads++;"),
    ("PostingSales", "p.Made[i] += made;", "p.ProfileOutput++;"),
    ("Labour/LabourMatching", "public readonly List<(int from,int to,double amount)> Moves=new List<(int,int,double)>();", "internal long ProfilePoach, ProfileSkilled;"),
    ("Labour/LabourMatching", "var demand=scratch.Demand;var free=s.Jobs??new double[count];var unmet=scratch.Unmet;", "long profileWages=0, profileCandidates=0;"),
    ("Labour/LabourMatching", "if(d.Plant.Wage*1.10>r.Plant.Wage) break;", "profileWages++;"),
    ("Labour/LabourMatching", "if(d.P==r.P || !working[d.P] || d.Staff<=Eps || d.Pay*1.10>r.Pay)continue;", "profileCandidates++;"),
    ("Labour/LabourMatching", "Allocate(s,demand,free,unmet,from,start);", "s.ProfilePoach=profileWages; s.ProfileSkilled=profileCandidates;"),
    ("AiSchedule", "var cache=new JObject[flags.Length];", "long profileLookups=0, profileMisses=0, profileProcessed=0;"),
    ("AiSchedule", "if(cache[n]!=null)return cache[n];", "profileLookups++;"),
    ("AiSchedule", 'var dial=(JObject)lead["dials"][Scalar.Integer(lead["index"][n])];', "profileMisses++;"),
    ("AiSchedule", "units+=key switch", "profileProcessed++;"),
    ("Allocation", "solver.MatchRegions(qualifications,from);", "long profileTransfers=0, profileLines=0, profilePoach=0, profileSkilled=0;"),
    ("Allocation", "lab[s]=region.CrewGot;", "profileTransfers+=region.Moves.Count; profileLines+=region.Lines.Count; profilePoach+=region.ProfilePoach; profileSkilled+=region.ProfileSkilled;"),
    ("Clearing", "for (int o = 0; o < order.Length; o++)", "long profileBuys=0, profileSells=0, profileSettlements=0;"),
    ("Clearing", "book.ClearUniform(grid.Base[i], curve, policies[slot], grid.Price[i], cap);", "profileBuys+=book.BuyCount; profileSells+=book.SellCount;"),
    ("Clearing", "if(book.BuyCount!=0)SettleBook(w, reasons, scratch, book, book.Price, c);", "if(book.BuyCount!=0)profileSettlements++;"),
    ("Freight/FlatDispatch", 'int week=Scalar.Integer(world["week"]);', "long profileShipments=0;"),
    ("Freight/FlatDispatch", "var lot=new ShipmentLedger.Shipment { Route=null,Nation=n,Good=g,Source=src,Destination=dst,", "profileShipments++;"),
    ("Events", "JArray keep=null;", "long profileApplied=0;"),
    ("Events", 'Apply(w,reasons,scratch,card,Scalar.Text(chosen?choice:ExpiryChoice(card,choices)),chosen?"choose":"default");', "profileApplied++;"),
]


# Older --source-unity checkouts use the original statements in LOCAL.
# Select exactly one spelling across versions. A conditional call and
# its counter must always use the same predicate.
LOCAL_ALTERNATES = {
    ("Clearing", "book.ClearUniform(grid.Base[i], curve, policies[slot], grid.Price[i], cap);"):
        ("book.ClearUniform(basePrices[i], curve, policies[slot], current[i], cap);",
         "profileBuys+=book.BuyCount; profileSells+=book.SellCount;"),
    ("Clearing", "if(book.BuyCount!=0)SettleBook(w, reasons, scratch, book, book.Price, c);"):
        ("if(book.SellerFill>0 && book.BuyerFill>0)SettleBook(w, reasons, scratch, book, book.Price, c);",
         "if(book.SellerFill>0 && book.BuyerFill>0)profileSettlements++;"),
    ("Events", 'Apply(w,reasons,scratch,card,Scalar.Text(chosen?choice:ExpiryChoice(card,choices)),chosen?"choose":"default");'):
        ('Apply(w,reasons,scratch,card,Scalar.Text(chosen?choice:choices?.First),chosen?"choose":"default");',
         "profileApplied++;"),
}


def source_path(file):
    return Path(file + ".cs") if "/" in file else Path("Native") / f"Native{file}.cs"


def inject(root: Path) -> dict:
    """Validate the complete probe set before modifying any staged source."""
    generated = root / "LedgerMetrics.cs"
    if generated.exists() or root.resolve() == Path(__file__).resolve().parents[1] / "Assets" / "Simulation":
        raise ValueError(f"Expected fresh staged simulation sources at {root}")
    files = {}
    metrics = {}

    def before(file, statement, code, alternate=None):
        path = root / source_path(file)
        if path not in files:
            files[path] = path.read_bytes().decode("utf-8").splitlines(keepends=True)
        lines = files[path]
        choices = {statement: code}
        if alternate:
            choices[alternate[0]] = alternate[1]
        hits = [i for i, line in enumerate(lines) if line.strip() in choices]
        if len(hits) != 1:
            raise ValueError(f"{path}: {statement} expected one unique anchor, found {len(hits)}")
        i = hits[0]
        statement = lines[i].strip()
        code = choices[statement]
        indent, newline = lines[i].split(statement)
        lines.insert(i, indent + code + " // LedgerProbe" + (newline or "\n"))

    for file, statement, code in LOCAL:
        before(file, statement, code, LOCAL_ALTERNATES.get((file, statement)))
    for cadence, file, statement, size, name, unit, description in PROBES:
        if name in metrics:
            raise ValueError(f"Duplicate workload metric {name}")
        counter = f"global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.{name}, "
        alternate = None
        if name == "FinanceLoans":
            alternate = ("for (int i=0;i<loans.Count;i++)", counter + "loans.Count);")
        before(file, statement, counter + size + ");", alternate)
        if name == "GovernmentResults":
            # The live single-nation shortcut bypasses the packet. Only a
            # computed score produces a row. Early exits and fallback do not.
            lines = files[root / source_path(file)]
            if any("RefreshLiveNation" in line for line in lines):
                before(file, 'w.Column<byte>(p["insurrection"])[n]=checked((byte)rebels);',
                       counter + "1);")
        metrics[name] = dict(description=description, unit=unit, cadence=cadence,
                             source=source_path(file).as_posix())
    for path, lines in files.items():
        path.write_bytes("".join(lines).encode("utf-8"))
    names = ",\n        ".join(metrics)
    generated.write_text("namespace LedgerProfiling\n{\n    public enum Metric\n    {\n        "
                         + names + "\n    }\n}\n", encoding="utf-8")
    return metrics
