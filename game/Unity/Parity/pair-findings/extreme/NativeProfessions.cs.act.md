# NativeProfessions.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeProfessions.cs`
- JavaScript reference: `core/pop/professions.js`
- Model: claude-opus-5-5 (high effort); 7902 tokens in, 8105 out, about $0.19
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Scope note: this file only gathers inputs and writes results back. The real work happens in `Professions.Calculate` in another file, so the gains below apply to `Prepare` and `Values`, not to the whole profession step. All speedups are unmeasured estimates.

1. **Data layout / allocations, `Values` for JArray inputs.** `JArray.ToObject<double[]>()` creates a `JsonSerializer`, a reader and boxed conversions for every column. It is replaced by a direct loop over `JValue`s that are plain `double` floats or `long`/`int` integers. Anything else falls back to `ToObject` exactly as before. Estimate: about 5–20× on any column stored as a JArray; no change for native columns.
2. **Caching / hot-path, per-state law loop.** Each state used to run `t["nations"][n]["laws"]`, two string-keyed `JToken` lookups, `Scalar.Text`, `id.Split('.')` and LINQ `.Last()`. Many states share a nation, so the fallback tenure step is now computed once per distinct `n` and cached. `t["nations"]` is fetched once, on first need. `world["politics"] != null` is hoisted out of the loop, evaluated at the same point the loop starts. Estimate: about 3–10× on this loop, scaling with states per nation.
3. **Caching, university method to tech.** `t.Find("methodsteps", method)`, the `parts[0]` lookup and `Split('+')` used to run for every university. They now run once per distinct method string, with a separate cache slot for a `null` method. Estimate: about 2–5× on the buildings loop when there are many universities.
4. **Allocations, string handling.** `Split('.').Last()` becomes `LastIndexOf` plus `Substring`, and `Split('+')[0]` becomes `IndexOf` plus `Substring`. These give the same strings, including `""` and no-separator cases, without allocating arrays or LINQ enumerators. Estimate: minor, folded into items 2 and 3.
5. **Allocations, `foreach` over `double[]`.** Replaced with an indexed `for` loop that writes `Laws[index]` in the same order. Estimate: negligible.

## Risks

- **Caching (items 2 and 3).** This assumes `GameTables` indexing, `t.Find`, `Scalar.Text` and the tables themselves are pure and unchanged during the call.
  - That holds for read-only game tables.
  - If any of these had side effects, they would now run once per distinct nation or method instead of once per state or building.
  - Exceptions still surface on the first state or building that triggers them, in the same order as before.
- **JArray fast path (item 1).** It only handles `JValue`s whose type is `Float` and whose value is a `double`, or whose type is `Integer` and whose value is a `long` or `int`.
  - For these, the result equals what the serializer produces (identity, or `(double)long`).
  - Strings, nulls, decimals, BigIntegers and other unusual tokens go through the original `ToObject` path, so their results and exceptions are unchanged.
