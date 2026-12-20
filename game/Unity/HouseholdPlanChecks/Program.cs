using System;
using System.Text.Json;
using Ledger.Simulation;

var data = JsonDocument.Parse(Console.OpenStandardInput()).RootElement;
var pkg = data.GetProperty("pkg").Deserialize<double[]>();
int checks = 0, cases = 0;
foreach (var fixture in data.GetProperty("fixtures").EnumerateArray())
{
    double[] ArrayOf(string key) => fixture.GetProperty(key).Deserialize<double[]>();
    double Read(string key) => fixture.GetProperty(key).GetDouble();
    string name = fixture.GetProperty("name").GetString();
    var state = new HouseholdPlan(ArrayOf("pn"), Read("psv"), Read("hps"), pkg,
        ArrayOf("packages"), fixture.GetProperty("fine").GetInt32(),
        fixture.GetProperty("v3").Deserialize<double[][][]>());
    foreach (var group in fixture.GetProperty("groups").EnumerateArray())
    {
        var q = new HouseholdPlan.Quantities(group.GetProperty("q").Deserialize<double[]>(),
            group.GetProperty("ds").Deserialize<double[]>(), group.GetProperty("dc").GetDouble(),
            group.GetProperty("market").GetDouble());
        double heads = group.GetProperty("heads").GetDouble();
        var c = state.Costs(q, heads);
        void Equal(double actual, double expected, string what)
        {
            if (actual != expected)
                throw new Exception($"{name} case {cases} {what}: {actual:R} != {expected:R}");
            checks++;
        }
        void Vector(double[] actual, JsonElement expected, string what)
        {
            Equal(actual.Length, expected.GetArrayLength(), what);
            for (int i = 0; i < actual.Length; i++) Equal(actual[i], expected[i].GetDouble(), what);
        }
        Vector(c.Values, group.GetProperty("cost"), "cost");
        if (c.Curve != null) Vector(c.Curve, group.GetProperty("curve"), "curve");
        foreach (var row in group.GetProperty("rows").EnumerateArray())
        {
            cases++;
            double Get(string key) => row.GetProperty(key).GetDouble();
            double x = Get("x"), l = Get("l");
            int wl = row.GetProperty("wl").GetInt32();
            var p = state.Plan(q, c, heads, x, Get("f"), row.GetProperty("wealth").Deserialize<int?>());
            Equal(p.Lam, Get("lam"), "lam");
            Vector(p.Qh, row.GetProperty("qh"), "qh");
            Equal(p.Ds, Get("ds"), "ds");
            Equal(p.Spend, Get("spend"), "spend");
            Equal(HouseholdPlan.LevelOf(x, c), Get("level"), "level");
            Equal(state.BasketAt(c, l), Get("at"), "basketAt");
            Equal(state.LamOfWl(l), Get("position"), "lamOfWl");
            Equal(state.WlOfLam(p.Lam), Get("inverse"), "wlOfLam");
            Equal(state.LevelOfCost(c, x), Get("afford"), "levelOfCost");
            Equal(state.TopLevel(c, x), Get("top"), "topLevel");
            Equal(state.LevelStep(wl, x, c), Get("step"), "step");
            Equal(state.LevelStep(wl, x, c, Get("target"), row.GetProperty("deep").GetBoolean()),
                Get("pinned"), "pin");
        }
    }
}
Console.WriteLine($"HouseholdPlan: {cases} spending and wealth cases, {checks} exact comparisons passed.");
