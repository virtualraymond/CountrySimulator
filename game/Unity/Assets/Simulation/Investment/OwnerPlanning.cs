using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class OwnerPlanning
    {
        public static JObject Run(JObject packet)
        {
            switch ((string)packet["mode"])
            {
                case "rank": return Rank(packet);
                case "candidates":
                    var bytes=Convert.FromBase64String((string)packet["data"]);
                    var order=Enumerable.Range(0,bytes.Length/8).OrderByDescending(i=>BitConverter.ToDouble(bytes,i*8));
                    return new JObject { ["order"]=new JArray(order) };
                case "pool":
                    var amounts=new JArray();
                    foreach (var row in packet["rows"])
                    {
                        double value=(double)row[0]-(double)row[1]-(double)row[2];
                        double? old=(double?)row[3];
                        amounts.Add(old.HasValue ? old.Value+(value-old.Value)*(1.0/13) : value);
                    }
                    return new JObject { ["amounts"]=amounts };
                case "compact":
                    var loans=new HashSet<int>(packet["loans"].Values<int>());
                    var kept=new JArray();
                    int i=0;
                    foreach(var row in packet["sites"])
                    {
                        if (!(bool)row[0] && !(bool)row[1] || loans.Contains(i) ||
                            !((double?)row[2] is double cash && Math.Abs(cash)<=1e-9)) kept.Add(i);
                        i++;
                    }
                    return new JObject { ["kept"]=kept };
                default: throw new InvalidDataException("Unknown investment operation");
            }
        }

        // Sort in current queue order on ties, including after a neighbouring
        // project changes the forecast. Method changes have infinite priority.
        static JObject Rank(JObject p)
        {
            var rng=p["rng"] is JArray state ? new RandomStreams.Stream(state.Values<uint>().ToArray()) : null;
            var types=new Dictionary<int,double>();
            var states=new Dictionary<int,double>();
            double Draw(Dictionary<int,double> cache,int key,double width)
            {
                if(!cache.TryGetValue(key,out double value))
                    cache[key]=value=rng==null?1:rng.Range(1-width,1+width);
                return value;
            }
            using var input=new MemoryStream(Convert.FromBase64String((string)p["data"]));
            using var reader=new BinaryReader(input);
            using var output=new MemoryStream();
            using var writer=new BinaryWriter(output);
            var items=new List<(int index,double ret,double variation,double score)>();
            while(input.Position<input.Length)
            {
                int type=reader.ReadInt32(), stateId=reader.ReadInt32();
                double ret=reader.ReadDouble(), score=reader.ReadDouble(), variation=reader.ReadDouble();
                if(type>=0) variation=Draw(types,type,.2)*Draw(states,stateId,.0075);
                items.Add((items.Count,ret,variation,score*variation));
            }
            foreach(var item in items.OrderByDescending(x=>x.score).ThenByDescending(x=>x.ret))
            {
                writer.Write(item.index);
                writer.Write(item.variation);
                writer.Write(item.score);
            }
            return new JObject { ["data"]=Convert.ToBase64String(output.ToArray()),
                ["rng"]=rng==null?null:new JArray(rng.Capture()) };
        }
    }
}
