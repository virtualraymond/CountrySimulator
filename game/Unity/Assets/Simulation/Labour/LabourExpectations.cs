using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.CompilerServices;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class LabourExpectations
    {
        sealed class Catalog
        {
            internal readonly Recipes Recipes;
            internal readonly double[] Cover;
            internal Catalog(GameTables tables)
            {
                Recipes=global::Ledger.Simulation.Recipes.Shared(tables);
                Cover=new double[tables["goods"].Count];
                for (int g=0;g<Cover.Length;g++)
                {
                    var row=tables["goods"][g];
                    Cover[g]=PriceCurve.ForGood((string)row["id"],(string)row["spoil"],
                        (double?)row["spoilWeek"]??0,(double?)row["cover"]??0).Cover;
                }
            }
        }

        static readonly ConditionalWeakTable<GameTables,Catalog> Catalogs=new ConditionalWeakTable<GameTables,Catalog>();

        readonly struct Cell
        {
            internal readonly double Price, Share, Multiplier;
            internal Cell(BinaryReader input)
            {
                int flags=input.ReadByte();
                Price=input.ReadDouble();
                Share=(flags&1)==0 ? 1 : Math.Max(0,Math.Min(1,input.ReadDouble()));
                Multiplier=(flags&2)==0 ? 1 : input.ReadDouble();
            }
        }

        sealed class Market
        {
            internal readonly double Fertility;
            readonly Dictionary<int,Cell> cells;
            internal Market(BinaryReader input)
            {
                int count=input.ReadInt32();
                Fertility=input.ReadDouble();
                cells=new Dictionary<int,Cell>(count);
                for (int i=0;i<count;i++) cells.Add(input.ReadInt32(),new Cell(input));
            }
            internal Cell this[Recipe.Flow flow] => cells[flow.IsService ? ~flow.Index : flow.Index];
        }

        public static JObject Compute(JObject packet, GameTables tables)
        {
            var catalog=Catalogs.GetValue(tables,t=>new Catalog(t));
            var types=(JArray)packet["types"];
            var recipes=new Recipe[types.Count];
            int maxLines=0;
            for (int i=0;i<recipes.Length;i++)
            {
                recipes[i]=catalog.Recipes.ForBuilding((JObject)types[i]);
                maxLines=Math.Max(maxLines,recipes[i].Staff.Length);
            }
            var wages=new double[maxLines];
            using var source=new MemoryStream(Convert.FromBase64String((string)packet["data"]),false);
            using var input=new BinaryReader(source);
            long offset=(long)packet["offset"];
            source.Position=offset;
            var markets=new Dictionary<int,Market>();
            while (source.Position<source.Length) markets.Add(input.ReadInt32(),new Market(input));
            source.Position=0;
            int count=(int)packet["count"];
            using var result=new MemoryStream(count*45);
            using var output=new BinaryWriter(result);
            for (int i=0;i<count;i++)
            {
                int b=input.ReadInt32();
                Market market=markets[input.ReadInt32()];
                Recipe recipe=recipes[input.ReadInt32()];
                output.Write(b);
                Evaluate(input,output,market,recipe,catalog.Cover,wages);
            }
            if (source.Position!=offset) throw new InvalidDataException("Labour expectations packet mismatch");
            return new JObject { ["data"]=Convert.ToBase64String(result.GetBuffer(),0,(int)result.Length) };
        }

        static void Evaluate(BinaryReader input, BinaryWriter output, Market market, Recipe recipe, double[] cover, double[] wages)
        {
            double capacity=input.ReadDouble(), wage=input.ReadDouble(), floor=input.ReadDouble();
            double revE=input.ReadDouble(), margin=input.ReadDouble();
            double levels=input.ReadDouble(), cap=input.ReadDouble();
            double scale=levels<=1 ? 1 : 1+.01*Math.Max(0,Math.Min(levels,cap)-1);
            bool pinned=input.ReadBoolean();
            if (wage<floor-1e-12) wage=floor;

            int jobs=input.ReadInt32();
            if (jobs!=recipe.Staff.Length) throw new InvalidDataException("Staff lines differ for "+recipe.Id);
            double total=0, need=0, payroll=0, fullPayroll=0;
            for (int j=0;j<jobs;j++)
            {
                double ladder=input.ReadDouble(), hired=input.ReadDouble();
                total+=hired;
                need+=input.ReadDouble();
                payroll+=hired*wage*ladder;
                wages[j]=recipe.Staff[j].PerCapacity*wage*ladder;
                fullPayroll+=wages[j];
            }
            bool under=need>0 && !(total>1e-12) && !pinned;
            int products=input.ReadInt32();
            if (products!=recipe.Outputs.Length) throw new InvalidDataException("Output lines differ for "+recipe.Id);
            double revenue=0, sold=0;
            bool any=false;
            foreach (var flow in recipe.Outputs)
            {
                Cell cell=market[flow];
                double quantity=flow.PerCapacity*cell.Multiplier;
                if (recipe.YieldApplies) quantity*=market.Fertility;
                revenue+=quantity*cell.Price;
                bool history=input.ReadBoolean();
                double sales=history ? input.ReadDouble() : 0, held=history ? input.ReadDouble() : 0;
                if (under || pinned || flow.IsService) { sold=1; continue; }
                // The sales plan applies capacity and scale before the output
                // modifiers. Keep this operation order separate from revenue.
                double full=flow.PerCapacity*capacity*scale*cell.Multiplier;
                if (recipe.YieldApplies) full*=market.Fertility;
                if (!(full>0)) continue;
                any=true;
                double plan=history ? Math.Max(0,Math.Min(full,sales+(cover[flow.Index]*sales-held)/4)) : full;
                sold=Math.Max(sold,plan/full);
            }
            sold=any ? Math.Min(1,sold) : 1;

            double cost=0, shortCost=0, low=1;
            foreach (var flow in recipe.Inputs)
            {
                Cell cell=market[flow];
                cost+=flow.PerCapacity*cell.Price;
                if (!under || !(flow.PerCapacity>0)) continue;
                low=Math.Min(low,cell.Share);
                shortCost+=cell.Share*flow.PerCapacity*cell.Price;
            }
            foreach (var flow in recipe.Running)
            {
                double running=flow.PerCapacity*market[flow].Price;
                cost+=running;
                shortCost+=running;
            }
            cost*=scale;
            shortCost*=scale;
            // Wages do not receive throughput bonuses. Add each line separately
            // to preserve the browser's rounding at decision thresholds.
            for (int j=0;j<jobs;j++) { cost+=wages[j]; shortCost+=wages[j]; }
            output.Write(revenue*scale*capacity);
            output.Write(cost*capacity);
            double shortRevenue=revenue*(.5+.5*low)*scale*capacity;
            shortCost*=capacity;
            double basis=under ? shortRevenue : revE;
            if (under) margin=shortRevenue>0 ? (shortRevenue-shortCost)/shortRevenue : -1;
            output.Write(margin);
            output.Write(basis>0 ? (under ? fullPayroll*capacity : payroll)/basis : 1);
            output.Write(under);
            if (under) { output.Write(shortRevenue); output.Write(shortCost); }
            output.Write(sold);
        }
    }
}
