using System;
using System.Linq;
using LedgerProfiling;

var assembly = typeof(Fixture).Assembly;
foreach (string type in new[] { "Probe", "Counter", "Metric" })
    if (assembly.GetType("LedgerProfiling." + type) != null)
        throw new Exception("Unexpected runtime type " + type);
foreach (string name in new[] { nameof(Fixture.Include), nameof(Fixture.Exclude) })
{
    var method = typeof(Fixture).GetMethod(name);
    if (method.CustomAttributes.Any(a => a.AttributeType.Namespace == "LedgerProfiling"))
        throw new Exception("Profile annotation retained on " + name);
    // A single ret (plus optional debug nops) leaves no calls or metadata operands.
    var il = method.GetMethodBody().GetILAsByteArray();
    if (il.Length == 0 || il[^1] != 0x2a || il.Take(il.Length - 1).Any(op => op != 0))
        throw new Exception("Unexpected IL in " + name);
}
Console.WriteLine("Clean build checks passed.");

static class Fixture
{
    [Profile(DeepOnly = true)]
    public static void Include() { }

    [NoProfile]
    public static void Exclude() { }
}
