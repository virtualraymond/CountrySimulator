using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeWorld
    {
        internal volatile NativeCarriers.TransportBuildings TransportIndex;
    }

    // Ports and railways: where they are and how much of them is open.
    public static class NativeCarriers
    {
        internal static double Open(JToken b) => Scalar.OptionalFlag(b["closed"]) == true || Scalar.OptionalFlag(b["mothballed"]) == true ?
            0 : Math.Max(0, Scalar.Real(b["capacity"]) - Math.Max(0, Scalar.OptionalReal(b["moth"]) ?? 0));

        // A campaign appends new buildings and closes retired ones in place.
        // Index identities only. Re-read operating levels and methods each pass.
        internal sealed class TransportBuildings
        {
            internal readonly JArray Source;
            internal readonly int Count;
            internal readonly List<(int State,JObject Building)> Ports=new(),Railways=new();
            internal readonly List<int> PortRows=new(),RailRows=new();   // building index of each
            internal TransportBuildings(JArray rows)
            {
                Source=rows;
                Count=rows.Count;
                int row=-1;
                foreach(JObject b in rows)
                {
                    row++;
                    string type=BuildingMetrics.KindOf(b);
                    if(type=="port"){Ports.Add((BuildingMetrics.StateOf(b),b));PortRows.Add(row);}
                    else if(type=="railway"){Railways.Add((BuildingMetrics.StateOf(b),b));RailRows.Add(row);}
                }
            }
        }

        internal static TransportBuildings Transport(NativeWorld w)
        {
            var rows=(JArray)w.State["buildings"];
            var index=w.TransportIndex;
            if(index!=null && index.Source==rows && index.Count==rows.Count)return index;
            index=new TransportBuildings(rows);
            if(w.LiveAccounts)w.TransportIndex=index;
            return index;
        }

        public static double[] Ports(NativeWorld w)
        {
            var levels = new double[Scalar.Integer(w.State["dims"]["nStates"])];
            foreach (var port in Transport(w).Ports) levels[port.State] += Open(port.Building);
            return levels;
        }

        // Power bloc principles add a tenth each to what railways carry.
        internal static double[] RailBonus(NativeWorld w,int nations)
        {
            var bonus=new double[nations];
            var diplo=w.State["diplo"] as JObject;
            if(!(diplo?["blocs"] is JArray blocs) || diplo["union"]==null)return bonus;
            var union=diplo["union"] is JObject ? w.Column<sbyte>(diplo["union"]) : (diplo["union"] as JArray)?.ToObject<sbyte[]>();
            if(union==null)return bonus;
            for(int n=0;n<nations;n++)
            {
                if(union[n]<0)continue;
                JToken active=null;
                foreach(var b in blocs)if(Scalar.Integer(b["leader"])==union[n]){active=b;break;}
                if(!(active?["principles"] is JObject principles))continue;
                foreach(var group in new[]{"internal_trade","market_unification","transport"})
                    if(Scalar.OptionalInteger(principles[group])>0)bonus[n]+=.1;
            }
            return bonus;
        }
    }
}
