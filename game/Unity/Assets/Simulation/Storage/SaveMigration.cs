using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Unversioned additions to v1. Required entries predate all additions and
    // must never be silently replaced with a new campaign's balances.
    public static class SaveMigration
    {
        static readonly string[] Required = {
            "shapeVersion","startYear","week","dims","continent","alerts","states","nations","markets",
            "stocks","flows","banks","firms","buildings","households","states.nation","nations.treasury",
            "markets.price","markets.lastPrice","markets.supply","markets.demand","markets.fill",
            "stocks.qty","stocks.inTransit","flows.made","flows.used"
        };

        // Keep the exact JSON reader and writer inside the simulation assembly.
        public static string Answer(string request)
        {
            var message = GameTables.ReadJson(request);
            var packet = (JObject)message["packet"];
            var result = (string)message["operation"] switch {
                "staffMigration" => StaffMigration.Run(packet),
                "staffing" => new LabourDemand(packet).Result,
                "matching" => LabourMatching.Match(packet),
                "groups" => LabourGroups.Settle(packet),
                "debt" => ServiceBreach(packet),
                "turmoil" => TurmoilMigration.Run(packet),
                "columns" => Run(packet),
                "households" => HouseholdMigration.Run(packet),
                "trade" => TradeMigration.Run(packet),
                "wealth" => WealthMigration.Run(packet),
                "sites" => SiteMigration.Run(packet),
                "buildings" => BuildingMigration.Run(packet),
                _ => throw new InvalidDataException("Unknown save upgrade")
            };
            using var buffer = new StringWriter(System.Globalization.CultureInfo.InvariantCulture);
            using var writer = new SaveWriter(buffer);
            result.WriteTo(writer);
            writer.Flush();
            return buffer.ToString();
        }

        static JObject ServiceBreach(JObject packet)
        {
            System.Array Column(string key) => SaveArrays.Decode((JObject)packet[key]);
            double At(System.Array column, int i) => i<column.Length ? System.Convert.ToDouble(column.GetValue(i)) : double.NaN;
            var debt=Column("debt");
            var last=Column("lastDefault");
            var service=Column("serviceYear");
            var revenue=Column("revenueYear");
            var flags=new byte[debt.Length];
            for(int n=0;n<flags.Length;n++)
                if(At(debt,n)>0 && At(last,n)>=0 && Bonds.MustDefault(At(service,n),At(revenue,n),true))
                    flags[n]=1;
            return SaveArrays.Encode("Uint8Array",flags);
        }

        public static void Validate(JObject schema,JObject arrays)
        {
            if(schema == null || !schema.HasValues || arrays == null)
                throw new InvalidDataException("Missing campaign save schema");
            foreach(var field in schema.Properties())
                if(!JToken.DeepEquals(field.Value,arrays[field.Name]))
                    throw new InvalidDataException("This save is damaged: "+field.Name+" is missing or has the wrong size.");
        }

        public static JObject Run(JObject packet)
        {
            var current=(JObject)packet["current"];
            var defaults=(JObject)packet["defaults"];
            var original=(JObject)packet["world"];
            var world=(JObject)original.DeepClone();
            var fresh=(JObject)packet["fresh"];
            var filled=new JArray();
            var copy=new JArray();
            var changes=new JObject();
            var remove=new JArray();
            ColumnMigration.Research(world,fresh);
            foreach(string path in Required)
            {
                int dot=path.IndexOf('.');
                bool found=dot<0 ? current.Property(path)!=null :
                    current[path.Substring(0,dot)] is JObject fields && fields.Property(path.Substring(dot+1))!=null;
                if(!found) throw new InvalidDataException("This save is damaged: "+path+" is missing.");
            }
            ColumnMigration.Unions(world,filled);
            LawMigration.Upgrade(world,filled);
            GroupMigration.Upgrade(world,filled);
            LawMigration.Pad(world,fresh,filled);
            ColumnMigration.Lines(world,filled);

            foreach(var section in world.Properties())
            {
                if(!(section.Value is JObject values) || !(current[section.Name] is JObject fields)) continue;
                var prior=(JObject)original[section.Name];
                foreach(var field in prior.Properties())
                    if(values.Property(field.Name)==null)
                    {
                        remove.Add(new JArray(section.Name,field.Name));
                        fields.Remove(field.Name);
                    }
                foreach(var field in values.Properties())
                {
                    fields[field.Name]=true;
                    if(JToken.DeepEquals(field.Value,prior[field.Name])) continue;
                    if(!(changes[section.Name] is JObject)) changes[section.Name]=new JObject();
                    changes[section.Name][field.Name]=field.Value;
                }
            }
            // Names refer to the same seeded defaults the worker holds. Copy
            // whole sections or direct fields, never merge id-keyed records.
            foreach(var section in defaults.Properties())
            {
                string name=section.Name;
                if(current.Property(name)==null)
                {
                    copy.Add(new JArray(name));
                    filled.Add(name);
                }
                else if(section.Value is JObject source && current[name] is JObject present)
                    foreach(var field in source.Properties())
                        if(present.Property(field.Name)==null)
                        {
                            copy.Add(new JArray(name,field.Name));
                            filled.Add(name+"."+field.Name);
                        }
            }
            return new JObject {["set"]=changes,["remove"]=remove,["copy"]=copy,["filled"]=filled};
        }
    }
}
