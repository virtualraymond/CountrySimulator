using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class CarrierNeeds
    {
        const double Desired = 1.2;

        // Cargo and budget belong to the whole journey. A joint project must
        // never receive that budget once for each missing carrier.
        internal static Dictionary<int,JObject> Opportunities(JArray groups,int width,string[] names)
        {
            var cells=new Dictionary<int,JObject>();
            foreach(var group in groups)
            {
                if(group["missing"] is not JArray missing || missing.Count==0)continue;
                foreach(var row in missing)
                {
                    int key=(int)row["cell"];
                    if(key<0 || key>=width)continue;
                    if(!cells.TryGetValue(key,out var summary))
                        cells[key]=summary=new JObject { ["single"]=0d,["joint"]=0d,["budget"]=0d,
                            ["jointBudget"]=0d,["complements"]=new JArray() };
                    bool joint=missing.Count>1;
                    string volume=joint?"joint":"single",money=joint?"jointBudget":"budget";
                    summary[volume]=(double)summary[volume]+(double)group["cargo"];
                    summary[money]=(double)summary[money]+(double)group["budget"];
                    var other=(JArray)summary["complements"];
                    foreach(var part in missing)
                    {
                        int index=(int)part["cell"];
                        if(index==key || index<0 || index>=width)continue;
                        string name=names[index%names.Length];
                        if(!System.Linq.Enumerable.Contains(other.Values<string>(),name))other.Add(name);
                    }
                }
            }
            return cells;
        }

        internal static double Additional(double demand,double capacity,double expansion) =>
            Math.Min(Math.Max(0,expansion),Math.Max(0,demand-capacity));

        static double Levels(double made, double demand, double perLevel) =>
            perLevel > 0 ? Math.Ceiling((Desired * demand - made) / perLevel) : 1;

        internal struct Capacity
        {
            internal double Installed,Closed,Reopenable,Held;
        }

        public static JObject Run(JObject packet, GameTables tables) => Run(packet,tables,null);

        internal static JObject Run(JObject packet,GameTables tables,Dictionary<int,Capacity> review)
        {
            var recipes = Recipes.Shared(tables);
            int haulage = recipes.ServiceIndex("haulage"), shipping = recipes.ServiceIndex("shipping");
            int rail = recipes.ServiceIndex("railfreight");
            double PerLevel(string type, int k)
            {
                var recipe = recipes.ForBuilding(new JObject { ["type"] = type });
                return Array.Find(recipe.Outputs, x => x.IsService && x.Index == k)?.PerCapacity ?? 0;
            }

            // Preserve the order of each state's producers when summing output.
            var made = new Dictionary<int, double[]>();
            foreach (JObject firm in packet["firms"])
            {
                int s = (int)firm["s"];
                if (!made.TryGetValue(s, out var local)) made.Add(s, local = new double[recipes.ServiceCount]);
                // New buildings cover demand beyond installed capacity. A
                // temporary loss of output is not additional building demand.
                double installed=Math.Max(0,(double)firm["capacity"]);
                if(installed==0)continue;
                foreach (var output in recipes.ForBuilding(firm).Outputs)
                {
                    if(!output.IsService)continue;
                    double potential=output.PerCapacity*installed*(double)firm["bloc"]*(double)firm["scale"];
                    local[output.Index]+=potential;
                    if(review==null)continue;
                    int cell=s*recipes.ServiceCount+output.Index;
                    review.TryGetValue(cell,out var capacity);
                    capacity.Installed+=potential;
                    if((bool?)firm["closed"]==true)capacity.Closed+=potential;
                    else
                    {
                        double idle=(bool?)firm["mothballed"]==true?potential:
                            potential*Math.Min(1,Math.Max(0,(double?)firm["moth"]??0)/installed);
                        if((bool?)firm["hold"]==true)capacity.Held+=idle;
                        else capacity.Reopenable+=idle;
                    }
                    review[cell]=capacity;
                }
            }

            var needs = new JArray();
            foreach (var state in packet["states"])
            {
                int s = (int)state[0];
                made.TryGetValue(s, out var local);
                double Have(int k) => k < 0 || local == null ? 0 : local[k];
                void Add(string type, double ratio, double size) => needs.Add(new JObject {
                    ["s"] = s, ["type"] = type, ["ratio"] = ratio, ["size"] = size });
                double wagons = (double)state[1], ships = (double)state[2], trains = (double)state[3];
                double land = Have(haulage), sea = Have(shipping), track = Have(rail);
                if (wagons > 0 && land < Desired * wagons)
                    Add("wagonyard", land / wagons, Levels(land, wagons, PerLevel("wagonyard", haulage)));

                // Any open port permits goods traffic. Its shipping capacity is
                // a separate constraint and determines how many levels to add.
                bool blocked = (double)state[5] + (double)state[6] > 0 && !((double)state[4] > 0);
                double ratio = ships > 0 ? sea / ships : double.PositiveInfinity;
                if (blocked || ratio < Desired)
                    Add("port", blocked ? Math.Min(0, ratio) : ratio,
                        ratio < Desired ? Levels(sea, ships, PerLevel("port", shipping)) : 1);
                if (trains > 0 && track < Desired * trains) Add("railway", track / trains, 1);
            }
            return new JObject { ["needs"] = needs };
        }
    }
}
