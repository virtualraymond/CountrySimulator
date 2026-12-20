using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Overseas
    {
        const int Window = 52;
        const double Thin = .5, Step = 1.0/13;
        static readonly string[] Acts = { "normal", "glut", "thin_purse", "barter" };

        struct Cell
        {
            internal int Side, Status;
            internal double Cycle, Reference, Price, Normal, Pool, Refill, Volume;
        }

        public static double DepthFactor(double shipped, double normal)
        {
            if (!(normal>0)) return shipped>0 ? .4 : 1;
            double over=shipped/normal-1;
            return over<=0 ? 1 : Math.Max(.4,1-.3*over);
        }

        public static double AskFactor(double bought, double normal)
        {
            if (!(normal>0)) return 1.75;
            double over=bought/normal-1;
            return over<=0 ? 1 : 1+.3*over;
        }

        public static double PurseFactor(double purse, double normal)
        {
            if (!(normal>0)) return 1;
            double share=purse/normal;
            if (share<.2) return 0;
            if (share<Thin) return .5+share;
            if (share>1/Thin) return share/(Thin*share+1);
            return 1;
        }

        static Cell ReadCell(BinaryReader input, int head, bool cycling)
        {
            Cell c=default;
            c.Side=input.ReadSByte();
            if (cycling || c.Side!=0) c.Cycle=input.ReadDouble();
            if (c.Side==0) return c;
            c.Reference=input.ReadDouble();
            c.Price=input.ReadDouble();
            c.Normal=input.ReadDouble();
            double initial=0;
            if (c.Side<0)
            {
                initial=input.ReadDouble();
                c.Pool=input.ReadDouble();
            }
            c.Status=input.ReadByte();
            int prefix=input.ReadByte();
            double first=input.ReadDouble();
            // Omit the expired head, summing in slot order even when the
            // opening history is constant. Multiplication changes the sum.
            for (int k=0;k<Window;k++)
            {
                double amount=k<prefix ? first : input.ReadDouble();
                if (k!=head) c.Volume+=amount;
            }
            if (c.Side<0)
            {
                if (initial>0) c.Normal=Math.Max(initial,c.Normal+(c.Volume-c.Normal)/Window);
                double add=Math.Min(c.Normal/Window,c.Normal/2-c.Pool);
                if (add>0) { c.Pool+=add; c.Refill=add; }
            }
            return c;
        }

        static void PassOn(Cell[] cells, int goods, double growth, double[] purse, double[] yard)
        {
            double total=0;
            foreach (double y in yard) total+=Math.Max(0,y);
            if (!(total>0)) return;
            for (int r=0;r<purse.Length;r++)
            {
                if (yard[r]>0) continue;
                double sales=0;
                for (int g=0;g<goods;g++)
                {
                    var c=cells[r*goods+g];
                    if (c.Side<0) sales+=c.Volume*c.Reference;
                }
                double sellerYard=2*sales*growth, excess=purse[r]-sellerYard/Thin;
                if (!(sellerYard>0) || !(excess>0)) continue;
                purse[r]-=excess;
                for (int q=0;q<purse.Length;q++)
                    if (yard[q]>0) purse[q]+=excess*yard[q]/total;
            }
        }

        public static JObject Weekly(JObject packet, GameTables tables)
        {
            int regions=(int)packet["regions"], goods=(int)packet["goods"];
            int head=(int)packet["week"]%Window;
            bool cycle=(bool)packet["cycle"];
            double gold=(double)packet["gold"], start=(double)packet["startGold"];
            double growth=start>0 && gold>0 ? gold/start : 1;
            var purse=new double[regions];
            var yard=new double[regions];
            var cells=new Cell[regions*goods];
            using var source=new MemoryStream(Convert.FromBase64String((string)packet["data"]),false);
            using var input=new BinaryReader(source);
            for (int r=0;r<regions;r++)
            {
                purse[r]=input.ReadDouble();
                yard[r]=input.ReadDouble()*growth;
            }
            for (int i=0;i<cells.Length;i++) cells[i]=ReadCell(input,head,cycle);
            if (source.Position!=source.Length) throw new InvalidDataException("Overseas input length mismatch");

            var reasons=new JArray();
            var result=new JObject { ["head"]=head, ["reasons"]=reasons };
            if (cycle)
            {
                var saved=new Dictionary<string,uint[]>();
                if (packet["stream"] is JArray words) saved["overseas"]=words.ToObject<uint[]>();
                var random=new RandomStreams((string)packet["seed"],saved);
                var stream=random["overseas"];
                double phi=DMath.Pow(2,-1.0/156), sd=.15*Math.Sqrt(1-phi*phi);
                // Inactive cells still draw in dense region/good order.
                for (int i=0;i<cells.Length;i++)
                    cells[i].Cycle=1+(cells[i].Cycle-1)*phi+sd*stream.Normal();
                result["stream"]=new JArray(random.Capture()["overseas"]);
            }
            PassOn(cells,goods,growth,purse,yard);
            using var bytes=new MemoryStream();
            using var output=new BinaryWriter(bytes);
            foreach (double amount in purse) output.Write(amount);
            for (int r=0;r<regions;r++)
            {
                double pf=PurseFactor(purse[r],yard[r]);
                double purseShare=yard[r]>0 ? purse[r]/yard[r] : 1;
                for (int g=0;g<goods;g++)
                {
                    var c=cells[r*goods+g];
                    if (cycle) output.Write(c.Cycle);
                    if (c.Side==0) continue;
                    int status=0;
                    double target, shipped=0;
                    if (c.Side>0)
                    {
                        shipped=c.Volume;
                        double depth=DepthFactor(shipped,c.Normal);
                        target=c.Reference*c.Cycle*depth*pf;
                        status=pf==0 ? 3 : pf<1 ? 2 : depth<.9 ? 1 : 0;
                    }
                    else target=c.Reference*c.Cycle*AskFactor(c.Volume,c.Normal);
                    double price=c.Price+Step*(target-c.Price);
                    output.Write(price);
                    output.Write((byte)status);
                    if (c.Side<0)
                    {
                        output.Write(c.Normal);
                        output.Write(c.Pool);
                        output.Write(c.Refill);
                    }
                    if (status==c.Status) continue;
                    reasons.Add(JObject.FromObject(new {
                        kind="overseas",
                        actor=new { type="region", id=(string)tables["overseas_regions"][r]["id"] },
                        act=Acts[status],
                        target=new { type="good", id=(string)tables["goods"][g]["id"] },
                        amount=price,
                        because=new[] {
                            new { factor="shipped_share", value=c.Normal>0 ? shipped/c.Normal : 0 },
                            new { factor="purse_share", value=purseShare }
                        }
                    }));
                }
            }
            result["data"]=Convert.ToBase64String(bytes.GetBuffer(),0,(int)bytes.Length);
            return result;
        }
    }
}
