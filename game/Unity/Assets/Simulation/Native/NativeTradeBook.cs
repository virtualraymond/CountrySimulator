using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeTrade
    {
        public static TradeBook Book(NativeWorld w)
        {
            var t=NativeData.Tables(w.Data);
            var state=w.State;
            var nations=state["nations"];
            var diplo=state["diplo"] as JObject;
            var ocean=(state["continent"] as JObject)?["overseas"] as JObject;
            T[] A<T>(JToken field) => field is JObject ? w.Column<T>(field) : (field as JArray)?.ToObject<T[]>();
            var book=new TradeBook(t["goods"].Count,t["nations"].Count) {
                Nation=A<int>(state["states"]["nation"]),Expected=A<double>(state["markets"]["pe"]),
                Par=A<double>(nations["par"]),
                OverseasSide=A<sbyte>(ocean?["side"]),OverseasPrice=A<double>(ocean?["price"]),
                Law=A<sbyte>(nations["tariffLevel"]),ImportLevel=A<sbyte>(nations["tariffImp"]),
                ExportLevel=A<sbyte>(nations["tariffExp"]),Union=A<sbyte>(diplo?["union"]),
                Agreements=A<byte>(diplo?["agree"])
            };
            if(state["trade"]["exceptions"] is JArray exceptions)
                foreach(var e in exceptions)
                    if(Scalar.Text(e["kind"])=="embargo")
                        book.Embargoes.Add((t["nations"].IndexOf(Scalar.Text(e["nation"])),t["goods"].IndexOf(Scalar.Text(e["good"]))));
            if(diplo?["warPts"] is JArray points)
                foreach(var e in points)
                    book.WarPoints.Add((Scalar.Integer(e["importer"]),Scalar.Integer(e["exporter"]),Scalar.Integer(e["good"])));
            return book;
        }
    }
}
