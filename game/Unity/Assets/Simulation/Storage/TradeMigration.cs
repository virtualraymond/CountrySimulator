using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class TradeMigration
    {
        static int[] Values(JToken input)
        {
            if (input is JArray list) return list.ToObject<int[]>();
            if (!(input is JObject encoded)) return Array.Empty<int>();
            var values=SaveArrays.Decode(encoded);
            var result=new int[values.Length];
            for (int i=0;i<result.Length;i++) result[i]=Convert.ToInt32(values.GetValue(i));
            return result;
        }

        static JArray Retain(JArray indices,HashSet<int> removed)
        {
            var keep=new JArray();
            for (int i=0;i<indices.Count;i++)
            {
                var id=indices[i];
                if (id.Type==JTokenType.Integer && removed.Contains((int)id)) continue;
                keep.Add(i);
            }
            return keep;
        }

        public static JObject Run(JObject packet)
        {
            int goods=(int)packet["goods"],never=(int)packet["never"];
            var laws=Values(packet["laws"]);
            var imports=Values(packet["imports"]);
            var exports=Values(packet["exports"]);
            var reply=new JObject();
            var importEdits=new JArray();
            var exportEdits=new JArray();

            // Old exceptions are resolved before law caps. Converting a
            // protection order and then prohibiting it resets its cooldown
            // even if the cell had initially been zero.
            if ((bool)packet["legacy"] && packet["exceptions"] is JArray exceptions)
            {
                var keep=new JArray();
                for (int i=0;i<exceptions.Count;i++)
                {
                    var x=exceptions[i];
                    string kind=(string)x[0];
                    if (kind!="protect" && kind!="subsidise") { keep.Add(i); continue; }
                    int n=(int)x[1],g=(int)x[2];
                    if (n<0 || g<0) continue;
                    int index=n*goods+g;
                    bool protect=kind=="protect";
                    var levels=protect?imports:exports;
                    if (index>=levels.Length) continue;
                    levels[index]=protect?2:-1;
                    (protect?importEdits:exportEdits).Add(new JArray(index,levels[index]));
                }
                if (keep.Count!=exceptions.Count) reply["exceptions"]=keep;
            }

            var free=new HashSet<int>();
            for (int n=0;n<laws.Length;n++)
            {
                var caps=packet["caps"][laws[n]];
                if ((double)caps["impT"]==0) free.Add(n);
                void Clear(int[] levels,JArray edits,string duty,string subsidy)
                {
                    double up=(double)caps[duty],down=(double)caps[subsidy];
                    if (up>0 && down>0) return;
                    int end=Math.Min(levels.Length,(n+1)*goods);
                    for (int i=n*goods;i<end;i++)
                    {
                        if (levels[i]==0 || (levels[i]>0?up:down)>0) continue;
                        edits.Add(new JArray(i,0,never));
                    }
                }
                Clear(imports,importEdits,"impT","impS");
                Clear(exports,exportEdits,"expT","expS");
            }
            reply["imports"]=importEdits;
            reply["exports"]=exportEdits;
            if (free.Count>0)
            {
                if (packet["aimed"] is JArray aimed) reply["aimed"]=Retain(aimed,free);
                if (packet["wars"] is JArray wars) reply["wars"]=Retain(wars,free);
            }
            // A scalar reset avoids shipping the full nation × state × good matrix.
            if ((bool)packet["reset"]) reply["soldAvg"]=-1;
            return reply;
        }
    }
}
