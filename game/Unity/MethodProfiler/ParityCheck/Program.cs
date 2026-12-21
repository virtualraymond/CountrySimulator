using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string content = args[0], output = args[1], mode = args[2];
int weeks = int.Parse(args[3]);
var catalog = JArray.Parse(File.ReadAllText(Path.Combine(content, "catalog.json")));
var setup = new CampaignSetup(content, catalog.OfType<JObject>().Single(x => (string)x["id"] == "aurelith"));
string nation = (string)setup.Nations.First()["id"];
var save = SaveEnvelope.NewGame(content, setup, nation, "1", "standard", false);
var world = new NativeWorld(save, NativeData.Load(content, setup));
NativeRoutes.EnableTable(world);
NativeMigration.EnableOrigins(world);
world.EnableAccountRows();
using var tx = new Transactions(world, w => NativeWeek.Run(w, new JArray()), reuseColumns:true);
#if TRACE_METHODS
LedgerProfiling.Probe.Start(output, mode == "deep");
#endif
using var hashes = new StreamWriter(Path.Combine(output, "states.csv"));
hashes.WriteLine("week,nation,sha256");
for (int week = 1; week <= weeks; ++week)
{
#if TRACE_METHODS
    Ledger.Simulation.SpeedTrace.Start();
    LedgerProfiling.Probe.BeginWeek(week);
#endif
    for (int day = 0; day < 7; ++day) tx.StepDay();
#if TRACE_METHODS
    LedgerProfiling.Probe.EndWeek();
#endif
    if (tx.Next.Week != week || tx.Next.DayOfWeek != 0)
        throw new InvalidDataException("Unexpected transaction date");
    byte[] state = Encoding.UTF8.GetBytes(tx.Snapshot().Serialize());
    hashes.WriteLine($"{week},{nation},{Convert.ToHexString(SHA256.HashData(state))}");
}
