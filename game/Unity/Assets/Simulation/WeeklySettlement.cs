using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class WeeklySettlement
    {
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,int[]> Orders =
            new System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,int[]>();

        // Stage order matches core/tick. Staggered AI still runs every week.
        public static string[] Stages(int week) => new GameDate(week).MonthEnd
            ? new[] { "labour","freight","clearing","households","finance","investment","population","politics","ai" }
            : new[] { "labour","freight","clearing","households","finance","investment","ai" };

        // One flag byte per building. Full capacity, no idling, and a previous
        // run of one need no additional data. No decimal conversion in transit.
        public static string Plan(string encoded)
        {
            var input = Convert.FromBase64String(encoded);
            using var stream = new MemoryStream(input, false);
            using var reader = new BinaryReader(stream);
            int count = reader.ReadInt32();
            if (count < 0 || count > input.Length - 4) throw new InvalidDataException("Invalid production grid");
            using var output = new MemoryStream(count);
            using var writer = new BinaryWriter(output);
            for (int i = 0; i < count; i++)
            {
                int flags = reader.ReadByte();
                bool closed = (flags & 1) != 0, plot = (flags & 2) != 0;
                double capacity = (flags & 4) != 0 ? reader.ReadDouble() : 1;
                double cap = (flags & 8) != 0 ? reader.ReadDouble() : 1;
                double moth = (flags & 16) != 0 ? reader.ReadDouble() : 0;
                double noted = (flags & 32) != 0 ? reader.ReadDouble() : 1;
                double run = ProductionPlan.PlannedRun(closed, plot, capacity, cap, moth);
                bool note = !closed && !plot && Math.Abs(run - noted) >= .05;
                int code = run == 1 ? 0 : run == 0 ? 1 : 2;
                writer.Write((byte)(code | (note ? (run < noted ? 4 : 8) : 0)));
                if (code == 2) writer.Write(run);
            }
            if (stream.Position != input.Length) throw new InvalidDataException("Extra production rows");
            return Convert.ToBase64String(output.ToArray());
        }

        public static string Production(string input, GameTables tables)
        {
            if (input == null) return null;
            var state = GameTables.ReadJson(input);
            var result = new JObject();
            if ((int)state["week"] == 0)
            {
                ServiceBases.Initialize(state, tables);
                result["services"] = state["services"];
            }
            else
            {
                var rng = state["rng"];
                var random = new RandomStreams((string)rng["seed"],
                    rng["streams"].ToObject<System.Collections.Generic.Dictionary<string,uint[]>>());
                var reasons = new JArray();
                Harvest.Run(state,random,tables,reasons);
                result["harvest"] = state["harvest"];
                result["events"] = state["events"];
                result["alerts"] = state["alerts"];
                result["conf"] = state["banks"]?["conf"];
                result["output"] = state["mods"]?["output"];
                result["streams"] = JObject.FromObject(random.Capture());
                result["reasons"] = reasons;
            }
            return Encode(result);
        }

        static string Encode(JObject result)
        {
            using var buffer = new StringWriter(System.Globalization.CultureInfo.InvariantCulture);
            using var writer = new SaveWriter(buffer);
            result.WriteTo(writer);
            return buffer.ToString();
        }

        public static System.Collections.Generic.IEnumerable<JObject> Days(int week, string sizes, GameTables tables, Func<object,JObject> send, bool allowPause)
        {
            var opened = send(new { action = "prepare", week, day = 6, sizes, allowPause });
            while (opened["phase"] is JValue order && order.Type == JTokenType.String)
            {
                string phase = (string)order;
                var answer = phase=="weeklyMood" ? WeeklyMood.Run((JObject)opened["packet"]) : OpeningOrders.Run(phase,opened["packet"],tables);
                opened = send(new { action = "order", week, phase, result = answer });
            }
            if ((int)opened["week"] != week) throw new InvalidDataException("Week mismatch");
            var ledger = new WeeklyLedger(opened["ledger"],tables,week);
            opened.Remove("ledger");
            var production = Production((string)opened["production"],tables);
            var runs = Plan((string)opened["buildings"]);
            var offers = opened["relay"] is JObject relay ? RelayOffers.Run(OfferPacket.Build(relay,tables)) : null;
            var result = send(new { action = "settle", week, runs, production, offers,
                order = Orders.GetValue(tables, MarketOrder.ClearingOrder), stages = Stages(week) });
            JObject Packet(string stage)
            {
                if ((string)result["phase"] != stage) throw new InvalidDataException("Expected settlement phase " + stage);
                return result["packet"] is JObject obj ? obj : GameTables.ReadJson((string)result["packet"]);
            }
            void Resume(string phase, object value)
            {
                result = send(new { action = "settle", week, phase, result = value });
            }
            bool month = new GameDate(week).MonthEnd;
            Resume("weeklyBuildings",WeeklyBuildings.Run(Packet("weeklyBuildings")));
            var staffing = new LabourDemand(Packet("staffing"));
            Resume("staffing",staffing.Result);
            Resume("signals",LabourSignals.Compute(Packet("signals")));
            Resume("expectations",LabourExpectations.Compute(Packet("expectations"),tables));
            var decisions = DecisionTransfer.Decode(Packet("decisions"));
            staffing.SupplyStaff((JArray)decisions["rows"]);
            Resume("decisions",Encode(DecisionTransfer.Encode(LabourDecisions.Decide(decisions,staffing.NationMean))));
            Resume("separation",LabourSeparation.Separate(Packet("separation")));
            Resume("matching",LabourMatching.Match(Packet("matching")));
            Resume("plots",LabourPlots.Settle(Packet("plots")));
            Resume("groups",LabourGroups.Settle(Packet("groups")));
            Resume("payments",LabourPayments.Pay(Packet("payments")));
            Resume("wages",LabourWages.Derive(Packet("wages")));
            if ((string)result["phase"] == "tariffs") Resume("tariffs",Tariffs.Expire(Packet("tariffs"),tables));
            if ((string)result["phase"] == "overseas") Resume("overseas",Overseas.Weekly(Packet("overseas"),tables));
            Resume("transit",Transit.Run(Packet("transit"),tables));
            Resume("inventory",Inventory.Compute(Packet("inventory"),tables));
            if ((string)result["phase"] == "reviewOffers") Resume("reviewOffers",ReviewOffers.Run(Packet("reviewOffers"),tables));
            if (!month) {
                if ((string)result["label"] != "routes") throw new InvalidDataException("Expected routes boundary");
                yield return result;
                Resume("day",null);
            }
            Resume("blocks",RouteBlocks.Check(Packet("blocks"),tables));
            Resume("shipments",RouteDemand.Shipments(Packet("shipments")));
            if (month) {
                if ((string)result["label"] != "shipments") throw new InvalidDataException("Expected shipments boundary");
                yield return result;
                Resume("day",null);
            }
            if ((string)result["phase"] == "reprice") Resume("reprice",Repricing.Run(Packet("reprice"),tables));
            Resume("routeDemand",RouteDemand.Plan(Packet("routeDemand"),tables));
            Resume("imports",ImportNeeds.Plan(Packet("imports"),tables));
            if (!month) {
                if ((string)result["label"] != "needs") throw new InvalidDataException("Expected needs boundary");
                yield return result;
                Resume("day",null);
            }
            Resume("flows",FlowPlanning.Plan(Packet("flows"),tables));
            Resume("capacity",FreightCapacity.Allocate(Packet("capacity")));
            if ((string)result["phase"] == "reprice") Resume("reprice",Repricing.Run(Packet("reprice"),tables));
            Resume("cash",TradeCash.Allocate(Packet("cash"),tables));
            Resume("routeOrders",RouteOrders.Apply(Packet("routeOrders")));
            if (new GameDate(week).MonthEnd) Resume("floors",FreightFloors.Compute(Packet("floors"),tables));
            {
                if ((string)result["label"] != "freight") throw new InvalidDataException("Expected freight boundary");
                yield return result;
                Resume("day",null);
            }
            void ProcessQueue()
            {
                while((string)result["phase"]=="queuedBuilds")
                    Resume("queuedBuilds",QueuedBuilds.Run(Packet("queuedBuilds")));
            }
            ProcessQueue();
            var budgets = HouseholdBudget.Run(Packet("budgets"),tables);
            Resume("budgets",budgets);
            foreach (var boundary in month ? new[]{"goods"} : new[]{"first markets","goods"})
            {
                while ((string)result["phase"] == "goodsBooks") Resume("goodsBooks",Markets.GoodsBooks.Run(Packet("goodsBooks")));
                if ((string)result["label"] != boundary) throw new InvalidDataException("Expected "+boundary+" boundary");
                yield return result;
                Resume("day",null);
            }
            Resume("spoil",StockSpoilage.Run(Packet("spoil"),tables));
            Resume("traderSpoil",TraderSettlement.Spoil(Packet("traderSpoil"),tables));
            while ((string)result["phase"] == "serviceClearing")
                Resume("serviceClearing",ServiceClearing.Run(Packet("serviceClearing")));
            Resume("dispatch",Dispatch.Run(Packet("dispatch"),tables));
            var closing = Packet("traderSettlement");
            var balances = TraderSettlement.Settle((JObject)closing["trade"],tables);
            var overdrawn = new JArray();
            if (closing["treasury"] is JArray treasury)
                for (int n = 0; n < treasury.Count; n++)
                    if ((double)treasury[n] < 0) overdrawn.Add(n);
            Resume("traderSettlement",new { balances, overdrawn });
            if (!month) {
                if ((string)result["label"] != "clearing") throw new InvalidDataException("Expected clearing boundary");
                yield return result;
                Resume("day",null);
            }
            var outcome = Packet("householdOutcome");
            if (outcome["mask"] != null) outcome["curves"] = budgets["curves"];
            Resume("householdOutcome",HouseholdOutcome.Run(outcome,tables));
            if ((string)result["phase"] == "householdMix") Resume("householdMix",HouseholdMix.Run(Packet("householdMix"),tables));
            Resume("labourRecords",LabourRecords.Run(Packet("labourRecords"),tables));
            if ((string)result["phase"] == "weeklyPop") Resume("weeklyPop",WeeklyPopulation.Run(Packet("weeklyPop"),tables));
            Resume("servants",Servants.Run(Packet("servants"),tables));
            if ((string)result["phase"] == "bullion")
            {
                Resume("bullion",Bullion.Run(Packet("bullion"),tables));
                Resume("currency",Currency.Close(Packet("currency")));
                Resume("centralBank",CentralBank.Run(Packet("centralBank"),tables));
                while ((string)result["phase"] == "loanService")
                    Resume("loanService",LoanService.Run(Packet("loanService")));
                if ((string)result["phase"] == "taxes")
                {
                    Resume("taxes",TaxCollection.Run(Packet("taxes"),tables));
                    Resume("budgetLines",BudgetLines.Run(Packet("budgetLines"),tables));
                }
                Resume("bonds",Bonds.Run(Packet("bonds"),tables));
                if ((string)result["phase"] == "bondMonth") Resume("bondMonth",Bonds.Month(Packet("bondMonth"),tables));
                while ((string)result["phase"] == "firms")
                    Resume("firms",Firms.Run(Packet("firms"),tables));
                Resume("bankRuns",BankRuns.Run(Packet("bankRuns")));
                if (new GameDate(week).MonthEnd) Resume("bankMonth",BankMonth.Run(Packet("bankMonth"),tables));
            }
            while ((string)result["phase"] == "returns") Resume("returns",Returns.Run(Packet("returns"),tables));
            void PlanOwners()
            {
                while (true)
                {
                    if ((string)result["phase"] == "ownerPlanning")
                        Resume("ownerPlanning",OwnerPlanning.Run(Packet("ownerPlanning")));
                    else if ((string)result["phase"] == "hostCapacity")
                        Resume("hostCapacity",HostCapacity.Run(Packet("hostCapacity")));
                    else if ((string)result["phase"] == "siteCapacity")
                        Resume("siteCapacity",SiteCapacity.Run(Packet("siteCapacity")));
                    else if ((string)result["phase"] == "placementLimits")
                        Resume("placementLimits",PlacementLimits.Run(Packet("placementLimits")));
                    else if ((string)result["phase"] == "reopenLevels")
                        Resume("reopenLevels",ReopenLevels.Run(Packet("reopenLevels")));
                    else if ((string)result["phase"] == "switchCandidates")
                        Resume("switchCandidates",SwitchCandidates.Run(Packet("switchCandidates")));
                    else if ((string)result["phase"] == "switchFunding")
                        Resume("switchFunding",SwitchFunding.Run(Packet("switchFunding")));
                    else if ((string)result["phase"] == "privateQuotes")
                        Resume("privateQuotes",PrivateQuotes.Run(Packet("privateQuotes")));
                    else break;
                }
            }
            PlanOwners();
            if ((string)result["phase"] == "sites") Resume("sites",Sites.Run(Packet("sites"),tables));
            ProcessQueue();
            PlanOwners();
            if (month) {
                if ((string)result["label"] != "early investment") throw new InvalidDataException("Expected early investment boundary");
                yield return result;
                Resume("day",null);
                PlanOwners();
                if ((string)result["label"] != "investment") throw new InvalidDataException("Expected investment boundary");
                yield return result;
                Resume("day",null);
            }
            PlanOwners();
            if ((string)result["phase"] == "autoBuild")
            {
                var autoBuild=new AutoBuild();
                while ((string)result["phase"] == "autoBuild")
                    Resume("autoBuild",autoBuild.Run(Packet("autoBuild")));
            }
            if ((string)result["phase"] == "returns") Resume("returns",Returns.Run(Packet("returns"),tables));
            PlanOwners();
            while ((string)result["phase"] is string progress &&
                (progress=="weeklyProgress" || progress=="publicServices" || progress=="commission" ||
                 progress=="eventTriggers" || progress=="weeklyPaths" || progress=="campaignVerdict" || progress=="timedOrder"))
            {
                var packet=Packet(progress);
                if(progress=="timedOrder")
                    Resume(progress,OpeningOrders.Run((string)packet["phase"],packet["packet"],tables));
                else Resume(progress,ProgressStage.Run(progress,packet,tables));
            }
            if ((string)result["phase"] == "innovation") Resume("innovation",Innovation.Run(Packet("innovation"),tables));
            if (month) {
                if ((string)result["phase"] == "populationInputs")
                {
                    Resume("populationInputs",PopulationInputs.Run(Packet("populationInputs"),tables));
                    Resume("city",City.Run(Packet("city"),tables));
                    if ((string)result["phase"] == "disease") Resume("disease",Disease.Run(Packet("disease")));
                    if ((string)result["phase"] == "vital") Resume("vital",Vital.Run(Packet("vital")));
                    if ((string)result["phase"] == "professions") Resume("professions",Professions.Run(Packet("professions"),tables));
                    Resume("migrationPlans",MigrationPlans.Run(Packet("migrationPlans"),tables));
                    Resume("emigration",Emigration.Run(Packet("emigration")));
                    Resume("migrationLimits",MigrationLimits.Run(Packet("migrationLimits")));
                    if ((string)result["phase"] == "distress")
                    {
                        Resume("distress",Distress.Run(Packet("distress")));
                        Resume("immigration",Immigration.Run(Packet("immigration"),tables));
                    }
                    Resume("populationTotals",PopulationTotals.Run(Packet("populationTotals")));
                }
                if ((string)result["label"] != "population") throw new InvalidDataException("Expected population boundary");
                yield return result;
                Resume("day",null);
                Resume("tradeMonth",TradeMonth.Run(Packet("tradeMonth")));
                if ((string)result["phase"] == "researchBegin")
                {
                    Resume("researchBegin",ResearchPoints.Begin(Packet("researchBegin")));
                    if ((string)result["phase"] == "licences") Resume("licences",Licences.Orders(Packet("licences"),tables));
                    if ((string)result["phase"] == "royalties") Resume("royalties",Licences.Royalties(Packet("royalties")));
                    Resume("experience",Experience.Run(Packet("experience"),tables));
                    Resume("monthlySources",Innovation.Run(Packet("monthlySources"),tables));
                    Resume("researchCosts",ResearchCosts.Run(Packet("researchCosts"),tables));
                    Resume("researchSpend",ResearchPoints.Spend(Packet("researchSpend"),tables));
                    Resume("researchCosts",ResearchCosts.Run(Packet("researchCosts"),tables));
                }
                while ((string)result["phase"] is "diplomaticMonth" or "embassies")
                {
                    string phase=(string)result["phase"];
                    var packet=Packet(phase);
                    Resume(phase,phase=="embassies"?Embassies.Run(packet,tables):DiplomaticMonth.Run(packet,tables));
                }
                while ((string)result["phase"] == "blocMonth")
                    Resume("blocMonth",BlocMonth.Run(Packet("blocMonth")));
                if ((string)result["phase"] == "powerRanks")
                {
                    Resume("powerRanks",PowerRanks.Run(Packet("powerRanks"),tables));
                    if ((string)result["phase"] == "groupLeaders") Resume("groupLeaders",GroupLeaders.Run(Packet("groupLeaders")));
                    var clout = new Clout();
                    Resume("clout",clout.Count(Packet("clout"),tables));
                    Resume("cloutShares",clout.Shares(Packet("cloutShares")));
                    while ((string)result["phase"] == "methodGates")
                        Resume("methodGates",MethodGates.Run(Packet("methodGates")));
                    if ((string)result["phase"] == "annualHistory") Resume("annualHistory",PoliticalHistory.Run(Packet("annualHistory")));
                    if ((string)result["phase"] == "groupLeaders") Resume("groupLeaders",GroupLeaders.Run(Packet("groupLeaders")));
                    if ((string)result["phase"] == "governmentRefresh")
                        Resume("governmentRefresh",GovernmentRefresh.Run(Packet("governmentRefresh")));
                    Resume("bread",Bread.Flags(Packet("bread")));
                    Resume("politicalWindows",PoliticalWindows.Run(Packet("politicalWindows")));
                    Resume("approval",Approval.Run(Packet("approval")));
                    Resume("demands",Demands.Run(Packet("demands"),tables));
                    while ((string)result["phase"] == "defiance")
                        Resume("defiance",Defiance.Run(Packet("defiance"),tables));
                    Resume("politicalEffects",PoliticalEffects.Run(Packet("politicalEffects")));
                    var movements=new PoliticalMovements();
                    while ((string)result["phase"] == "politicalMovements")
                        Resume("politicalMovements",movements.Run(Packet("politicalMovements")));
                    Resume("lawEffects",LawEffects.Run(Packet("lawEffects")));
                    Resume("unrest",Bread.Unrest(Packet("unrest")));
                    while ((string)result["phase"] is "lawCampaigns" or "revolutions" or "impositions" or "politicalEvents")
                    {
                        string phase=(string)result["phase"];
                        var packet=Packet(phase);
                        Resume(phase,phase switch {
                            "politicalEvents"=>PoliticalEvents.Run(packet),
                            "impositions"=>Impositions.Run(packet),
                            "revolutions"=>Revolutions.Run(packet),
                            _=>LawCampaigns.Run(packet)
                        });
                    }
                    Resume("lawEffects",LawEffects.Run(Packet("lawEffects")));
                    Resume("politicalHistory",PoliticalHistory.Run(Packet("politicalHistory")));
                }
            }
            if ((string)result["phase"] == "leadership")
            {
                Resume("leadership",Leadership.Run(Packet("leadership"),tables));
                Resume("deskRecords",DeskRecords.Run(Packet("deskRecords"),tables));
                Resume("deskCalendar",DeskCalendar.Run(Packet("deskCalendar")));
                while (result["phase"] is JValue token && token.Type==JTokenType.String && (string)token!="ledgerClose")
                {
                    string phase=(string)token;
                    var packet=Packet(phase);
                    var reply=phase switch
                    {
                        "treasuryDesk" => TreasuryDesk.Run(packet),
                        "centralDesk" => CentralDesk.Run(packet),
                        "tradeDesk" => TradeDesk.Run(packet,tables),
                        "crisisDesk" => CrisisDesk.Run(packet),
                        "worksDesk" => WorksDesk.Run(packet),
                        "yearDesk" => YearDesk.Run(packet),
                        "worksOrders" => WorksOrderWire.Run(packet),
                        "constructionNeed" => ConstructionNeed.Run(packet,tables),
                        "carrierNeeds" => CarrierNeeds.Run(packet,tables),
                        "budgetDesk" => BudgetDesk.Run(packet),
                        "publicWorks" => PublicWorks.Run(packet),
                        "blocDesk" => BlocDesk.Run(packet),
                        "civicDesk" => CivicDesk.Run(packet),
                        _ => throw new InvalidDataException("Unexpected AI phase "+phase)
                    };
                    Resume(phase,reply);
                }
            }
            Resume("ledgerClose",ledger.Report(Packet("ledgerClose")));
            if ((string)result["phase"] == "governmentRefresh")
                Resume("governmentRefresh",GovernmentRefresh.Run(Packet("governmentRefresh")));
            if ((string)result["phase"] == "weeklyMood")
                Resume("weeklyMood",WeeklyMood.Run(Packet("weeklyMood")));
            if ((int)result["week"] != week + 1) throw new InvalidDataException("Clock and settlement diverged");
            yield return result;
        }
    }
}