- **Larger changes needing other files (not done).**
  - The big remaining costs sit outside this file:
    - `world["buildings"]` is iterated as `JToken`s with string-keyed field reads.
    - `BuildingMetrics.Read` is called per building.
    - `Professions.Calculate` itself.
  - Moving buildings to typed native columns, with a per-type index of universities, would remove the full building scan. That would require `NativeWorld` and the save format to change.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeProfessions
    {
        static double[] Values(NativeWorld w,JToken token)
        {
            if (token==null || token.Type==JTokenType.Null) return null;
            if (token is JArray a) return FromArray(a);
            var data=w.Column(token);
            return NativeWorld.Numbers(data);
        }

        // Fast path for plain numeric arrays; anything unusual goes through the original serializer path.
        static double[] FromArray(JArray a)
        {
            int c=a.Count;
            var r=new double[c];
            for (int i=0;i<c;i++)
            {
                if (a[i] is JValue v)
                {
                    var type=v.Type;
                    object o=v.Value;
                    if (type==JTokenType.Float && o is double d) { r[i]=d; continue; }
                    if (type==JTokenType.Integer)
                    {
                        if (o is long l) { r[i]=l; continue; }
                        if (o is int k) { r[i]=k; continue; }
                    }
                }
                return a.ToObject<double[]>();
            }
            return r;
        }

        static int TenureStep(string id)
        {
            if (id==null) return 2;
            int dot=id.LastIndexOf('.');
            string tail=dot<0 ? id : id.Substring(dot+1);
            switch (tail)
            {
                case "serfdom": case "bonded_tenancy": return 0;
                case "tenant_farmers": case "estates_enclosure": case "common_land": return 1;
                case "homesteading": case "settlers_grants": return 3;
                default: return 2;
            }
        }

        static string TechOf(GameTables t,string method)
        {
            var alias=t.Find("methodsteps",method);
            string tech=Scalar.Text(alias?["parts"]?[0]);
            if (tech!=null || method==null) return tech;
            int plus=method.IndexOf('+');
            return plus<0 ? method : method.Substring(0,plus);
        }

        static Professions.Inputs Prepare(NativeWorld w,GameTables t,double months)
        {
            var world=w.State;
            var p=world["pop"];
            var states=Values(w,world["states"]["nation"]);
            var land=Values(w,world["nations"]["landReform"]);
            var law=Values(w,world["politics"]?["law"]);
            int ns=states.Length;
            var data=new Professions.Inputs {
                States=ns,Months=months,Width=64,Laws=new (int,int,bool)[ns],
                Bonus=new double[ns],Firms=new double[ns],Manors=new double[ns],
                People=Values(w,p["n"]),Lit=Values(w,p["lit"]),Stock=Values(w,p["qualifications"]),
                Legacy=Values(w,p["capitalistQualifications"]),Wealth=Values(w,world["households"]["wl"])
            };

            bool hasPolitics=world["politics"]!=null;
            JToken nations=null;
            bool haveNations=false;
            var fallbackByNation=new Dictionary<int,int>();
            var laws=data.Laws;
            for (int index=0;index<ns;index++)
            {
                int n=(int)states[index];
                if (!fallbackByNation.TryGetValue(n,out int alt))
                {
                    JToken rules=null;
                    if (n>=0)
                    {
                        if (!haveNations) { nations=t["nations"]; haveNations=true; }
                        rules=nations[n]["laws"];
                    }
                    string id=Scalar.Text((rules?["land_reform"]??rules?["land_tenure"]));
                    alt=TenureStep(id);
                    fallbackByNation.Add(n,alt);
                }
                int step=hasPolitics && n>=0 && land!=null && n<land.Length ? (int)land[n] : alt;
                laws[index]=(n>=0?(int)(land?[n]??3):3,step,n>=0 && law?[21*n+18]==2);
            }

            var techByMethod=new Dictionary<string,string>(StringComparer.Ordinal);
            string nullTech=null;
            bool haveNullTech=false;
            foreach (var bd in world["buildings"])
            {
                if (Scalar.Text(bd["type"])!="university" || Scalar.OptionalFlag(bd["closed"])==true || Scalar.OptionalFlag(bd["mothballed"])==true) continue;
                string method=Scalar.Text(bd["method"]);
                string tech;
                if (method==null)
                {
                    if (!haveNullTech) { nullTech=TechOf(t,null); haveNullTech=true; }
                    tech=nullTech;
                }
                else if (!techByMethod.TryGetValue(method,out tech))
                {
                    tech=TechOf(t,method);
                    techByMethod.Add(method,tech);
                }
                data.School(Scalar.Integer(bd["state"]),tech,Scalar.Real(bd["levels"]??bd["capacity"]),BuildingMetrics.Read(bd,BuildingMetrics.Field.StaffFill)??1);
            }
            return data;
        }

        static void Store(NativeWorld w,double[] stock)
        {
            var p=(JObject)w.State["pop"];
            if (p["qualifications"]==null)
            {
                p["qualifications"]=w.AddColumn(stock);
                p.Remove("capitalistQualifications");
            }
            else
            {
                var current=w.Column<double>(p["qualifications"]);
                if(!ReferenceEquals(current,stock))stock.CopyTo(current,0);
            }
        }

        public static void UpdateQualifications(NativeWorld w,double months)
        {
            var t=NativeData.Tables(w.Data);
            Store(w,Professions.Calculate(Prepare(w,t,months),t));
        }
    }
}
```