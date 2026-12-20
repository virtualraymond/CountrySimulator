using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Ledger.Simulation.Production;
using Newtonsoft.Json.Linq;

var catalog = JArray.Parse(File.ReadAllText(Path.Combine(args[0], "catalog.json")));
var tables = new GameTables(File.ReadAllText(Path.Combine(args[0], "aurelith.json")),
    (string)catalog.First(x => (string)x["id"] == "aurelith")["hash"]);
var recipes = new Recipes(tables);
string line;
while ((line = Console.ReadLine()) != null)
{
    var world = GameTables.ReadJson(line);
    var reasons = new JArray();
    var plan = new ProductionPlan(tables, world, recipes);
    foreach (int i in (world["serviceCases"] as JArray ?? new JArray()).Values<int>())
        plan.Methods[i] = new Recipe { Inputs = new[] {
            new Recipe.Flow { IsService = true, Index = 0, PerCapacity = 1 },
            new Recipe.Flow { Index = 1, PerCapacity = 0 }
        } };
    var inputs = new ProductionInputs(world, tables, recipes, r => reasons.Add(r), plan: plan);
    var answers = new JArray();
    int count = (int)world["dims"]["nStates"];
    var use = new JArray(Enumerable.Range(0, count).Select(inputs.ConstructionUse));
    for (int i = 0; i < plan.Methods.Length; i++)
    {
        var b = (JObject)world["buildings"][i];
        double scale = inputs.EconomyOfScale(b);
        bool stopped = inputs.Stopped(i);
        double first = inputs.PostingFactor(i);
        double second = inputs.PostingFactor(i);
        answers.Add(new JArray(scale, stopped, first, second, b["inFactor"], b["inFill"], b["short"],
            b["acct"]["shortInputs"], b["inStock"]));
    }
    inputs.Flush();
    var result = new JObject { ["use"] = use, ["answers"] = answers, ["reasons"] = reasons,
        ["used"] = world["flows"]["used"], ["inQty"] = world["stocks"]["inQty"] };
    Console.WriteLine(result.ToString(Newtonsoft.Json.Formatting.None));
}
