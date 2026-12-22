"""Registry of the checked-in workload counters in the native simulation.

The counters themselves are lines in the simulation sources and compile out without
LEDGER_PROFILE. check() verifies that the sources and this registry agree. A checkout
from before the counters were checked in cannot be profiled with these tools: use the
profiler from the same revision, which patched those sources while staging.
"""
from pathlib import Path
import re

# Keep labels explicit about inputs vs completed work (especially deferred AI).
W, M, Y = "weekly", "monthly", "annual"
METRICS = [
    (W, "Production", "ProductionBuildings", "buildings", "Building slots entering production planning"),
    (W, "LabourDecisions", "LabourBuildings", "buildings", "Buildings checked for active staffing"),
    (W, "LabourDecisions", "LabourDecisions", "rows", "Active staffing inputs sent to signals"),
    (W, "Freight", "TransitLots", "lots", "Lots inspected for delivery"),
    (W, "Freight", "TransitCargo", "entries", "Cargo entries inspected for delivery"),
    (W, "Freight/PoolPlanner", "PriorShipments", "shipments", "Shipment rows kept from the previous week at planning start"),
    (M, "Services", "ActiveServices", "services", "Running services selected for costing"),
    (W, "HouseholdsBudgets", "BudgetGroups", "groups", "State and profession slots in household budgeting"),
    (W, "Clearing", "GoodsBooks", "books", "State and good pairs scheduled for clearing"),
    (W, "Wages", "WageGroups", "groups", "Household cash slots entering employment lookup"),
    (W, "FinanceWeekly", "FinanceLoans", "loans", "Loan book size at start of servicing"),
    (W, "Firms", "FirmBuildings", "buildings", "Building slots partitioned for loss accounting"),
    (W, "ConstructionSites", "ConstructionSites", "sites", "Construction site rows entering review"),
    (W, "AiSchedule", "AiJobs", "jobs", "New desk jobs offered to scheduler including deferrals"),
    (M, "Investment", "InvestmentBuildings", "buildings", "Buildings considered for owner grouping"),
    (M, "PopulationMonth", "PopulationGroups", "groups", "State and profession slots for demography"),
    (M, "MigrationPlans", "MigrationStates", "states", "States entering migration planning"),
    (M, "MigrationPlans", "TravelEdges", "edges", "Travel edges checked while resolving geography"),
    (M, "Research", "ResearchKnowledge", "bytes", "Knowledge array copied at month start"),
    (M, "Politics", "PoliticalNations", "nations", "Nation slots in political output synchronization"),

    (W, "Commands/NativeOrders", "OpeningOrders", "commands", "Commands copied for opening dispatch"),
    (W, "AiSchedule", "AiProcessed", "jobs", "Queued or new desk jobs completed through Job"),
    (W, "AiSchedule", "AiDeferred", "jobs", "Desk jobs carried into the next queue"),
    (W, "AiSchedule", "AiUnits", "units", "Scheduler units charged including unclaimed and budget desks"),
    (W, "AiSchedule", "AiDialHits", "hits", "Nation dial lookups served from the weekly cache"),
    (W, "AiSchedule", "AiDialMisses", "misses", "Nation dial lookups requiring initialization"),
    (W, "Allocation", "SeparationLines", "rows", "Occupied employment lines prepared for separation"),
    (W, "Allocation", "MatchingPlants", "buildings", "Plants submitted for regional matching"),
    (W, "Allocation", "LabourTransfers", "moves", "Regional labour transfer records applied"),
    (W, "Allocation", "MatchingLines", "lines", "Job lines in the regional matching lists"),
    (W, "Clearing", "GoodsBids", "orders", "Buy orders entering uniform goods clearing"),
    (W, "Clearing", "GoodsOffers", "orders", "Sell orders entering uniform goods clearing"),
    (W, "Clearing", "GoodsSettlements", "books", "Books submitted to SettleBook under the active clearing predicate"),
    (W, "Freight/FlatDispatch", "DispatchedLots", "lots", "New shipments added to transit"),
    (W, "Freight", "DeliveredLots", "lots", "Lots removed from the transit array"),
    (W, "Freight", "DeliveredCargo", "entries", "Delivered cargo removed from the live list"),
    (W, "Freight/PoolPlanner", "PlannedShipments", "shipments", "Shipment rows after planning, funding and space booking"),
    (W, "PoliticsGovernment", "GovernmentResults", "rows", "Government refresh results ready to apply"),
    (W, "Events", "DueTimers", "timers", "Timers selected for event dispatch"),
    (W, "Events", "AppliedCards", "cards", "Event cards resolved by choice or default"),
    (W, "Week", "PendingReports", "reports", "Buffered reports remaining at settlement close"),
    (W, "./GoodsLedger", "GoodsLedgerChecks", "cells", "Goods and input stock ownership comparisons"),
    (W, "./MoneyLedger", "MoneyLedgerLoans", "entries", "Loan rows examined by money reconciliation"),
    (W, "./MoneyLedger", "MoneyLedgerBonds", "entries", "Bond rows examined by money reconciliation"),
    (W, "./ShipmentLedger", "ShipmentLedgerChecks", "cells", "Shipment inventory cells checked"),
    (M, "Investment", "InvestmentProposals", "proposals", "Building and switch candidates entering proposal ranking"),
    (W, "InvestmentCandidates", "InvestmentHostReuse", "hits", "Host scans served from previously built bid rows"),
    (W, "InvestmentCandidates", "InvestmentHostBuild", "misses", "Fresh host bid row scans"),
    (M, "MigrationPlans", "TravelRebuilds", "solves", "Travel matrix cache misses requiring a new solve"),
    (M, "MigrationPlans", "TravelLookups", "lookups", "Travel matrix lookups including rebuilds"),
    (M, "MigrationPlans", "MigrationProposals", "moves", "Domestic moves proposed before limits"),
    (M, "Population/MigrationPlans", "MigrationTargets", "visits", "Reachable destinations visited per positive mobility search before reform filters"),
    (W, "Allocation", "LabourWageChecks", "comparisons", "Same-profession wage comparisons before the sorted tail is skipped"),
    (W, "Allocation", "LabourSkilledChecks", "visits", "Donor candidates examined for skilled moves"),
    (W, "PostingSettlement", "PositiveOutputs", "rows", "Building and good pairs adding positive production to stock"),
    (W, "PostingSettlement", "ProducerHits", "hits", "Producer lookups served from prepared data before posting settlement"),
    (W, "PostingSettlement", "ProducerLoads", "misses", "Producer lookups that initialized data before posting settlement"),
    (Y, "Politics", "AnnualPoliticalNations", "nations", "Nation slots at entry to year-end politics"),
    (Y, "PopulationMonth", "AnnualPopulationValues", "values", "Population history values copied in January"),
]


def source_path(file):
    return Path(file + ".cs") if "/" in file else Path("Native") / f"Native{file}.cs"


def check(root: Path) -> dict:
    """Verify the enum and every counter call, then describe the metrics."""
    enum = (root / "LedgerMetrics.cs").read_text(encoding="utf-8-sig")
    body = re.search(r"enum Metric\s*\{([^}]*)\}", enum)
    declared = re.findall(r"\w+", body[1]) if body else []
    names = [row[2] for row in METRICS]
    if declared != names:
        raise ValueError(f"{root / 'LedgerMetrics.cs'}: Metric does not match the workload registry")
    metrics = {}
    for cadence, file, name, unit, description in METRICS:
        path = root / source_path(file)
        if not re.search(rf"Counter\.Add\([\w.:]*Metric\.{name},", path.read_text(encoding="utf-8-sig")):
            raise ValueError(f"{path}: missing Counter.Add for {name}")
        metrics[name] = dict(description=description, unit=unit, cadence=cadence,
                             source=source_path(file).as_posix())
    return metrics
