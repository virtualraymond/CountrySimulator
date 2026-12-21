using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Keep weekly storage extensions alongside the live simulation so file
    // readers and small standalone kernels can link the base world alone.
    public sealed partial class NativeWorld
    {
        internal NativePaths.RouteStorage RouteBuffers,ForecastBuffers;
        internal NativeFreightAudit FreightAudit;
        // Explicit experimental harness option. Never serialized in campaigns.
        internal bool TestCoordinatedFreight;
        internal NativeClearing.Workspace ClearingBuffers;
        internal HouseholdBudget.Workspace BudgetBuffers;
        internal LabourMatching.Workspace Matching;
        internal NativeLabour.Staffing StaffingBuffers;
        internal NativePopulation.MonthBuffers Demography;
        internal NativeInvestment.DemandPool InvestmentBuffers;
        internal WeeklyProgress.Workspace ProgressBuffers;
        internal Experience.Workspace ExperienceBuffers;
        internal ReportEvent.Buffer Reports;
        // Imported lots remain first with their original save fields. New
        // shipments have a fixed schema and stay typed until capture.
        internal List<ShipmentLedger.Shipment> Dispatched;
        internal NativeMigration.OriginBook Origins;
        // Once all panel readers have consumed weekly work, cached marker
        // references must not keep their parent containers and annotations alive.
        // State markers still resolve via the persistent column id table.
        public void ReleaseWeekHandles() => handles.Clear();

        public void EnableAccountRows()
        {
            LiveAccounts=true;
            BuildingMetrics.Enable(State["buildings"]);
        }
        partial void ForkCampaign(NativeWorld source)
        {
            TestCoordinatedFreight=source?.TestCoordinatedFreight??false;
            Origins=source?.Origins?.Fork();
            if(source?.Dispatched!=null)Dispatched=new List<ShipmentLedger.Shipment>(source.Dispatched);
            if(source?.LiveAccounts==true)
            {
                LiveAccounts=true;
                if(source.State["ai"]?["deferred"]?.Annotation<NativeAi.JobQueue>() is NativeAi.JobQueue queue)
                {
                    var marker=State["ai"]["deferred"];
                    marker.RemoveAnnotations<NativeAi.JobQueue>();
                    marker.AddAnnotation(queue);
                }
                if(State["politics"]?["cloutDetail"] is JArray detail)
                {
                    detail.RemoveAnnotations<Clout.Breakdown>();
                    if(source.State["politics"]?["cloutDetail"]?.Annotation<Clout.Breakdown>() is Clout.Breakdown breakdown)
                        detail.AddAnnotation(breakdown);
                }
                WeeklyAccount.Fork(source.State["buildings"],State["buildings"]);
                if(source.State["politics"]?["ideology"] is JArray previous)
                    for(int i=0;i<previous.Count;i++)
                    {
                        var marker=State["politics"]["ideology"][i];
                        marker.RemoveAnnotations<GovernmentRefresh.Positions>();
                        if(previous[i].Annotation<GovernmentRefresh.Positions>() is GovernmentRefresh.Positions rows)
                            marker.AddAnnotation(rows);
                    }
            }
        }

        partial void ExportCampaign(JObject copy)
        {
            if(LiveAccounts && State["buildings"] is JArray buildings)
                for(int i=0;i<buildings.Count;i++)
                {
                    var building=(JObject)copy["state"]["buildings"][i];
                    BuildingMetrics.Restore(buildings[i],building);
                    NativeFirms.SoleOwner.Restore(buildings[i],building);
                    Shelf.Restore(buildings[i],building);
                    if(Employment.Data(buildings[i]["emp"])!=null)building["emp"]=Employment.View(buildings[i]["emp"]);
                    var marker=buildings[i]["acct"];
                    if(marker?.Annotation<WeeklyAccount>()!=null)
                        copy["state"]["buildings"][i]["acct"]=WeeklyAccount.View(marker);
                }
            var politics=State["politics"] as JObject;
            if(LiveAccounts && politics?["ideology"] is JArray positions)
                for(int i=0;i<positions.Count;i++)
                    if(positions[i].Annotation<GovernmentRefresh.Positions>() is GovernmentRefresh.Positions rows)
                        copy["state"]["politics"]["ideology"][i]=rows.Export(Data["laws"]["rows"]);
            if((State["ai"] as JObject)?["deferred"]?.Annotation<NativeAi.JobQueue>() is NativeAi.JobQueue queue)
                copy["state"]["ai"]["deferred"]=queue.Export();
            if(politics?["cloutDetail"]?.Annotation<Clout.Breakdown>() is Clout.Breakdown breakdown)
                copy["state"]["politics"]["cloutDetail"]=breakdown.Export();
            if(Dispatched!=null)
            {
                var lots=(JArray)copy["state"]["trade"]["lots"];
                foreach(var lot in Dispatched)lots.Add(lot.Export());
            }
            // A typed workspace exists at opening even before the first move.
            // Preserve the distinction between absent and cleared monthly data.
            if(Origins!=null && (politics?["origins"]!=null ||
                Array.Exists(Origins.Rows,row=>row!=null)))
                copy["state"]["politics"]["origins"]=Origins.Export();
        }
    }

    public sealed partial class Transactions
    {
        NativeClearing.Workspace clearing;
        HouseholdBudget.Workspace budget;
        LabourMatching.Workspace matching;
        NativeLabour.Staffing staffing;
        NativePopulation.MonthBuffers demography;
        NativeInvestment.DemandPool investments;
        WeeklyProgress.Workspace progressBuffers;
        Experience.Workspace experienceBuffers;
        ReportEvent.Buffer reports;
        NativePaths.RouteStorage routeBuffers,forecastBuffers;

        partial void BeginBuffers(NativeWorld world)
        {
            world.RouteBuffers=routeBuffers??=new NativePaths.RouteStorage();
            world.ForecastBuffers=forecastBuffers??=new NativePaths.RouteStorage();
            // Only hh scratch references these arrays. PopulationViews.Record
            // reduces purchases into its own arrays before the next Begin,
            // and payPackages belongs to the private state column. No published
            // state marker, save, or rollback needs the dense scratch grids.
            world.ClearingBuffers=clearing??=new NativeClearing.Workspace();
            world.BudgetBuffers=budget??=new HouseholdBudget.Workspace();
            // An aborted transaction must drop its decision rows with the fork.
            world.StaffingBuffers=staffing;
            staffing=null;
            world.Matching=matching??=new LabourMatching.Workspace();
            world.Demography=demography??=new NativePopulation.MonthBuffers();
            world.InvestmentBuffers=investments??=new NativeInvestment.DemandPool();
            world.ProgressBuffers=progressBuffers??=new WeeklyProgress.Workspace();
            world.ExperienceBuffers=experienceBuffers??=new Experience.Workspace();
            // Reserve the common weekly event volume once per campaign.
            world.Reports=reports??=new ReportEvent.Buffer(Math.Min(32768,((world.State["buildings"] as JArray)?.Count??0)*5));
        }
        partial void RetireBuffers(NativeWorld previous)
        {
            // The ledger has accepted the new publication and all checkpoint
            // readers are finished. Only the detached table may be overwritten.
            if(previous.State["trade"]?["routes"] is JArray marker && marker.Annotation<TradeRows>() is TradeRows table)
            {
                marker.RemoveAnnotations<TradeRows>();
                spareRoutes=table;
            }
            if(!previous.LiveAccounts || !(previous.State["buildings"] is JArray spare))return;
            // Detach the array itself. Removing its property leaves the array
            // parented, which causes Newtonsoft to clone it on insertion.
            spare.Replace(new JArray());
            var politics=previous.State["politics"] as JObject;
            politics?.Replace(new JObject());
            // Retain the other large, plain containers with the same lifetime
            // as the detached buildings. Routes and annotated rows have their
            // own fork logic and must not be recycled through this path.
            var sections=new Dictionary<string,JToken>();
            foreach(string key in Reusable)
            {
                var prior=previous.State[key];
                if(!(prior is JArray || prior is JObject))continue;
                prior.Replace(JValue.CreateNull());
                sections.Add(key,prior);
            }
            ReserveRows(spare,politics,sections);
        }

        static readonly string[] Reusable={"sites","credit","fiscal","events","invest","diplo","nations","banks","research","pop","households","states"};

        // Only the fresh-campaign loader transfers ownership. Save imports,
        // previews and replays keep their independent input envelopes.
        public void TakeOpeningRows(JArray spare,JObject politics=null)
        {
            CheckIdle();
            if(!reuseColumns || spare.Parent!=null || politics?.Parent!=null || stages!=null || copyState!=null)
                throw new InvalidOperationException("Expected detached opening rows before settlement");
            var buildings=(JArray)Published.State["buildings"];
            for(int i=0;i<Math.Min(buildings.Count,spare.Count);i++)
            {
                BuildingMetrics.PrepareSpare(buildings[i],(JObject)spare[i]);
                NativeWorld.Shelf.Enable(spare[i]);
                InputFills.Enable(spare[i]);
            }
            ReserveRows(spare,politics);
        }

        JProperty[] forkFields;
        JToken[] forkValues;

        void ReserveRows(JArray spare,JObject politics,Dictionary<string,JToken> sections=null)
        {
            copyState=source=>
            {
                // Source fields are independent reads. Never add children to
                // the same JObject from two workers. Publish in source order
                // only after all copies have joined, including exceptional exits.
                if(forkFields?.Length!=source.Count)
                {
                    forkFields=new JProperty[source.Count];
                    forkValues=new JToken[source.Count];
                }
                var fields=forkFields;
                var values=forkValues;
                int index=0;
                foreach(var field in source.Properties())fields[index++]=field;
                void Copy(int i)
                {
                    var field=fields[i];
                    var value=field.Value;
                    if(field.Name=="buildings" && value is JArray buildings)
                        values[i]=Refresh(buildings,spare);
                    else if(field.Name=="politics" && politics!=null && value is JObject && UpdateValue(value,politics))
                        values[i]=politics;
                    else if(sections!=null && sections.TryGetValue(field.Name,out var section) && UpdateValue(value,section))
                        values[i]=section;
                    else values[i]=value.DeepClone();
                }
                if(spare.Count>=1024 && Environment.ProcessorCount>=4)
                    System.Threading.Tasks.Parallel.For(0,fields.Length,
                        new System.Threading.Tasks.ParallelOptions { MaxDegreeOfParallelism=4 },Copy);
                else for(int i=0;i<fields.Length;i++)Copy(i);
                var copy=new JObject();
                for(int i=0;i<fields.Length;i++)copy.Add(fields[i].Name,values[i]);
                Array.Clear(fields,0,fields.Length);
                Array.Clear(values,0,values.Length);
                return copy;
            };
        }

        // Only the retired campaign is writable here. No container from the
        // current publication can become a child of the working copy.
        static bool UpdateValue(JToken before,JToken slot,List<JObject> markers=null)
        {
            if(before is JValue scalar && slot is JValue existing)
            {
                if(scalar.Value is byte[])return false;
                if(scalar.Type!=existing.Type &&
                    (!(scalar.Type is JTokenType.Integer or JTokenType.Float) ||
                     !(existing.Type is JTokenType.Integer or JTokenType.Float)))return false;
                var value=scalar.Value;
                if(!ReferenceEquals(value,existing.Value))existing.Value=value;
                return existing.Type==scalar.Type;
            }
            if(before is JObject row && slot is JObject other)
            {
                // The first typed settlement empties every opening account.
                // Keep its retired container. ForkRow installs the typed values.
                if(row.Count<other.Count)
                {
                    if(row.Count!=0 || (row.Annotation<WeeklyAccount>()==null && row.Annotation<NativeFirms.SoleOwner>()==null))return false;
                    other.RemoveAll();
                    return true;
                }
                int start=markers?.Count??0;
                var a=row.First;var b=other.First;
                while(b!=null)
                {
                    var src=(JProperty)a;var dst=(JProperty)b;
                    if(src.Name!=dst.Name)
                    {
                        if(markers!=null && markers.Count>start)markers.RemoveRange(start,markers.Count-start);
                        return false;
                    }
                    if(markers!=null && src.Name=="$ta")markers.Add(other);
                    var input=src.Value;
                    var target=dst.Value;
                    // Most immutable fields still point at the same boxed value.
                    // Mutable byte arrays must always go through the clone path.
                    if(input is JValue x && target is JValue y && x.Type==y.Type &&
                        ReferenceEquals(x.Value,y.Value) && !(x.Value is byte[]))
                    {
                        a=a.Next; b=b.Next;
                        continue;
                    }
                    if(!UpdateValue(input,target,markers))
                    {
                        dst.Value=src.Value.DeepClone();
                        if(markers!=null)NativeWorld.FindColumns(dst.Value,markers);
                    }
                    a=a.Next;b=b.Next;
                }
                while(a!=null)
                {
                    var p=(JProperty)a;
                    var added=p.Value.DeepClone();
                    other.Add(p.Name,added);
                    if(markers!=null)
                    {
                        if(p.Name=="$ta")markers.Add(other);
                        NativeWorld.FindColumns(added,markers);
                    }
                    a=a.Next;
                }
                return true;
            }
            if(before is JArray array && slot is JArray buffer)
            {
                // Construction and loan lists grow between successive weeks.
                // Retain the common prefix and copy newly appended rows once.
                int common=Math.Min(array.Count,buffer.Count);
                for(int j=0;j<common;j++)
                    if(!UpdateValue(array[j],buffer[j],markers))
                    {
                        buffer[j]=array[j].DeepClone();
                        if(markers!=null)NativeWorld.FindColumns(buffer[j],markers);
                    }
                while(buffer.Count>common)buffer.RemoveAt(buffer.Count-1);
                for(int j=common;j<array.Count;j++)
                {
                    buffer.Add(array[j].DeepClone());
                    if(markers!=null)NativeWorld.FindColumns(buffer[j],markers);
                }
                return true;
            }
            return false;
        }

        static JArray Refresh(JArray buildings,JArray spare)
        {
            if(spare.Parent!=null)throw new InvalidOperationException("retired rows still attached");
            int count=Math.Min(buildings.Count,spare.Count);
            var replace=new bool[count];
            int workers=Math.Max(1,Math.Min(6,Environment.ProcessorCount/2));
            var columns=new NativeWorld.RowColumns[workers];
            System.Threading.Tasks.Parallel.For(0,workers,block=>
            {
                var markers=columns[block]=new NativeWorld.RowColumns();
                int end=count*(block+1)/workers;
                for(int i=count*block/workers;i<end;i++)
                {
                    var row=spare[i];
                    replace[i]=!UpdateValue(buildings[i],row,markers);
                    if(!replace[i])WeeklyAccount.ForkRow(buildings[i],row);
                }
            });
            var index=columns[0];
            for(int i=1;i<workers;i++)index.AddRange(columns[i]);
            while(spare.Count>count)spare.RemoveAt(spare.Count-1);
            for(int i=0;i<buildings.Count;i++)
            {
                if(i<count && !replace[i])continue;
                var row=buildings[i].DeepClone();
                WeeklyAccount.ForkRow(buildings[i],row);
                NativeWorld.FindColumns(row,index);
                if(i<count)spare[i]=row;
                else spare.Add(row);
            }
            spare.AddAnnotation(index);
            spare.AddAnnotation(new WeeklyAccount.PreparedRows());
            return spare;
        }
        partial void FinishBuffers(NativeWorld world)
        {
            if(world.ForecastBuffers!=null)NativeInvestment.ReleaseMarketPaths(world);
            world.RouteBuffers=world.ForecastBuffers=null;
            world.Reports=null;
            world.Demography=null;
            world.InvestmentBuffers=null;
            world.ProgressBuffers=null;
            world.ExperienceBuffers=null;
            staffing=world.StaffingBuffers; world.StaffingBuffers=null;
            if(staffing?.Decisions!=null)
            {
                foreach(var row in staffing.Decisions)row.Release();
                staffing.Decisions.Clear();
            }
            world.Matching=null;
            world.ClearingBuffers?.Release();
            world.ClearingBuffers=null;
            world.BudgetBuffers=null;
        }
        partial void ReleaseBuffers()
        {
            clearing=null;
            budget=null;
            routeBuffers=forecastBuffers=null;
            demography=null;
            investments=null;
            progressBuffers=null;
            experienceBuffers=null;
            matching=null;
            staffing=null;
            reports=null;
            forkFields=null;
            forkValues=null;
        }
    }

    // The calculation records values only. Preserve interleaving with other
    // reports by remembering the number of ordinary entries already emitted.
    internal struct ReportEvent
    {
        internal string Kind, Act, Target, From, To, Block;
        internal object Actor,Item;
        internal bool Freight;
        internal byte? Land;
        internal int? Law;
        internal double Amount, A, B, C, D, E;

        static JToken Number(double x) => double.IsNaN(x) || double.IsInfinity(x) ? JValue.CreateNull() : new JValue(x);
        static JObject Factor(string name,double x) => new JObject { ["factor"]=name, ["value"]=Number(x) };

        JObject Report(int? week)
        {
            var result=new JObject();
            bool posting=Kind=="migrate" || Kind=="finance" || (Kind=="produce" && Block=="reserve_share");
            if (week.HasValue && !posting) result["week"]=week.Value;
            result["kind"]=Kind;
            result["actor"]=new JObject { ["type"]=(Kind=="ration" || Kind=="price" || Kind=="migrate" || Kind=="plots" || (Kind=="wage" && Target=="profession") || (Kind=="fire" && Act=="dismiss")) ? "state" : Kind=="trade" ? "trader" : Kind=="needs" ? "group" : Kind=="finance" && Act=="cover" ? "owners" : "building", ["id"]=new JValue(Actor) };
            if(!Freight || Target==null)result["act"]=Act;
            if (Target!=null && (Kind!="produce" || posting)) result["target"]=new JObject { ["type"]=Target, ["id"]=new JValue(Item) };
            if (Kind=="trade" && Target!=null) result["where"]=new JObject { ["from"]=From, ["to"]=To };
            if(Freight && Target!=null)result["act"]=Act;
            result["amount"]=Number(Amount);
            var factors=new JArray();
            if (Kind=="ration")
            {
                var law=new JObject { ["factor"]="law" };
                if (Law.HasValue) law["value"]=Law.Value;
                factors.Add(law);
                factors.Add(Factor("fill_min",A));
                factors.Add(Factor("fill_max",B));
            }
            else if(Kind=="migrate")
            {
                if(Act=="cap")
                {
                    factors.Add(Factor("planned",A));
                    factors.Add(Factor("cap_limit",B));
                }
                else if(Land.HasValue)
                {
                    factors.Add(Factor("gap",A));
                    factors.Add(Factor("p_home",B));
                    factors.Add(Factor("p_dest",C));
                    factors.Add(Factor("cost_weeks",D));
                    factors.Add(Factor("chain",E));
                    factors.Add(Factor("land",Land.Value));
                }
            }
            else if (Kind=="price")
            {
                var buy=Factor("buy",A);
                var sell=Factor("sell",B);
                factors.Add(C>0 ? buy : sell);
                factors.Add(C>0 ? sell : buy);
            }
            else if(Kind=="produce")factors.Add(Factor(posting?"reserve_share":"held_weeks",A));
            else if(Kind=="finance")
            {
                if(Act=="cover")factors.Add(Factor("loss",A));
                else { factors.Add(Factor("margin",A)); factors.Add(Factor("costs_week",B)); }
            }
            else if(Kind=="hire")
            {
                factors.Add(Factor("openings",A));
                factors.Add(Factor("jobseekers",B));
                if(Act=="fail")factors.Add(Factor("hire_rate",C));
            }
            else if(Kind=="plots")
            {
                factors.Add(Factor("jobless",A));
                factors.Add(Factor("plot_wage",B));
                if(Act=="absorb")factors.Add(Factor("quit",C));
            }
            else if(Kind=="poach")
            {
                factors.Add(Factor("wage",A));
                factors.Add(Factor("from_wage",B));
            }
            else if(Kind=="wage" && Target=="profession")
            {
                factors.Add(Factor("openings",A));
                factors.Add(Factor("jobseekers",B));
            }
            else if(Kind=="fire" && Act=="dismiss")factors.Add(Factor("hired_last_month",A));
            else if(Kind=="fire" && (Act=="excess" || Act=="quit"))factors.Add(Factor("employed",A));
            else if(Kind=="fire" && Act=="mothball")
            {
                factors.Add(Factor("need",A));
                factors.Add(Factor("employed",B));
            }
            else if(Kind=="fire")
            {
                factors.Add(Factor(Block,A));
                factors.Add(Factor("reserve_share",B));
                factors.Add(Factor("margin",C));
            }
            else if(Kind=="wage")
            {
                factors.Add(Factor("margin",A));
                factors.Add(Factor("reserve_share",B));
                factors.Add(Factor("rho",C));
                factors.Add(Factor("fill",D));
                factors.Add(new JObject { ["factor"]="hire_failed",["value"]=(int)E });
            }
            else if(Freight)
            {
                if(Target==null)factors.Add(Factor("needed",A));
                else if(Act=="blocked" || Act=="unship")factors.Add(Factor(Block,1));
                else
                {
                    factors.Add(Factor("margin",A));
                    factors.Add(Factor("target_flow",B));
                }
            }
            else if (Kind=="trade")
            {
                factors.Add(Factor("src_price",A));
                factors.Add(Factor("freight",B));
                factors.Add(Factor("tariff",C));
                factors.Add(Factor("fx",D));
                factors.Add(Factor("margin",E));
            }
            else
            {
                factors.Add(Factor("income",A));
                factors.Add(Factor("basket_cost",B));
            }
            result["because"]=factors;
            if(posting && week.HasValue)result["week"]=week.Value;
            if(!posting && Kind=="produce" && Target!=null)result["target"]=new JObject { ["type"]=Target,["id"]=new JValue(Item) };
            return result;
        }

        // Journal entries stay typed until a panel requests the full report.
        // Ordinary records are already complete and keep their original index.
        internal sealed class Entry
        {
            readonly ReportEvent detail;
            internal readonly JObject Record;
            internal readonly string Kind;
            internal readonly int Week,Index;

            internal Entry(ReportEvent value,int week,int index)
            {
                detail=value;
                Kind=value.Kind;Week=week;Index=index;
            }

            internal Entry(JObject row,int index)
            {
                Record=row;
                Kind=Scalar.Text(row["kind"]);Week=Scalar.OptionalInteger(row["week"])??0;Index=index;
            }

            internal bool Route(out (string,string,string) key)
            {
                if(Kind=="trade")
                {
                    if(detail.Target!=null)
                    {
                        key=(detail.Item?.ToString()??"",detail.From??"",detail.To??"");
                        return true;
                    }
                    if(Record?["where"] is JObject where && Record["target"] is JObject target)
                    {
                        key=(target["id"]?.ToString()??"",where["from"]?.ToString()??"",where["to"]?.ToString()??"");
                        return true;
                    }
                }
                key=default;
                return false;
            }

            internal JObject Resolve()
            {
                if(Record!=null)return Record;
                var row=detail.Report(Week);
                row["i"]=Index;
                return row;
            }
        }

        // Each report reader has an independent retention window. Reuse a
        // route's node when it moves to the end, or recycle the oldest one.
        internal sealed class TradeHistory
        {
            const int Limit=20000;
            readonly Dictionary<(string,string,string),LinkedListNode<Entry>> latest=
                new Dictionary<(string,string,string),LinkedListNode<Entry>>();
            readonly LinkedList<Entry> order=new LinkedList<Entry>();

            internal void Remember(Entry entry)
            {
                if(!entry.Route(out var key))return;
                if(latest.TryGetValue(key,out var node))
                    order.Remove(node);
                else
                {
                    if(order.Count==Limit)
                    {
                        node=order.First;
                        node.Value.Route(out var expired);
                        latest.Remove(expired);
                        order.RemoveFirst();
                    }
                    else node=new LinkedListNode<Entry>(entry);
                    latest.Add(key,node);
                }
                node.Value=entry;
                order.AddLast(node);
            }

            internal Entry Find(JToken item,JToken from,JToken to) =>
                latest.TryGetValue((item?.ToString()??"",from?.ToString()??"",to?.ToString()??""),out var node)
                    ? node.Value : null;
        }

        internal sealed class Journal : List<Entry>
        {
            internal Journal(int capacity):base(capacity) { }
        }

        internal sealed class Buffer : List<(int At,ReportEvent Event)>
        {
            internal Buffer(int capacity=0):base(capacity) { }
            internal void Publish(JArray output,int week,TradeHistory routes=null)
            {
                // Only trade has a separate per-route history. For other
                // kinds neither view can reach an event outside both windows.
                // Count only typed entries so mixed ordinary rows over-retain
                // conservatively, with original sequence numbers unchanged.
                int cutoff=output.Count+Count-4000;
                var remaining=new Dictionary<string,int>(StringComparer.Ordinal);
                int capacity=output.Count+Math.Min(Count,4000);
                foreach(var entry in this)
                {
                    var kind=entry.Event.Kind;
                    if(kind=="trade"){if(routes==null)capacity++;continue;}
                    remaining.TryGetValue(kind,out int total);
                    remaining[kind]=total+1;
                    if(total<1000)capacity++;
                }
                var journal=new Journal(Math.Min(capacity,output.Count+Count));
                output.AddAnnotation(journal);
                int cursor=0,index=0;
                void Add(Entry item)
                {
                    if(routes!=null && item.Index<cutoff && item.Kind=="trade")
                    {
                        if(item.Record!=null) item.Record["i"]=item.Index;
                        routes.Remember(item);
                    }
                    else journal.Add(item);
                }
                void Ordinary()=>Add(new Entry((JObject)output[cursor++],index++));
                foreach(var entry in this)
                {
                    while(cursor<entry.At)Ordinary();
                    string kind=entry.Event.Kind;
                    if(index<cutoff && kind!="trade" && remaining[kind]-- > 1000)
                    {
                        index++;
                        continue;
                    }
                    Add(new Entry(entry.Event,week,index++));
                }
                while(cursor<output.Count)Ordinary();
            }

            internal void Flush(JArray output,int week,bool journalOnly=false)
            {
                if(journalOnly){Publish(output,week);Clear();return;}
                if(Count==0)return;
                int first=this[0].At;
                var tail=new JToken[output.Count-first];
                for(int i=tail.Length-1;i>=0;i--)
                {
                    tail[i]=output[first+i];
                    output.RemoveAt(first+i);
                }
                int cursor=0;
                foreach(var entry in this)
                {
                    while(first+cursor<entry.At)output.Add(tail[cursor++]);
                    output.Add(entry.Event.Report(week));
                }
                while(cursor<tail.Length)output.Add(tail[cursor++]);
                Clear();
            }
        }

        internal void Emit(JArray output,int? week=null)
        {
            var buffer=output.Annotation<Buffer>();
            if (buffer==null) output.Add(Report(week));
            else buffer.Add((output.Count,this));
        }
    }

    public static class NativeWeek
    {
        static readonly WeeklySchedule Schedule = new WeeklySchedule(
            NativeMovements.Mood, NativeOrders.Run, NativeLabour.Settle, NativeFreight.Days,
            NativeClearing.Days, NativeHouseholds.Run, NativeFinance.Run, NativeInvestment.Days,
            NativePopulation.Run, NativeTrade.Month, NativeResearch.Run, NativePolitics.Run, NativeAi.Run);

        internal sealed class PendingJournal
        {
            readonly ReportEvent.Buffer reports;
            readonly int week;
            internal PendingJournal(ReportEvent.Buffer reports,int week)
            {
                this.reports=reports;
                this.week=week;
            }
            internal void Publish(JArray reasons,ReportEvent.TradeHistory routes)
            {
                try { reports.Publish(reasons,week,routes); }
                finally { reports.Clear(); reasons.RemoveAnnotations<PendingJournal>(); }
            }
        }

        static NativeWeek() => NativeEvents.DispatchCommand = NativeOrders.Dispatch;

        public static IEnumerable<string> Run(NativeWorld w, JArray reasons,
            Action<string> boundary = null, JObject scratch = null,bool journalOnly=false,bool deferJournal=false)
        {
            using var routeScope = TradeRows.Open(w);
            int week = Scalar.Integer(w.State["week"]), seen = reasons.Count;
            var alerts = (JArray)w.State["alerts"];
            int previous = alerts.Count;
            var pending = new Stack<JContainer>();
            void Stamp()
            {
                while (seen < reasons.Count) StampRow((JObject)reasons[seen++]);
                while (previous < alerts.Count) StampRow((JObject)alerts[previous++]);
            }
            void StampRow(JObject row)
            {
                if (row["week"] == null) row.AddFirst(new JProperty("week", week));
                // Event data crosses a JSON boundary in the browser. Unlimited
                // values are reported as null, never the string "Infinity".
                Normalize(row);
            }
            void Normalize(JContainer row)
            {
                pending.Push(row);
                while (pending.Count != 0)
                {
                    for (var token=pending.Pop().First;token!=null;token=token.Next)
                    {
                        // Skip the property wrapper on object members.
                        var value=token is JProperty property ? property.Value : token;
                        if (value.HasValues) pending.Push((JContainer)value);
                        else if (value.Type==JTokenType.Float)
                        {
                            double number=Scalar.Real(value);
                            if(double.IsNaN(number) || double.IsInfinity(number)) ((JValue)value).Value=null;
                        }
                    }
                }
            }
            void Start(string phase)
            {
                Stamp();
                if(phase=="freight" || phase=="clearing" || phase=="households")
                    w.FreightAudit?.Capture(w,phase);
                boundary?.Invoke(phase);
            }
            var reports=w.Reports??new ReportEvent.Buffer();
            reports.Clear();
            reasons.AddAnnotation(reports);
            try
            {
                int pauses = 0;
                foreach (string label in Schedule.Run(w, reasons, scratch ?? new JObject(), Start))
                {
                    Stamp();
                    if (!journalOnly) reports.Flush(reasons,week);
                    seen=reasons.Count;
                    pauses++;
                    yield return label;
                }
                Stamp();
                if (pauses != 6) throw new InvalidOperationException("Expected six settlement breaks");
                if(journalOnly && deferJournal)
                {
                    // The campaign consumes this buffer after the transaction commits,
                    // before BeginBuffers can lend it to the next settlement.
                    reasons.AddAnnotation(new PendingJournal(reports,week));
                    reports=null;
                }
                else reports.Flush(reasons,week,journalOnly);
            }
            finally
            {
                reports?.Clear();
                reasons.RemoveAnnotations<ReportEvent.Buffer>();
            }
        }
    }
}
