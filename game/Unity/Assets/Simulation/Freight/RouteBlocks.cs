using System;
using System.IO;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class RouteBlocks
    {
        // Cache only border rules. Closed legs vary even between two routes
        // buying the same good from the same state.
        public static JObject Check(JObject packet, GameTables tables)
        {
            var overrides=(JArray)packet["overrides"];
            var exceptions=(JArray)packet["exceptions"];
            var closed=(string)packet["closed"] is string encoded ? Convert.FromBase64String(encoded) : null;
            bool border=exceptions.Count!=0, stateBan=false, guarantees=false;
            foreach (JObject rule in overrides)
            {
                string kind=(string)rule["kind"];
                if (kind=="guarantee") guarantees=true;
                if (kind=="export_ban" && (string)rule["state"]!=null) stateBan=true;
                if (kind=="embargo" || kind=="export_ban") border=true;
            }
            var policy=new Dictionary<(int from,int to,int state,int good),byte>();
            var supply=new Dictionary<(int state,int good),int>();
            int count=(int)packet["count"];
            bool dropped=false;
            using var source=new MemoryStream(Convert.FromBase64String((string)packet["data"]),false);
            using var input=new BinaryReader(source);
            using var target=new MemoryStream(count);
            using var output=new BinaryWriter(target);
            for (int i=0;i<count;i++)
            {
                bool active=input.ReadByte()!=0;
                int owner=-1,from=-1;
                byte code=0;
                if (border || guarantees)
                {
                    int src=input.ReadInt32(), dst=input.ReadInt32(), good=input.ReadInt32();
                    from=input.ReadInt32();
                    int to=input.ReadInt32();
                    if (guarantees && dst>=0 && !supply.TryGetValue((dst,good),out owner))
                    {
                        owner=Tariffs.GuaranteeOf(tables,overrides,dst,good);
                        supply.Add((dst,good),owner);
                    }
                    if (border && from!=to && (active || owner>=0))
                    {
                        var key=(from,to,stateBan ? Math.Max(src,-1) : -1,good);
                        if (!policy.TryGetValue(key,out code))
                        {
                            code=Tariffs.BlockedBy(tables,overrides,exceptions,null,from,to,src,good,null) switch
                            {
                                null => 0, "embargo_good" => 1, "embargo" => 2, "export_ban" => 3,
                                var other => throw new InvalidDataException("Unknown route block "+other)
                            };
                            policy.Add(key,code);
                        }
                    }
                }
                if (closed!=null)
                {
                    int legs=input.ReadInt32();
                    for (int j=0;j<legs;j++)
                    {
                        int leg=input.ReadInt32(), mode=input.ReadByte();
                        if (code==0 && mode<=RouteUnits.Rail && (uint)leg<closed.Length && closed[leg]!=0)
                            code=4;
                    }
                }
                // A guarantee keeps all routes to the market alive. Only the
                // guaranteeing country's own suppliers get booking priority.
                if (!active && owner<0)
                {
                    output.Write((byte)255);
                    dropped=true;
                    continue;
                }
                bool guaranteed=owner>=0 && owner==from;
                output.Write((byte)(code|(guaranteed?128:0)));
                if (guaranteed) output.Write(owner);
            }
            if (source.Position!=source.Length) throw new InvalidDataException("Route restriction packet length mismatch");
            return new JObject { ["mayBlock"]=border || closed!=null, ["dropped"]=dropped,
                ["data"]=Convert.ToBase64String(target.GetBuffer(),0,(int)target.Length) };
        }
    }
}
