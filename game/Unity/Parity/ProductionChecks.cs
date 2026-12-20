using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

internal static class ProductionChecks
{
    static JArray Flows(Recipe.Flow[] flows) => new JArray(flows.Select(f =>
        new JArray(f.IsService, f.Index, f.PerCapacity, f.CostShare, f.Minor)));

    public static void Run(string directory)
    {
        foreach (JObject entry in JArray.Parse(File.ReadAllText(Path.Combine(directory, "catalog.json"))))
        {
            var setup = new CampaignSetup(directory, entry);
            string path = Path.Combine(directory, setup.Map);
            var recipes = new Recipes(setup.Tables);
            var save = SaveEnvelope.NewGame(directory, setup, (string)setup.Nations[0]["id"], "1", "standard", false);
            var tables = NativeData.Load(directory, setup);
            var commandWorld = new NativeWorld(save, tables);
            var commands = JArray.Parse(File.ReadAllText(path + ".commands"));
            var receipts = new JArray();
            var work = new JObject();
            var economy = commandWorld.Column<sbyte>(commandWorld.State["nations"]["econ"]);
            Array.Fill(economy, (sbyte)3);
            foreach (JObject cmd in commands)
                NativeOrders.Building(commandWorld, cmd, receipts, work, setup.Tables);
            var effects = commandWorld.Capture().State;
            File.WriteAllText(path + ".effects", new JArray(effects["buildings"], effects["alerts"], receipts)
                .ToString(Newtonsoft.Json.Formatting.None));
            var buildings = (JArray)save.State["buildings"];
            for (int i = 0; i < buildings.Count; i++)
            {
                var b = buildings[i];
                NativeWorld.Put(b, "run", 0.9999999999999999);
                if (i % 11 == 0) b["closed"] = true;
                if (i % 13 == 0) b["mothballed"] = true;
                if (i % 7 == 0) b["moth"] = (double)b["capacity"] * .25;
                if (i % 5 == 0) b["runCap"] = .4;
            }
            var reasons = new JArray();
            var world = new NativeWorld(save, tables);
            var scratch = new JObject();
            NativeProduction.Run(world, reasons, scratch);
            var plan = scratch.Annotation<ProductionPlan>();
            if (world.Column<double>(scratch["carting"]) != plan.Carting)
                throw new InvalidDataException("Detached carting costs");
            save = world.Capture();
            buildings = (JArray)save.State["buildings"];
            JArray Buyers(System.Collections.Generic.List<ProductionPlan.Order>[] orders,bool dense=false) => new JArray(
                orders.Select(list => list == null ? (dense ? new JArray() : null) : new JArray(list.Select(o => new JArray(o.Building, o.Slot, o.Quantity)))));
            // The browser exposes empty service cells as lists. Only the
            // native plan keeps them sparse until the first order.
            var sellers=new JArray(plan.ServiceSellers.Select(list=>list==null ? new JArray() : new JArray(list)));
            var data = new JArray(buildings, reasons, JArray.FromObject(plan.GoodSellers), sellers,
                Buyers(plan.GoodBuyers), Buyers(plan.ServiceBuyers,dense:true), new JArray(plan.Plots), new JArray(plan.Rail),
                new JArray(save.State["services"], save.State["harvest"]));
            File.WriteAllText(path + ".orders", data.ToString(Newtonsoft.Json.Formatting.None));
            var result = new JArray { new JArray(MarketOrder.ClearingOrder(setup.Tables)) };
            var gates = new JArray();
            foreach (var id in File.ReadAllLines(path + ".ids"))
            {
                gates.Add(new JArray(NativeMethodGates.Parts(setup.Tables, id),
                    NativeMethodGates.MixLock(world, setup.Tables, 0, id, 0),
                    NativeMethodGates.MixLock(world, setup.Tables, setup.Tables["nations"].Count - 1, id, setup.Tables["states"].Count - 1)));
                var r = recipes.Find(id);
                if (r == null) { result.Add(JValue.CreateNull()); continue; }
                result.Add(new JArray(r.Id, r.Type, r.TypeIndex, r.YieldApplies,
                    Flows(r.Inputs), Flows(r.Outputs), Flows(r.Running),
                    new JArray(r.Staff.Select(s => new JArray(s.Profession, s.PerCapacity)))));
            }
            File.WriteAllText(path + ".gates", gates.ToString(Newtonsoft.Json.Formatting.None));
            File.WriteAllText(path + ".recipes", result.ToString(Newtonsoft.Json.Formatting.None));
        }
    }
}
