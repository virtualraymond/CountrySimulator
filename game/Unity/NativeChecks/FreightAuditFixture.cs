#if NATIVE_WEEK
using System;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

internal static class FreightAuditFixture
{
    internal static void Check(JObject audit,JObject options)
    {
        var phases=new[]{"freight","clearing","goods","services","dispatch","households"};
        var stages=(JArray)audit["stages"];
        if(!phases.SequenceEqual(stages.Select(s=>(string)s["stage"])))
            throw new InvalidOperationException("Incomplete freight trace");
        var selected=(options["routes"] as JArray??new JArray()).Values<string>().ToArray();
        foreach(string phase in new[]{"firstPreview","finalPreview"})
        {
            var rows=audit[phase] as JArray;
            if(selected.Length>0 && (rows==null || rows.Count==0))
                throw new InvalidOperationException("Missing selected itinerary in "+phase);
            if(rows==null)continue;
            foreach(var route in rows)
            {
                double q=(double)route["fill"],award=(double)route["award"];
                if(!(q>=0 && (q<=award || NativeFreightAudit.Equal(q,award))) ||
                   !NativeFreightAudit.Equal(award-q,(double)route["released"]))
                    throw new InvalidOperationException("Invalid release in "+phase);
                foreach(var leg in route["legs"])
                {
                    double work=(double)leg["work"];
                    double rate=(double)audit["services"][(int)leg["cell"]]["opening"];
                    if(!NativeFreightAudit.Equal(q*work*rate,(double)leg["charge"]) ||
                       !NativeFreightAudit.Equal(award*work,(double)leg["booked"]))
                        throw new InvalidOperationException("Freight bill mismatch in "+phase);
                }
            }
        }
        foreach(var row in audit["routes"])
        {
            if(!selected.Contains((string)row["route"]))
                throw new InvalidOperationException("Unselected route in freight trace");
            double shipped=(double)row["shipped"];
            double? accepted=(double?)row["accepted"];
            if(accepted.HasValue && shipped>accepted.Value && !NativeFreightAudit.Equal(shipped,accepted.Value))
                throw new InvalidOperationException("Shipment exceeds freight reservation");
        }
        if(NativeFreightAudit.Equal(1,1.00001) || !NativeFreightAudit.Equal(0,1e-12) ||
            NativeFreightAudit.Equal(double.PositiveInfinity,1))
            throw new InvalidOperationException("Incorrect freight tolerance");
    }
}
#endif
