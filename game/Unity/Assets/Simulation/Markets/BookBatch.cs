using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation.Markets
{
    // Batches preserve posting order. Holders, tags and ledger writes remain on
    // the caller's posted books. The same scratch book is reused for each solve.
    public static class BookBatch
    {
        static readonly string[] Tokens = { "hh_staple", "state", "industry", "other" };

        public static JObject Run(JObject packet, Action<OrderBook> onBook = null)
        {
            using var source = new MemoryStream(Convert.FromBase64String((string)packet["data"]), false);
            using var input = new BinaryReader(source);
            int count = input.ReadInt32();
            bool locked=(int?)packet["freightVersion"]==1;
            using var bytes = new MemoryStream();
            using var output = new BinaryWriter(bytes);
            bytes.Position = count * 4;
            var book = new OrderBook();
            bool ration = false;
            double amount = 0, min = 0, max = 0;
            void Record(object context, OrderBook _, EconomicSystem law, double shortage, double low, double high)
            {
                ration = true;
                amount = shortage;
                min = low;
                max = high;
            }
            var policy = new RationPolicy { OnRation = Record };
            for (int k = 0; k < count; k++)
            {
                int state = input.ReadInt32(), item = input.ReadInt32(), buyers = input.ReadInt32(), sellers = input.ReadInt32();
                byte flags = input.ReadByte();
                bool service = (flags & 1) != 0, fixedPrice = (flags & 2) != 0;
                book.Reset(state, item, service);
                ration = false;
                if (fixedPrice)
                {
                    for (int i = 0; i < buyers; i++) book.AddBuy(Holder.None, -1, input.ReadDouble(), 0, 0);
                    for (int j = 0; j < sellers; j++) book.AddSell(Holder.None, -1, input.ReadDouble());
                    book.ClearFixed();
                }
                else
                {
                    policy.Law = (EconomicSystem)input.ReadByte();
                    policy.Staple = (flags & 4) != 0;
                    double basis = input.ReadDouble(), cover = input.ReadDouble(), eta = input.ReadDouble();
                    double current = input.ReadDouble(), cap = input.ReadDouble(), floor = input.ReadDouble();
                    int ranks = input.ReadInt32();
                    policy.PlanOrder = ranks < 0 ? null : new string[ranks];
                    for (int i = 0; i < ranks; i++)
                    {
                        int rank = input.ReadByte();
                        policy.PlanOrder[i] = rank < Tokens.Length ? Tokens[rank] : "";
                    }
                    int blocked = input.ReadInt32();
                    policy.BlockedBuildings = blocked > 0 ? new HashSet<int>() : null;
                    for (int i = 0; i < blocked; i++) policy.BlockedBuildings.Add(input.ReadInt32());
                    for (int i = 0; i < buyers; i++)
                    {
                        var type = (Holder)input.ReadByte();
                        var cls = (BuyerClass)input.ReadByte();
                        int building = input.ReadInt32();
                        book.AddBuy(type, -1, input.ReadDouble(), input.ReadDouble(), cls, building: building);
                    }
                    for (int j = 0; j < sellers; j++)
                    {
                        // Trend has zero weight under the current browser rule.
                        double quantity = input.ReadDouble(), sales = input.ReadDouble(), anchor = input.ReadDouble();
                        book.AddSell(Holder.None, -1, quantity, sales: sales, anchor: anchor, output: input.ReadDouble());
                    }
                    book.ClearUniform(basis, new PriceCurve(cover, eta, service), policy, current, cap, floor,
                        bookedPrice:service && locked ? current : null);
                }
                if (book.BuyCount != buyers || book.SellCount != sellers)
                    throw new InvalidDataException("Nonpositive posted market order");
                int offset = checked((int)bytes.Position);
                bytes.Position = k * 4;
                output.Write(offset);
                bytes.Position = offset;
                output.Write(state); output.Write(item); output.Write(buyers); output.Write(sellers);
                output.Write((byte)(flags | (ration ? 32 : 0)));
                if (!fixedPrice)
                {
                    output.Write(book.Price); output.Write(book.NormalTotal);
                    if ((flags & 8) != 0)
                        foreach (var seller in book.Sellers) output.Write(seller.Offered);
                    output.Write(book.OfferAtPrice.Value);
                    if (ration)
                    {
                        output.Write((byte)policy.Law);
                        output.Write(amount); output.Write(min); output.Write(max);
                        if ((flags & 16) != 0)
                            foreach (var buyer in book.Buyers) output.Write(buyer.Wanted);
                    }
                }
                foreach (var buyer in book.Buyers) output.Write(buyer.Got);
                if (!fixedPrice)
                {
                    output.Write(book.Rationed); output.Write(book.SoldTotal); output.Write(book.ShelfLeft);
                }
                foreach (var seller in book.Sellers) output.Write(seller.Got);
                onBook?.Invoke(book);
            }
            if (source.Position != source.Length) throw new InvalidDataException("Extra market orders");
            return new JObject { ["data"] = Convert.ToBase64String(bytes.GetBuffer(), 0, (int)bytes.Length) };
        }
    }
}
