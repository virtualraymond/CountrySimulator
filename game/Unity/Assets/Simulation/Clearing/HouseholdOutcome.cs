using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Weekly outcomes before mix adjustment, labour reporting and population changes.
    public static class HouseholdOutcome
    {
        static string Availability(string data, int n)
        {
            byte[] bytes = Convert.FromBase64String(data);
            if (bytes.Length != n + (n + 7) / 8) throw new InvalidDataException("Invalid supply dimensions");
            for (int i = 0; i < n; i++)
            {
                bool supplied = (bytes[n + (i >> 3)] & (1 << (i & 7))) != 0;
                bytes[i] = (byte)(supplied ? 4 : Math.Max(0, bytes[i] - 1));
            }
            return Convert.ToBase64String(bytes, 0, n);
        }

        static string Encode(double[] values)
        {
            var bytes = new byte[values.Length * 8];
            Buffer.BlockCopy(values, 0, bytes, 0, bytes.Length);
            return Convert.ToBase64String(bytes);
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            var prices = HouseholdBudget.PricesFor(tables);
            int states = (int)packet["states"], count = states * prices.NP;
            var result = new JObject
            {
                ["avail"] = Availability((string)packet["goods"], states * tables["goods"].Count),
                ["availK"] = Availability((string)packet["services"], states * prices.NK)
            };
            if (packet["heads"] == null) return result;
            double[] Read(string key, int n)
            {
                var data = Convert.FromBase64String((string)packet[key]);
                if (data.Length != 8 * n) throw new InvalidDataException("Invalid household column " + key);
                var values = new double[n];
                Buffer.BlockCopy(data, 0, values, 0, data.Length);
                return values;
            }
            var mask = (packet["mask"]?.Type is null or JTokenType.Null ? null : (byte[])packet["mask"]);
            var output=Calculate(states,prices,Read,packet["fE"]!=null,mask,mask==null?null:packet["v3Pkg"].ToObject<double[]>());
            foreach (var c in output) result[c.Key]=Encode(c.Value);
            return result;
        }

        internal static Dictionary<string,double[]> Calculate(int states,HouseholdPrices prices,
            Func<string,int,double[]> Read,bool hasFed,byte[] mask,double[] package)
        {
            int count=states*prices.NP;
            var heads = Read("heads", count);
            var cpi = Read("cpi", states);
            var fed = !hasFed ? null : Read("fE", count);
            var home = Read("eatG", count);
            var ordered = Read("stapleQ", count);
            var need = Read("stapleNeed", count);
            var got = Read("stapleGot", count);
            var spent = Read("spent", count);
            var wages = Read("svcPaid", count);
            var homeValue = Read("homeValue", count);
            var costs = Read("C", count * 4);
            var curves = mask == null ? null : Read("curves", count * 100);
            var plan = mask == null ? null : new HouseholdPlan(Array.Empty<double>(), 0, prices.Hps, package);
            var fill = new double[count];
            var level = new double[count];
            var real = new double[count];
            var basket = new HouseholdPlan.Basket(new double[4]);
            var curve = new HouseholdPlan.Basket(null, new double[100]);
            for (int i = 0; i < count; i++)
            {
                // Families unable to order their staple ration still experience hunger.
                double food = Math.Max(ordered[i] + home[i], need[i]);
                fill[i] = food > 0 ? Math.Min(1, (got[i] + home[i]) / food) : 1;
                if (fed != null) fed[i] += .25 * (fill[i] - fed[i]);
                if (!(heads[i] > 0)) continue;
                double actual = spent[i] + wages[i] + homeValue[i];
                if (mask != null && mask[i] != 0)
                {
                    Array.Copy(curves, i * 100, curve.Curve, 0, 100);
                    level[i] = plan.LamOfWl(plan.LevelOfCost(curve, actual));
                }
                else
                {
                    Array.Copy(costs, i * 4, basket.Values, 0, 4);
                    level[i] = HouseholdPlan.LevelOf(actual, basket);
                }
                double index = cpi[i / prices.NP];
                real[i] = actual / heads[i] * (52d / 12) / (index > 0 ? index : 1);
            }
            var result=new Dictionary<string,double[]>(4) { ["foodFill"]=fill, ["level"]=level, ["realSpend"]=real };
            if (fed!=null) result["fE"]=fed;
            return result;
        }
    }
}
