using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation.Markets
{
    public static class GoodsBooks
    {
        static readonly string[] Fields = {
            "exportAvg","seedWaitAvg","recurring","useWait","buildingUse","localWanted","localWait",
            "budgetGap","bidGap","supply","sellOrd","bldWait","expWait","demand","buyLocal","fill","hhFill",
            "lastPrice","price","pe","flowAvg"
        };

        public static JObject Run(JObject packet)
        {
            using var source=new MemoryStream(Convert.FromBase64String((string)packet["history"]),false);
            using var input=new BinaryReader(source);
            using var stream=new MemoryStream();
            using var output=new BinaryWriter(stream);
            var cell=new MarketState();
            var extra=Array.Empty<double>();
            var result=BookBatch.Run(packet,book=>{
                cell.Base[0]=input.ReadDouble();
                double cover=input.ReadDouble();
                cell.Price[0]=input.ReadDouble();
                cell.Expected[0]=input.ReadDouble();
                cell.Column("flowAvg")[0]=input.ReadDouble();
                cell.Column("exportAvg")[0]=input.ReadDouble();
                cell.Column("seedWaitAvg")[0]=input.ReadDouble();
                cell.Band[0]=input.ReadSByte();
                if(extra.Length<book.BuyCount) extra=new double[book.BuyCount];
                for(int i=0;i<book.BuyCount;i++) extra[i]=input.ReadDouble();
                cell.RecordMarket(book,useOrSeed:extra);
                cell.UpdatePrice(book,cover);
                foreach(string field in Fields) output.Write(cell.Column(field)[0]);
                output.Write(cell.Band[0]);
            });
            if(source.Position!=source.Length) throw new InvalidDataException("Extra goods market history");
            result["reports"]=Convert.ToBase64String(stream.ToArray());
            return result;
        }
    }
}
