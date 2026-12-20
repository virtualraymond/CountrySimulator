using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class SwitchCandidates
    {
        // A different recipe may change secondary groups. It may not change
        // power or climb a technique ladder. Two fuel techniques are peers.
        readonly struct Mix
        {
            readonly int type, technique, power;
            readonly bool fuel, river;
            public Mix(JToken row)
            {
                type=(int)row[0]; technique=(int)row[1]; power=(int)row[2];
                fuel=(bool)row[3]; river=(bool)row[4];
            }
            public bool Allows(Mix next,bool hasRiver) =>
                type==next.type && power==next.power && (technique==next.technique || fuel && next.fuel)
                && (!next.river || hasRiver);
        }

        static JObject Alternatives(JObject packet)
        {
            var mixes=packet["mixes"].Select(x=>new Mix(x)).ToArray();
            var catalog=packet["catalog"].ToObject<int[][][]>();
            var available=new JArray();
            foreach (var row in packet["rows"])
            {
                int current=(int)row[2],recipe=(int)row[3];
                bool river=(bool)row[4];
                if (current<0) continue;
                var ids=new JArray();
                foreach (var option in catalog[(int)row[1]])
                {
                    int next=option[0];
                    if (next<0 || next==current || option[1]==recipe) continue;
                    if (mixes[current].Allows(mixes[next],river)) ids.Add(option[2]);
                }
                if (ids.Count>0) available.Add(new JArray(row[0],ids));
            }
            return new JObject { ["available"]=available };
        }

        static BinaryReader Reader(JToken data) =>
            new BinaryReader(new MemoryStream(Convert.FromBase64String((string)data),false));

        static JObject Select(JObject packet)
        {
            // Hosted factories determine local know-how, while proposals
            // follow the owner, including factories across the border.
            var total=new Dictionary<int,double>();
            var byRecipe=new Dictionary<(int,int),double>();
            using var levels=Reader(packet["levels"]);
            while (levels.BaseStream.Position<levels.BaseStream.Length)
            {
                int type=(int)levels.ReadDouble(),recipe=(int)levels.ReadDouble();
                double capacity=levels.ReadDouble();
                total.TryGetValue(type,out double count);
                byRecipe.TryGetValue((type,recipe),out double on);
                total[type]=count+capacity;
                byRecipe[(type,recipe)]=on+capacity;
            }
            using var quotes=Reader(packet["quotes"]);
            using var data=new MemoryStream();
            using var writer=new BinaryWriter(data);
            while (quotes.BaseStream.Position<quotes.BaseStream.Length)
            {
                int b=(int)quotes.ReadDouble(),type=(int)quotes.ReadDouble();
                double current=quotes.ReadDouble(),gain=0;
                int count=(int)quotes.ReadDouble(),best=-1,recipe=-1;
                for (int i=0;i<count;i++)
                {
                    int option=(int)quotes.ReadDouble(),r=(int)quotes.ReadDouble();
                    double annual=(quotes.ReadDouble()-current)*52;
                    if (!(annual>gain)) continue; // strict, keep the first equal gain
                    gain=annual;
                    recipe=r;
                    best=option;
                }
                if (best<0) continue;
                total.TryGetValue(type,out double all);
                byRecipe.TryGetValue((type,recipe),out double on);
                writer.Write(b);
                writer.Write(best);
                writer.Write(gain);
                writer.Write(all>0?on/all:0);
            }
            return new JObject { ["selected"]=Convert.ToBase64String(data.GetBuffer(),0,(int)data.Length) };
        }

        public static JObject Run(JObject packet) =>
            packet["quotes"]==null ? Alternatives(packet) : Select(packet);
    }
}
