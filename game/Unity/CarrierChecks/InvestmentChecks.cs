using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using Ledger.Simulation.Markets;
using Ledger.Simulation.Production;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // These partials are compiled only by CarrierChecks. The fixture can call
    // production scoring and ranking without widening the runtime API.
    public static partial class NativeServices
    {
        internal static JObject InvestmentChecks(string directory)
        {
            const string map="aurelith";
            using var file=File.OpenRead(Path.Combine(directory,map+".opening.gz"));
            using var reader=new StreamReader(new GZipStream(file,CompressionMode.Decompress));
            var w=new NativeWorld(new SaveEnvelope(reader.ReadToEnd()),NativeData.Load(directory,map));
            var tables=NativeData.Tables(w.Data);
            var recipes=Recipes.Shared(tables);
            var names=Names(tables);
            int width=names.Length;
            var owners=w.Column<int>(w.State["states"]["nation"]);
            int state=Array.FindIndex(owners,n=>n>=0),owner=owners[state];
            int wagon=state*width+recipes.ServiceIndex("haulage"),ship=state*width+recipes.ServiceIndex("shipping");
            var sv=w.State["services"];
            var columns=new ServiceColumns(w,sv);
            var reasons=new JArray();
            var report=new JObject();
            void Check(bool condition,string label)
            {
                if(!condition)throw new InvalidOperationException(label);
            }
            w.State["buildings"]=new JArray();
            w.State["legs"]["portUsed"]=w.AddColumn(new double[owners.Length]);
            w.State["legs"]["held"]=w.AddColumn(new double[owners.Length*4]);
            JArray Needs()=>NativeWorks.Freight(w,new JObject(),owner,new[]{state},recipes);

            double OutputPerLevel(string type,int service)=>recipes.ForBuilding(new JObject { ["type"]=type })
                .Outputs.First(o=>o.IsService && o.Index==service%width).PerCapacity;
            void Install(string type,int service,double amount)
            {
                if(amount<=0)return;
                ((JArray)w.State["buildings"]).Add(new JObject { ["state"]=state,["type"]=type,
                    ["capacity"]=amount/OutputPerLevel(type,service),["levels"]=1,["run"]=1,["moth"]=0 });
            }
            JArray Orders(JArray rows)=>(JArray)PublicWorks.Run(new JObject { ["mode"]="freight",
                ["step"]=3,["critical"]=.8,["rows"]=rows })["orders"];
            // A 100-unit positive-surplus order uses one unit of each carrier.
            // The two hard resources represent fully funded source and capital.
            void Journey(double wagons,double ships,double single,double joint)
            {
                w.State["buildings"]=new JArray();
                Install("wagonyard",wagon,wagons);
                Install("port",ship,ships);
                int count=columns.Price.Length;
                var capacity=new double[count+2];
                capacity[wagon]=wagons;capacity[ship]=ships;
                capacity[count]=100;capacity[count+1]=200;
                var bids=new List<FreightBundles.Bid> {
                    new FreightBundles.Bid(0,1,100,2,(wagon,1),(ship,1),(count,1),(count+1,2))
                };
                FreightBundles.Allocate(capacity,bids,false);
                var gaps=FreightBundles.Diagnose(capacity,bids,count,count);
                double q=bids[0].Filled;
                Check(q==Math.Min(wagons,ships),"journey capacity");
                Array.Clear(columns.Demand,0,count);
                var evidence=new FreightEvidence(w,sv,count);
                sv.AddAnnotation(evidence);
                sv["freightOpportunities"]=new JArray();
                void Settle(int cell,double offer)
                {
                    var book=new OrderBook();
                    book.Reset(state,cell%width,true);
                    if(offer>0)book.AddSell(Holder.Building,0,offer,sales:0);
                    if(q>0)book.AddBuy(Holder.Trader,0,q,10,BuyerClass.Trader);
                    book.ClearUniform(10,new PriceCurve(.2,4,true),default,bookedPrice:10);
                    columns.Base[cell]=10;
                    var schedule=evidence.Active[cell]=new FreightRates.Schedule(book,7,17.5);
                    if(q>0)schedule.Winners.Add((q,12));
                    Record(w,reasons,book,columns,cell,names[cell%width],book.Price,q);
                }
                Settle(wagon,wagons);
                Settle(ship,ships);
                ApplyFreightEvidence(w,gaps);
                var groups=(JArray)sv["freightOpportunities"];
                var view=CarrierNeeds.Opportunities(groups,count,names);
                Check(evidence.Single[wagon]==single && evidence.Single[ship]==0 &&
                    evidence.Joint[wagon]==joint && evidence.Joint[ship]==joint,"wrong capacity attribution");
                Check(columns.Demand[wagon]==q+single && columns.Demand[ship]==q,"joint gap entered standalone pressure");
                Check((double)view[wagon]["jointBudget"]==2*joint &&
                    groups.Sum(g=>(double)g["budget"])==2*(100-q),"duplicated willingness to pay");
                var needs=Needs();
                var orders=Orders(needs);
                // Compare the same installed base and sold units without joint demand.
                var jointBefore=sv["freightJoint"];
                sv["freightJoint"]=w.AddColumn(new double[count]);
                sv["freightOpportunities"]=new JArray();
                Check(JToken.DeepEquals(orders,Orders(Needs())),"joint opportunity changed public orders");
                sv["freightJoint"]=jointBefore;
                sv["freightOpportunities"]=groups;
                if(q+single==0)Check(orders.Count==0,"a joint opportunity automatically requested construction");
                if(single>0)Check(orders.Count==1 && (string)orders[0]["type"]=="wagonyard" &&
                    (double)orders[0]["size"]==3,"only the binding service should qualify");
                double Expanded(double h,double sea)
                {
                    var left=new double[count+2];
                    left[wagon]=wagons+h;left[ship]=sea;left[count]=100;left[count+1]=200;
                    var fresh=new List<FreightBundles.Bid> {
                        new FreightBundles.Bid(0,1,100,2,(wagon,1),(ship,1),(count,1),(count+1,2))
                    };
                    FreightBundles.Allocate(left,fresh,false);
                    return fresh[0].Filled;
                }
                foreach(double h in new[]{1d,10d,100d})
                    Check(Expanded(h,ships)-q==Math.Min(h,single),"expansion overstated complementary capacity");
                Check(Expanded(100,100)==100,"coordinated restoration failed");
                var next=w.Column<double>(sv["nextFreightPrice"]);
                if(single>0)Check(next[wagon]>10 && next[ship]<10,"carrier price direction");
                report[$"wagons{wagons}ships{ships}"]=new JObject {
                    ["delivered"]=q,["standalone"]=single,["joint"]=joint,
                    ["sharedJointBudget"]=2*joint,["orders"]=orders,["plusTenWagons"]=Expanded(10,ships),["nextRates"]=new JArray(next[wagon],next[ship])
                };
            }
            Journey(4,70,66,30);
            Journey(0,0,0,100);
            Journey(4,4,0,96);

            var yard=new JObject { ["state"]=state,["type"]="wagonyard",["levels"]=1,
                ["capacity"]=1d,["moth"]=0d,["run"]=1d,["inStock"]=new JObject() };
            var recipe=recipes.ForBuilding(yard);
            double per=recipe.Outputs.First(o=>o.IsService && o.Index==wagon%width).PerCapacity;
            var inputs=new ProductionInputs(w.State,tables,recipes,native:w);
            var starved=inputs.InputFactor(yard,recipe);
            Check(starved.shortages.Length>0 && starved.factor<1,"empty inputs must impair output");
            foreach(var input in recipe.Inputs)
                if(!input.IsService)yard["inStock"][tables["goods"][input.Index]["id"].ToString()]=input.PerCapacity;
            Check(inputs.InputFactor(yard,recipe).factor==1,"refilling inputs should restore capacity");
            Array.Clear(columns.Demand,0,columns.Demand.Length);
            columns.Demand[wagon]=per*.75;
            columns.Supply[wagon]=per*starved.factor;
            yard["inStock"]=new JObject();
            w.State["buildings"]=new JArray(yard);
            Check(!Needs().Any(x=>(string)x["type"]=="wagonyard"),"input shortage triggered redundant expansion");
            yard["run"]=0d;
            columns.Supply[wagon]=0;
            Check(!Needs().Any(x=>(string)x["type"]=="wagonyard"),"idle capacity triggered redundant expansion");
            // A retained closed building is distinct from a mothballed
            // level the private owner can reopen. Neither is new construction.
            w.FreightAudit=new NativeFreightAudit("restoration",Array.Empty<string>());
            yard["closed"]=true;
            int closedOrders=Orders(Needs()).Count;
            Check(closedOrders==0,"closed yard caused redundant construction");
            yard["closed"]=false;
            yard["mothballed"]=true;
            Check(Orders(Needs()).Count==0,"mothballed level caused redundant construction");
            var restoration=(JArray)w.FreightAudit.Result["carrierRestoration"];
            Check((double)restoration[0]["closed"]==per && (double)restoration[0]["reopenable"]==0 &&
                (double)restoration[1]["reopenable"]==per,"closed and reopenable levels conflated");
            columns.Demand[wagon]=per*2;
            var expansion=Orders(Needs()).Single();
            Check((double)expansion["size"]==2,"new levels must cover only demand beyond installed capacity");
            var real=(JArray)w.FreightAudit.Result["publicCarrierNeeds"];
            Check((double)real.Single()["additionalService"]==per,"restored levels counted as new deliveries");
            yard["capacity"]=0;
            columns.Demand[wagon]=per*.75;
            Check((double)Orders(Needs()).Single()["size"]==1,"retired yard counted as installed");
            columns.Demand[wagon]=0;
            w.State["buildings"]=new JArray();
            Install("port",ship,100);
            w.State["buildings"][0]["closed"]=true;
            w.Column<double>(w.State["legs"]["held"])[state*4+3]=1;
            var disabled=Orders(Needs()).Single();
            Check((string)disabled["type"]=="port" && (double)disabled["size"]==1 &&
                (bool)disabled["priority"],"a disabled port cannot satisfy access");
            report["restoration"]=new JObject { ["inputFactor"]=starved.factor,["restoredFactor"]=1,
                ["installed"]=per,["demand"]=per*.75,["newLevels"]=0,["closedOrders"]=closedOrders,
                ["reopenable"]=restoration[1]["reopenable"],["doubleDemandLevels"]=expansion["size"],
                ["disabledPort"]=disabled };

            JArray Policy(double demand,double used,double open)
            {
                return (JArray)CarrierNeeds.Run(new JObject {
                    ["states"]=new JArray { new JArray(state,demand,0,0,open,used,0) },
                    ["firms"]=new JArray { new JObject { ["type"]="wagonyard",["s"]=state,
                        ["capacity"]=1,["moth"]=0,["bloc"]=1,["scale"]=1 } }
                },tables)["needs"];
            }
            double threshold=per/1.2;
            Check(Policy(threshold-1e-6,0,0).Count==0 && Policy(threshold+1e-6,0,0).Count==1,
                "1.2 planning threshold");
            Check((double)Policy(2*per,0,0).Single()["size"]==2,"rounding to 1.2 demand");
            var access=Policy(0,1,0).Single();
            Check((string)access["type"]=="port" && (double)access["size"]==1 &&
                Policy(0,1,1).Count==0 && Policy(0,0,0).Count==0,"no-port access policy");
            report["planning"]=new JObject { ["target"]=1.2,["threshold"]=threshold,["missingPort"]=access };
            report["funding"]=NativeInvestment.CheckCarrierFunding();
            return report;
        }
    }

    public static partial class NativeInvestment
    {
        internal static JObject CheckCarrierFunding()
        {
            var banks=new[]{new PrivateQuotes.Bank { Id=0,Rate=.1,Fx=1,Room=100 }};
            var project=new PrivateQuotes.Project { Whole=true,Cost=100,Time=1,Employment=1,Room=1,Free=1,Exp=10 };
            PrivateQuotes.Quote Quote()=>PrivateQuotes.Calculate(project,banks,0,1);
            var low=Quote();
            project.Exp=22;
            var high=Quote();
            project.Free=0;
            var unstaffed=Quote();
            project.Free=1; project.Employment=.5;
            var under=Quote();
            project.Employment=1;project.Moth=true;
            var moth=Quote();
            if(low.Why!="below_hurdle" || high.Why!=null || high.Debt!=100 || unstaffed.Why!="no_staff" ||
                under.Why!="low_employment" || moth.Why!="mothballed")
                throw new Exception("Carrier eligibility, labour or hurdle");
            project.Moth=false;
            Proposal Candidate(string type,double expected)
            {
                var p=project;p.Exp=expected;
                var quote=PrivateQuotes.Calculate(p,Array.Empty<PrivateQuotes.Bank>(),100,1);
                var bid=new Bid { Type=type,Project=p,Return=quote.Return,Hurdle=quote.Hurdle };
                var proposal=new Proposal { Candidate=bid,Variation=1 };
                proposal.Value();
                return proposal;
            }
            var choices=new[]{Candidate("wagonyard",22),Candidate("mill",30)};
            RankBids(choices,new Proposal[1],0,choices.Length);
            var first=PrivateQuotes.Calculate(choices[0].Candidate.Project,Array.Empty<PrivateQuotes.Bank>(),100,1);
            var second=PrivateQuotes.Calculate(choices[1].Candidate.Project,Array.Empty<PrivateQuotes.Bank>(),100-first.Equity,1);
            if(choices[0].Candidate.Type!="mill" || first.Why!=null || second.Why!="owners_cash")
                throw new Exception("Higher-return alternative did not consume the only project budget");
            return new JObject { ["hurdle"]=high.Hurdle,["lowReturn"]=low.Return,["lowHold"]=low.Why,
                ["highReturn"]=high.Return,["loan"]=high.Debt,["unstaffed"]=unstaffed.Why,
                ["underemployed"]=under.Why,["mothballed"]=moth.Why,["winner"]=choices[0].Candidate.Type,
                ["remainingCash"]=100-first.Equity,["wagonHold"]=second.Why };
        }
    }
}
