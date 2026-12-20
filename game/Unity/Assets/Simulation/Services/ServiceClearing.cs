using System;
using System.IO;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class ServiceClearing
    {
        public static JObject Run(JObject packet)
        {
            using var bytes = new MemoryStream();
            using var output = new BinaryWriter(bytes);
            var result = BookBatch.Run(packet, book =>
            {
                if (!book.IsService) throw new InvalidDataException("Expected service orders");
                // Construction is reallocated to the project queue before recording.
                if (!book.OfferAtPrice.HasValue) return;
                // Sum in buyer order. Seller revenue totals can differ by rounding.
                double sold = 0;
                foreach (ref readonly var order in book.Buyers) sold += order.Got;
                output.Write(sold);
                output.Write(book.BuyTotal > 0 ? sold / book.BuyTotal : 1);
            });
            result["services"] = Convert.ToBase64String(bytes.ToArray());
            return result;
        }
    }
}
