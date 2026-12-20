using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Numeric values travel as IEEE doubles. Building ids are resolved by
    // index when the player returns an explanation to the campaign.
    public static class DecisionTransfer
    {
        static readonly string[] Fields = { "wage","idleSales","revE","costE","wageWk","vacWk" };
        public static JObject Decode(JObject packet)
        {
            using var bytes=new MemoryStream(Convert.FromBase64String((string)packet["data"]));
            using var r=new BinaryReader(bytes);
            var rows=new JArray();
            while(bytes.Position<bytes.Length)
            {
                int index=r.ReadInt32(),flags=r.ReadByte();
                var row=new JObject { ["b"]=index,["id"]=index,["cool"]=r.ReadInt32(),["hireWait"]=r.ReadInt32() };
                rows.Add(row);
                if((flags&1)!=0)
                {
                    row["ladder"]=r.ReadDouble();row["stateWage"]=r.ReadDouble();
                    int mean=r.ReadInt32();
                    if(mean>=0) row["meanIndex"]=mean;
                    continue;
                }
                row["subsidised"]=(flags&2)!=0;
                row["pm"]=(flags&4)!=0;
                row["wage"]=r.ReadDouble();
                row["floor"]=r.ReadDouble();
                row["m"]=r.ReadDouble();
                row["res"]=r.ReadDouble();
                row["rho"]=r.ReadDouble();
                row["capacity"]=r.ReadDouble();
                row["rev"]=r.ReadDouble();row["cost"]=r.ReadDouble();
                row["sold"]=r.ReadDouble();row["grewLv"]=r.ReadDouble();
                row["opened"]=r.ReadInt32();row["grewWeek"]=r.ReadInt32();
                row["wageWk"]=r.ReadInt32();row["coverShortWk"]=r.ReadInt32();
                row["vacWk"]=r.ReadInt32();row["hireFail"]=r.ReadInt32();
                bool under=(flags&8)!=0;
                var dm=new JObject { ["under"]=under,["m"]=r.ReadDouble(),["wageShare"]=r.ReadDouble() };
                if (under){dm["rev"]=r.ReadDouble();dm["cost"]=r.ReadDouble();}
                row["dm"]=dm;
                if((flags&16)!=0)row["tau"]="hold";
                if((flags&32)!=0)row["tau"]=r.ReadDouble();
            }
            return new JObject { ["week"]=packet["week"],["test"]=packet["test"],["native"]=true,["rows"]=rows };
        }

        public static JObject Encode(JObject result)
        {
            using var bytes=new MemoryStream();
            using var writer=new BinaryWriter(bytes);
            foreach(JObject patch in result["rows"])
            {
                var fields=patch["fields"];
                var cut=patch["cut"] as JArray;
                int mask=cut==null?0:1;
                if(fields["floorWk"]?.Type==JTokenType.Null)mask|=2;
                for(int j=0;j<Fields.Length;j++)if(fields[Fields[j]]!=null)mask|=4<<j;
                writer.Write((int)patch["b"]);writer.Write((byte)mask);
                writer.Write((int)fields["cool"]);writer.Write((int)fields["hireWait"]);
                if((mask&2)==0)writer.Write((double)fields["floorWk"]);
                foreach(string field in Fields)if(fields[field]!=null)writer.Write((double)fields[field]);
                foreach(var q in patch["req"])writer.Write((double)q);
                if(cut!=null)foreach(var q in cut)writer.Write((double)q);
            }
            result.Remove("rows");
            result["data"]=Convert.ToBase64String(bytes.ToArray());
            return result;
        }
    }
}
