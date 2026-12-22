using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

// This project deliberately excludes CampaignSession and the worker.
internal static class Program
{
    static void Main(string[] args)
    {
        string FileAt(string name) => Path.Combine(args[0], name + ".json");
        var catalog = JArray.Parse(File.ReadAllText(Path.Combine(args[1],"catalog.json")));
        var setup = new CampaignSetup(args[1], catalog.OfType<JObject>().Single(row => (string)row["id"] == args[2]));
        var tables = NativeData.Load(args[1],setup);
        NativeWorld Load(string name) => new NativeWorld(new SaveEnvelope(File.ReadAllText(FileAt(name))), tables);
        if (args.Length > 3 && args[3] == "--pollution") { PollutionChecks.Run(Load("opening"), args); return; }
        var world = Load("opening");
        if (args.Length > 3 && args[3] == "--food-migration")
        {
            // Introduce old fields on a detached world, then use the normal campaign loader.
            var state=world.State;
            var progress=state["progress"];
            int nations=(int)state["dims"]["nNations"];
            var flags=new byte[(int)state["dims"]["nStates"]];
            flags[0]=1;
            state["pop"]["famState"]=world.AddColumn(flags);
            progress["feed"]["famineShare"]=world.AddColumn(Enumerable.Repeat(.5,nations).ToArray());
            progress["pin"]["famineShare"]=world.AddColumn(new byte[nations]);
            progress["yearAcc"]["famineMax"]=world.AddColumn(Enumerable.Repeat(.5,nations).ToArray());
            var marks=world.Column<double>(progress["marks"]);
            marks[0]=9;
            var log=(JArray)progress["markLog"];
            log.Add(new JObject { ["nation"]=0,["kind"]="famine",["pts"]=6 });
            log.Add(new JObject { ["nation"]=0,["kind"]="turbulent",["pts"]=3 });
            var alerts=(JArray)state["alerts"];
            alerts.Add(new JObject { ["kind"]="famine" });
            alerts.Add(new JObject { ["kind"]="test-control" });
            var windows=world.Column<int>(state["politics"]["window"]);
            windows[6]=windows[7]=52;
            windows[21+6]=windows[21+7]=windows[21+1]=52;
            windows[2]=33;
            var original=world.Column<double>(state["pop"]["n"]).ToArray();
            for(int round=0;round<2;round++)
            {
                world=NativeSaveReader.OpenWorld(world.Capture(),args[1],setup,tables);
                state=world.State;
                progress=state["progress"];
                windows=world.Column<int>(state["politics"]["window"]);
                alerts=(JArray)state["alerts"];
                if (state["pop"]["famState"]!=null || progress["feed"]["famineShare"]!=null ||
                    progress["pin"]["famineShare"]!=null || progress["yearAcc"]["famineMax"]!=null ||
                    alerts.Any(a=>(string)a["kind"]=="famine") || !alerts.Any(a=>(string)a["kind"]=="test-control") ||
                    world.Column<double>(progress["marks"])[0]!=3 || windows[6]!=0 || windows[7]!=0 ||
                    windows[27]!=52 || windows[28]!=0 || windows[2]!=33 ||
                    !original.SequenceEqual(world.Column<double>(state["pop"]["n"])))
                    throw new InvalidDataException("Legacy campaign migration failed on round "+round);
            }
            Console.WriteLine("Two legacy campaign openings preserved unrelated windows, alerts, scores and population.");
            return;
        }
        if (args.Length > 3 && args[3] == "--food-balance")
        {
            int weeks=int.Parse(args[4]);
            if (weeks<1) throw new ArgumentOutOfRangeException(nameof(weeks));
            System.Globalization.CultureInfo.CurrentCulture=System.Globalization.CultureInfo.InvariantCulture;
            NativeRoutes.EnableTable(world);
            NativeMigration.EnableOrigins(world);
            world.EnableAccountRows();
            var journal=new JArray();
            using var tx=new Transactions(world,w=>NativeWeek.Run(w,journal),reuseColumns:true);
            Console.WriteLine("week,population,living,staples,radicals,states,alerts,entries,recoveries,marks");
            for (int week=1;week<=weeks;week++)
            {
                journal.Clear();
                for(int day=0;day<7;day++) tx.StepDay();
                var w=tx.Published;
                var state=w.State;
                if(tx.Next.Week!=week || tx.Next.DayOfWeek!=0) throw new InvalidDataException("Incomplete week");
                var h=state["households"];
                var heads=w.Column<double>(h["heads"]);
                var living=new NativeWorld.NumericColumn(w,h["wl"]);
                var add=new NativeWorld.NumericColumn(w,state["health"]["solAdd"]);
                var food=new NativeWorld.NumericColumn(w,h["foodFill"]);
                var rad=new NativeWorld.NumericColumn(w,state["politics"]["rad"]);
                double people=0,sol=0,fill=0,radicals=0;
                for(int g=0;g<heads.Length;g++)
                {
                    if(heads[g]<=0)continue;
                    people+=heads[g];
                    sol+=heads[g]*Math.Clamp(living.At(g)+add.At(g),0,99);
                    fill+=heads[g]*food.At(g);
                    radicals+=heads[g]*rad.At(g);
                }
                if(!(people>0) || !double.IsFinite(sol+fill+radicals)) throw new InvalidDataException("Invalid households");
                double population=w.Column<double>(state["pop"]["n"]).Sum();
                int declared=state["pop"]["famState"] is JObject flags ? w.Column<byte>(flags).Count(x=>x!=0) : 0;
                var alerts=(JArray)state["alerts"];
                int warnings=alerts.Count(a=>(string)a["kind"]=="famine");
                int Count(string act)=>journal.Count(r=>(string)r["kind"]=="pop" && (string)r["act"]==act);
                int marks=((JArray)state["progress"]["markLog"]).Count(r=>(string)r["kind"]=="famine");
                Console.WriteLine($"{week},{population:R},{sol/people:R},{fill/people:R},{radicals/people:R},{declared},{warnings},{Count("famine")},{Count("fed")},{marks}");
                alerts.Clear();
            }
            return;
        }
        void Capture(string name) => File.WriteAllText(FileAt(name), world.Capture().Serialize());
        Capture("save");
        Console.WriteLine("ready");
        while (Console.ReadLine() is string line)
        {
            var options = GameTables.ReadJson(line);
            if (options["overview"] is JToken nation)
            {
                var view = CampaignOverview.Read(world, (int)nation, "", args[2] == "earth1836");
                File.WriteAllText(FileAt("overview"), view.ToString(Formatting.None));
                Console.WriteLine("overview");
                continue;
            }
            if (options["roundtrip"] is JArray names)
            {
                foreach (string name in names)
                {
                    world = Load(name);
                    Capture("copy-" + name);
                }
                Console.WriteLine("copied");
                continue;
            }
#if NATIVE_WEEK
            foreach (var cmd in (JArray)options["orders"]) world.Inbox.Add(cmd);
            var reasons = new JArray();
            var trace = new JArray();
            void Boundary(string id)
            {
                if ((bool)options["trace"]) Capture("phase-" + trace.Count);
                trace.Add(id);
            }
            foreach (var label in NativeWeek.Run(world, reasons, Boundary)) Boundary("yield:" + label);
            var alerts = (JArray)world.State["alerts"];
            File.WriteAllText(FileAt("events"), new JObject {
                ["reasons"] = reasons, ["alerts"] = alerts, ["trace"] = trace
            }.ToString(Formatting.None));
            alerts.Clear();
            Capture("save");
            if ((bool)options["reload"])
            {
                // Match openEnvelope, including upgrades, defaults and government refresh.
                // Raw storage roundtrips above intentionally bypass campaign migrations.
                var save = new SaveEnvelope(File.ReadAllText(FileAt("save")));
                world = new NativeWorld(NativeSaveReader.Open(save,args[1],setup,tables,new JArray()),tables);
            }
            Console.WriteLine("settled");
#else
            throw new InvalidOperationException("NativeWeek.cs missing. Only --roundtrip is available.");
#endif
        }
    }
}
