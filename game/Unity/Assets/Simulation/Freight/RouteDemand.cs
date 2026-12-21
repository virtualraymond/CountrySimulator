using System;
using System.IO;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // From priced routes to booking order. The pipe contains goods already
    // in transit plus goods bought at the source awaiting freight.
    public static class RouteDemand
    {
        const double Minimum=RouteCosts.MinimumMargin;
        const double Standard=1+Minimum;

        // Price-independent incoming stock, completed on the first day of
        // month-end freight. Waiting stock remains separate from lot totals
        // until the final addition to preserve browser rounding.
        public static JObject Shipments(JObject packet)
        {
            int cells=(int)packet["cells"];
            var pipe=new double[cells];
            using var source=new MemoryStream(Convert.FromBase64String((string)packet["data"]),false);
            using var input=new BinaryReader(source);
            var quantities=new double[(int)packet["keys"]];
            int lots=(int)packet["lots"];
            for (int i=0;i<lots;i++) quantities[input.ReadInt32()]+=input.ReadDouble();
            while (source.Position<source.Length)
            {
                int cell=input.ReadInt32(), key=input.ReadInt32();
                double transit=key<0 ? 0 : quantities[key];
                pipe[cell]=pipe[cell]+transit+input.ReadDouble();
            }
            using var bytes=new MemoryStream();
            using var output=new BinaryWriter(bytes);
            for (int i=0;i<cells;i++) if (pipe[i]!=0)
            {
                output.Write(i);
                output.Write(pipe[i]);
            }
            return new JObject { ["cells"]=cells,
                ["data"]=Convert.ToBase64String(bytes.GetBuffer(),0,(int)bytes.Length) };
        }

        static double PlanBid(BinaryReader input,double growth)
        {
            if (!input.ReadBoolean()) return 0;
            double purse=input.ReadDouble(), yard=input.ReadDouble()*growth;
            double reference=input.ReadDouble(), cycle=input.ReadDouble();
            double normal=input.ReadDouble(), inbound=input.ReadDouble(), shipped=0;
            for (int j=0;j<52;j++) shipped+=input.ReadDouble();
            double pf=Overseas.PurseFactor(purse,yard);
            return pf==0 ? 0 : reference*cycle*Overseas.DepthFactor(shipped+Math.Max(0,inbound),normal)*pf;
        }

        public static JObject Plan(JObject packet, GameTables tables)
        {
            int count=(int)packet["count"], goods=(int)packet["G"];
            int offset=(int)packet["offset"];
            double gold=(double)packet["gold"], initial=(double)packet["startGold"];
            double growth=initial>0 && gold>0 ? gold/initial : 1;
            using var source=new MemoryStream(Convert.FromBase64String((string)packet["data"]),false);
            using var input=new BinaryReader(source);
            var bids=new Dictionary<int,double>();
            source.Position=offset;
            while (source.Position<source.Length) bids.Add(input.ReadInt32(),PlanBid(input,growth));
            source.Position=0;
            var par=new double[(int)packet["N"]];
            for (int n=0;n<par.Length;n++) par[n]=input.ReadDouble();
            var guarantees=(JArray)packet["guarantees"];
            var permitted=new Dictionary<int,int>();
            var rates=new double[count];
            var goodOf=new int[count];
            var order=new List<int>(count);
            using var bytes=new MemoryStream();
            using var output=new BinaryWriter(bytes);
            for (int k=0;k<count;k++)
            {
                int src=input.ReadInt32(), dst=input.ReadInt32(), cell=input.ReadInt32();
                int flags=input.ReadUInt16();
                bool kept=(flags&1)!=0, blocked=(flags&2)!=0, overseasSource=(flags&8192)!=0;
                double flow=(flags&4)!=0 ? input.ReadDouble() : 0;
                double shipped=(flags&8)!=0 ? input.ReadDouble() : flow;
                double prior=(flags&16)!=0 ? input.ReadDouble() : flow;
                double arrived=(flags&128)!=0 ? input.ReadDouble() : flow;
                double avg52=(flags&256)!=0 ? input.ReadDouble() : flow;
                double tariff=(flags&512)!=0 ? input.ReadDouble() : 0;
                double importSubsidy=(flags&1024)!=0 ? input.ReadDouble() : 0;
                double subsidy=(flags&2048)!=0 ? input.ReadDouble() : 0;
                double exportTariff=(flags&4096)!=0 ? input.ReadDouble() : 0;
                double landed=kept ? input.ReadDouble() : 0;
                double margin=!kept ? 0 : cell<0 ? bids[-1-cell]-landed : input.ReadDouble();

                // State routes follow actual shipments. Exports use the annual
                // average and imports use arrivals to avoid counting goods at sea.
                double avg=prior+.25*(shipped-prior);
                double basis=cell<0 ? avg52 : overseasSource ? arrived : avg;
                double conv=src==dst ? Standard : Tariffs.FxRate(par,src,dst)*
                    ((1+tariff-importSubsidy)/(1-Tariffs.ExchangeFee)+Minimum-subsidy+exportTariff);
                int guaranteed=-1;
                if (cell>=0 && guarantees.Count>0)
                {
                    if (!permitted.TryGetValue(cell,out int owner))
                    {
                        owner=Tariffs.GuaranteeOf(tables,guarantees,cell/goods,cell%goods);
                        permitted.Add(cell,owner);
                    }
                    if (owner==src) guaranteed=owner;
                }
                bool plan=kept && !blocked && guaranteed<0;
                if (plan)
                {
                    rates[k]=landed>0 ? margin/landed : margin;
                    goodOf[k]=(cell<0?-1-cell:cell)%goods;
                    order.Add(k);
                }
                int result=(avg!=0?1:0)|(conv!=Standard?2:0)|(guaranteed>=0?4:0)|(basis!=avg?8:0)|
                    (kept ? cell<0 ? 16 : 32 : 0)|(plan ? 64 : kept ? 128 : 0);
                output.Write((byte)result);
                if (avg!=0) output.Write(avg);
                if (conv!=Standard) output.Write(conv);
                if (guaranteed>=0) output.Write(guaranteed);
                if (basis!=avg) output.Write(basis);
                if (kept && cell<0) output.Write(margin);
            }
            if (source.Position!=offset) throw new InvalidDataException("Route demand packet size mismatch");
            order.Sort((a,b)=>{
                if (goodOf[a]!=goodOf[b]) return goodOf[a].CompareTo(goodOf[b]);
                double diff=rates[b]-rates[a];
                return diff>0 ? 1 : diff<0 ? -1 : a.CompareTo(b);
            });
            foreach (int k in order) output.Write(k);
            return new JObject { ["standard"]=Standard,
                ["data"]=Convert.ToBase64String(bytes.GetBuffer(),0,(int)bytes.Length) };
        }
    }
}
