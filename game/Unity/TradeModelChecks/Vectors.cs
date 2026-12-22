using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

// Every line is one planning instant from the Python reference: inputs and
// the exact orders, import parities and values it chose.
static class TradeVectors
{
    static double N(JToken x) => x.Type==JTokenType.String ? double.PositiveInfinity : (double)x;

    internal static int Run(string file)
    {
        int count=0,bad=0; double worst=0;
        ulong hash=14695981039346656037UL;
        void Hash(double value)
        {
            ulong bits=unchecked((ulong)BitConverter.DoubleToInt64Bits(value));
            for(int b=0;b<8;b++)
            {
                hash=unchecked((hash^(bits&255UL))*1099511628211UL);
                bits>>=8;
            }
        }
        foreach(string line in File.ReadLines(file))
        {
            var j=JObject.Parse(line);
            var s=(JArray)j["cells"]; var q=(JArray)j["routes"];
            var cells=new TradeModel.Cell[s.Count]; var routes=new TradeModel.Route[q.Count];
            for(int i=0;i<cells.Length;i++)
            {
                var x=(JArray)s[i]; ref var c=ref cells[i]; c.Id=i;
                c.Base=N(x[0]);c.Cover=N(x[1]);c.Sales=N(x[2]);c.Local=N(x[3]);c.Output=N(x[4]);c.Idle=N(x[5]);
                c.Cap=double.PositiveInfinity;c.Stock=N(x[6]);c.Held=N(x[7]);c.Position=N(x[8]);c.Price=N(x[9]);
                c.Sea=(int)x[10];c.Flow=N(x[11]);c.Slope=N(x[12]);
            }
            for(int k=0;k<routes.Length;k++)
            {
                var x=(JArray)q[k]; ref var r=ref routes[k];
                r.Src=(int)x[0];r.Dst=(int)x[1];r.Factor=N(x[2]);r.Fixed=N(x[3]);r.Lag=(int)x[4];
                r.PlainFactor=N(x[5]);r.PlainFixed=N(x[6]);r.Guarantee=N(x[7]);if((int)x[8]!=0){cells[r.Src].Leaving=true;cells[r.Dst].Arriving=true;}r.Room=x.Count>9?N(x[9]):double.PositiveInfinity;
            }
            // Embed the good at an offset so index mistakes cannot hide.
            TradeModel.Book(cells,routes,0,routes.Length,new PriceCurve(N(j["cover"]),4),new TradeModel.Scratch());
            double error=0;
            for(int k=0;k<routes.Length;k++)
            {
                Hash(routes[k].Order);
                Hash(routes[k].Landed);
                double want=N(j["orders"][k]);
                error=Math.Max(error,Math.Abs(routes[k].Order-want)/Math.Max(1,Math.Abs(want)));
            }
            for(int i=0;i<cells.Length;i++)
            {
                Hash(cells[i].Parity);
                Hash(cells[i].Value);
                double want=N(j["values"][i]);
                error=Math.Max(error,Math.Abs(cells[i].Value-want)/Math.Max(1e-9,Math.Abs(want)));
            }
            count++;
            if(!(error<1e-6)){ if(bad++<5){Console.WriteLine($"case {j["id"]}: difference {error}"); if(count==1)Console.WriteLine(string.Join(" ",routes.Select((r,k)=>$"{k}:{r.Order:0.###}/{(double)j["orders"][k]:0.###}")));} }
            if(error>worst)worst=error;
        }
        Console.WriteLine($"{count} planning cases, {bad} different, largest relative difference {worst:g3}, exact results {hash:x16}");
        return bad==0?0:1;
    }
}
