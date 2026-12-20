using System.Linq;
using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Distress exits follow ordinary migration. The household's current age
    // distribution and cash determine its family take and proportional savings.
    public static class Distress
    {
        internal static int Destination(JToken[] profiles,double year,double hand)
        {
            int region = -1;
            double best = 0;
            for (int r = 0; r < profiles.Length; r++)
            {
                double prospect = Emigration.Prospects(profiles[r], year, hand, 1);
                if (prospect > best) { best = prospect; region = r; }
            }
            return region;
        }

        internal static (double Scale,double Child,double Work,double Old,double Amount) Plan(
            int weeks,double sol,double child,double work,double old,double cash,double mf)
        {
            if (weeks < 8 || !(work > 0)) return default;
            double scale = Math.Max(0, Math.Min(1, 1 - sol / 5));
            if (!(scale > 0)) return default;
            double count = .005 * scale * mf * work;
            double ratio = count > 0 ? Math.Min(1, count / work) : 0;
            double a = ratio * child, b = ratio * work, c = .25 * ratio * old;
            double moved = Math.Max(0, Math.Min(a, child)) + Math.Max(0, Math.Min(b, work)) + Math.Max(0, Math.Min(c, old));
            double people = child + work + old;
            return (scale,a,b,c,people>0?Math.Max(0,cash)*moved/people:0);
        }

        public static JObject Run(JObject packet)
        {
            if ((packet["data"] == null || packet["data"].Type==JTokenType.Null)) return new JObject();
            using var input = new BinaryReader(new MemoryStream((byte[])packet["data"]));
            double year = input.ReadDouble(), hand = input.ReadDouble(), mf = input.ReadDouble();
            int region=Destination(packet["profiles"].ToArray(),year,hand);
            if (region < 0) return new JObject();
            using var stream = new MemoryStream();
            using var writer = new BinaryWriter(stream);
            while (input.BaseStream.Position < input.BaseStream.Length)
            {
                int group = input.ReadInt32();
                int weeks = input.ReadByte();
                double sol = input.ReadDouble(), child = input.ReadDouble(), work = input.ReadDouble();
                double old = input.ReadDouble(), cash = Math.Max(0, input.ReadDouble());
                var result=Plan(weeks,sol,child,work,old,cash,mf);
                if(result.Scale<=0)continue;
                writer.Write(group); writer.Write(result.Scale);
                writer.Write(result.Child); writer.Write(result.Work); writer.Write(result.Old);
                writer.Write(result.Amount);
            }
            return new JObject { ["data"] = stream.ToArray(), ["region"] = region };
        }
    }
}
