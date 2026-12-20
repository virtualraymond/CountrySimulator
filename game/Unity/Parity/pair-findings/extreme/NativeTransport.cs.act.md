# NativeTransport.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeTransport.cs`
- JavaScript reference: `core/trade/legs.js`
- Model: claude-opus-5-5 (high effort); 27285 tokens in, 5281 out, about $0.21
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**
   - **Hot-path restructuring in `OpenModes`** (largest expected gain, about 1.3–2× on the loop, unmeasured). The loop runs once per leg and runs again on every call. `flags`, `map.Units` and `map.NeedsPass` are now read once into locals instead of through `this`/`map` on every iteration. The loop is bounded by the local array's `Length`, so the JIT can drop bounds checks on `flags[i]` and `mask[i]`. The result is the same mask, built in the same order with the same `GetLeg` calls.
   - **Hot-path restructuring in the constructor's per-leg loop** (about 1.2–1.8× on that loop, unmeasured). `book.RailCapacity`, `book.LegacyRail`, `book.RailWeight` and the three arrays being filled are hoisted into locals. The lifted-nullable comparisons (`closed?[i] > 0` and the others) become a plain null test plus a compare. The evaluation order is unchanged: rail capacity, then legacy, then closed, canal and pass, then weights only for owned legs.
   - **Hot-path restructuring in the constructor's per-state loop** (about 1.2–1.5× on that loop, unmeasured). `book.Nation`, `book.Par`, `book.Steam`, `levels`, `map.Zone` and the target arrays are hoisted. `Par?[x] ?? 1` and `full?[s] > 0` become explicit null tests. `nations[s]` is read back from a local instead of reloading the field. The checked `short` cast, the read order of `levels`, `Steam` and `full`, and the `portList.Add` order are unchanged.
   - **Allocations**: none were removable in this file. The `Column` local function already uses a struct closure, the `Maps.GetValue` lambda captures nothing, and `Clone` is the cheapest single copy. These are left as they are.
   - **No order-of-magnitude change is available inside this file.** The work is already one linear pass per array. The structural wins that remain need other files (see Risks).

2. **Risks**
   - Hoisting `map.Units`, `map.NeedsPass`, `map.Zone` and `book.*` assumes these are fields or side-effect-free getters, which is how the original code uses them. If any getter had side effects or returned a fresh object per call, the number of calls changes.
   - Not done, because it needs other files:
     - Caching the `OpenModes` mask. This needs a guarantee that `flags` is never mutated elsewhere in the partial class, and callers must not mutate the returned array.
     - Precomputing per-leg `River != 0` and `!IsNaN(Rail)` bits in `Map`, which is cached per tables. This would remove the `GetLeg` call per leg and needs a change in the `Map`/`Units` file.
     - Pre-sizing `portList`. Its declaration lives in another file.

3.
```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class TransportEdges
    {
        public TransportEdges(NativeWorld world, RouteCosts.Book book, double[] levels)
        {
            var tables = NativeData.Tables(world.Data);
            map = Maps.GetValue(tables, t => new Map(t));
            var legs = world.State["legs"] as JObject;
            byte[] Column(string name) => legs?[name] is JObject data ? world.Column<byte>(data) : null;
            var full = Column("portFull");
            var zone = map.Zone;
            int n = zone.Length, count = map.NeedsPass.Length;
            var nat = new short[n];
            var gld = new double[n];
            var prt = new byte[n];
            nations = nat;
            gold = gld;
            ports = prt;
            var nationOf = book.Nation;
            var par = book.Par;
            var steam = book.Steam;
            var plist = portList;
            for (int s = 0; s < nat.Length; s++)
            {
                short ns = checked((short)nationOf[s]);
                nat[s] = ns;
                gld[s] = par != null ? par[ns] : 1;
                byte bits = (byte)((levels[s] > 0 ? 1 : 0) | (steam[s] == 1 ? 2 : 0) | (full != null && full[s] > 0 ? 4 : 0));
                prt[s] = bits;
                if (zone[s] >= 0 && (bits & 5) == 1) plist.Add(s);
            }
            prices = (double[])book.ServicePrice.Clone();
            var closed = Column("closed");
            var canal = Column("canal");
            var pass = Column("passBuilt");
            var flg = new byte[count];
            var fw = new double[count];
            var tw = new double[count];
            flags = flg;
            fromWeight = fw;
            toWeight = tw;
            var railCap = book.RailCapacity;
            var legacy = book.LegacyRail;
            var railWeight = book.RailWeight;
            for (int i = 0; i < flg.Length; i++)
            {
                bool rail = railCap != null && railCap[i] > 0, owned = rail && legacy[i] == 0;
                flg[i] = (byte)((closed != null && closed[i] > 0 ? 1 : 0) | (canal != null && canal[i] > 0 ? 2 : 0) |
                    (pass != null && pass[i] > 0 ? 4 : 0) | (rail ? 8 : 0) | (owned ? 16 : 0));
                if (!owned) continue;
                fw[i] = railWeight[2 * i];
                tw[i] = railWeight[2 * i + 1];
            }
        }

        public byte[] OpenModes()
        {
            var flg = flags;
            var mask = new byte[flg.Length];
            var units = map.Units;
            var needsPass = map.NeedsPass;
            for (int i = 0; i < mask.Length; i++)
            {
                int bits = flg[i];
                if ((bits & 1) != 0) continue;
                var edge = units.GetLeg(i);
                bool rail = (bits & 8) != 0 && (!double.IsNaN(edge.Rail) || (needsPass[i] && (bits & 4) != 0));
                mask[i] = (byte)(1 | (edge.River != 0 ? 2 : 0) | ((bits & 2) != 0 ? 4 : 0) | (rail ? 8 : 0));
            }
            return mask;
        }
    }
}
```