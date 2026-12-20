# NativeInvestmentQuotes.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeInvestmentQuotes.cs`
- JavaScript reference: `core/finance/investment.js`
- Model: claude-opus-5-5 (high effort); 69277 tokens in, 12877 out, about $0.53
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

All gains below are estimates and have not been measured.

1. **Hot-path restructuring (`ReadTerms`/`Lenders`): loop-invariant JSON reads moved out of the per-nation loop.** The original re-read `x["dims"]["nNations"]` and re-parsed it with `Scalar.Integer` on every loop-condition check. It also looked up `x["nations"]["banking"]`, `b?["freezeUntil"]` and `x["week"]` on every iteration. Each of those reads is one or two dictionary lookups. Now they are read once per call. The `week` value is still converted each time it is needed, so an error can only occur where it occurred before. Estimated 2–4× on the `Lenders` scan, which runs once per host per plan because the result is cached in `eligible`.
2. **Allocations (`Lenders`): `List<int>` plus `ToArray()` replaced by one pre-sized `int[nNations]`.** It is returned directly when every nation qualifies, otherwise trimmed once. This removes list growth reallocations and the final copy. Estimated 1.2–1.5× on `Lenders`.
3. **Hot-path restructuring (`ReadTerms` bank loop): inlined the `Fx` local function and hoisted `m!=host`.** The conversion factor is written out with the identical expression `(par==null?1:par[n]/par[host])*.995`, so the arithmetic is unchanged. Estimated small gain, about 1.05× per rebuilt term set.
4. **Data access (`InvestorHold`/`PlaceHold`/`Free`): the `place` token and the minimum size are passed down instead of recomputed.** `InvestorHold` used to look up `c["place"]` and `c["place"]["staff"]` twice and evaluate `Minimum(c)` twice. `PlaceHold` used to convert `u["hurdle"]` twice. Now each is read once per call. Estimated 1.2–1.4× per hold check.
5. **Data access (public `PrivateQuote`): `Free` is fed the already-fetched `place` token.** This saves one lookup on `c` per quote. `Free` also reads `staff["perCap"]` once instead of twice. Estimated small gain, about 1.05×.
6. **Allocations (`Funding`): the `Replace` helper is now a `static` local function**, so it can capture nothing. No measurable change expected; it is only a guarantee.

No larger structural change is safely available inside this file:
- `Col`, `At`, `Rate`, `ForeignOk` and `PrivateQuotes.Calculate` live elsewhere.
- Their caching and purity are not visible from here.

## Risks

- **Change 1:** assumes `At`, `ForeignOk` and `Col` do not change `w.State` during the loop. The original code depends on the same assumption for its other reads.
- **Change 4:** assumes `Scalar.Real` and `Yes` have no side effects, i.e. they are pure conversions. Under that assumption values and exception order are identical.
- **Larger possible gains that need other files:**
  - caching the `Col` arrays (`par`, `foreign`, `loans`, `foreignLimit`) per planning revision;
  - caching `Rate(w,m,foreign)` across revisions when bank rates and confidence are known not to change during planning.

  Both require knowledge or changes in `NativeWorld`/`Col`/`Rate`, so they are left out.

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        static double Minimum(JObject c) => Yes(c["whole"]) ? 1 : .5;
        static double Free(JObject c,double reserved=0) => FreeAt(c["place"],reserved);

        // Same reads and arithmetic as Free(c), given the candidate's place token.
        static double FreeAt(JToken place,double reserved)
        {
            var staff=place?["staff"] as JObject;
            if(!(Scalar.OptionalInteger(staff?["prof"])>=0)) return double.PositiveInfinity;
            var perCap=staff["perCap"];
            if(!(Scalar.OptionalReal(perCap)>0)) return double.PositiveInfinity;
            return Math.Max(0,Scalar.Real(staff["free"])-reserved)/Scalar.Real(perCap);
        }

        static string PlaceHold(JObject c) => PlaceHold(c,c["place"],out _);

        static string PlaceHold(JObject c,JToken place,out double min)
        {
            min=0;
            var u=c["perUnit"]; var p=place as JObject;
            var ret=Scalar.Real(u["ret"]);
            var hurdle=Scalar.Real(u["hurdle"]);
            if(!(ret>hurdle)) return "below_hurdle";
            min=Minimum(c);
            if(Scalar.OptionalReal(p?["room"])<min) return "limit";
            if(p?["own"] is JObject own && (Yes(own["ring"]) || Yes(p["newLine"])) &&
                !(Scalar.Real(own["ret"])>=hurdle)) return "state_return";
            if(Yes(p?["moth"])) return "mothballed";
            if(p?["employ"] is JObject e && Scalar.OptionalReal(e["share"])<.8 && !Yes(e["hired"])) return "low_employment";
            return null;
        }

        public static string InvestorHold(JObject c)
        {
            var place=c["place"];
            var hold=PlaceHold(c,place,out var min);
            if(hold!=null) return hold;
            return FreeAt(place,0)<min ? "no_staff" : null;
        }

        static double Budget(NativeWorld w,int n) =>
            Math.Min(1,Col(w,w.State["politics"]?["investMult"])?[n]??1)*Math.Max(0,Col(w,w.State["nations"]["ownersCash"])[n]);

        public static JObject PrivateQuote(NativeWorld w,int n,JObject c,double? budget=null,double[] room=null,double reserved=0)
        {
            var u=c["perUnit"]; var place=c["place"]; var p=place as JObject; var own=p?["own"] as JObject;
            var employment=p?["employ"] as JObject;
            var row=new PrivateQuotes.Project { Whole=Yes(c["whole"]),Cost=Scalar.Real(u["cost"]),Exp=Scalar.Real(u["exp"]),
                Time=Scalar.OptionalReal(u["T"])??0,Own=Scalar.OptionalReal(own?["exp"])??0,
                Local=own!=null && (Yes(own["ring"])||Yes(p["newLine"])),Room=Scalar.OptionalReal(p?["room"]),
                Scale=Scalar.OptionalReal(c["scale"])??0,Max=Scalar.OptionalReal(c["maxSize"]),Moth=Yes(p?["moth"]),
                Employment=Scalar.OptionalReal(employment?["share"])??1,Hired=Yes(employment?["hired"]),Free=FreeAt(place,reserved) };
            var quote=PrivateQuote(w,n,Scalar.OptionalInteger(c["host"])??n,row,budget,room,null);
            Funding(c,quote);
            return quote.Report();
        }

        // Lending terms are unchanged across rejected bids. Accepted projects
        // and method switches can change available credit, so callers invalidate
        // the cached terms while retaining the plan's fixed eligibility list.
        readonly struct Terms
        {
            internal readonly PrivateQuotes.Bank[] Banks;
            internal readonly double Conversion;
            internal readonly int Revision;
            internal Terms(PrivateQuotes.Bank[] banks,double conversion,int revision)
            {
                Banks=banks;
                Conversion=conversion;
                Revision=revision;
            }
        }

        static PrivateQuotes.Quote PrivateQuote(NativeWorld w,int n,int host,PrivateQuotes.Project row,
            double? budget,double[] room,int[][] eligible,Terms[] cache=null,int revision=0)
        {
            var terms=cache==null?default:cache[host];
            if(terms.Banks==null || terms.Revision!=revision)
            {
                terms=ReadTerms(w,n,host,room,eligible,terms.Banks,revision);
                if(cache!=null)cache[host]=terms;
            }
            return PrivateQuotes.Calculate(row,terms.Banks,budget??Budget(w,n),terms.Conversion);
        }

        static Terms ReadTerms(NativeWorld w,int n,int host,double[] room,int[][] eligible,PrivateQuotes.Bank[] storage,int revision)
        {
            var x=w.State; var b=x["banks"] as JObject;
            var nations=x["nations"];
            var par=Col(w,nations["par"]);
            room??=Col(w,b?["room"]);
            // Eligibility stays fixed during planning. Lending room and balances change after each project.
            int[] Lenders()
            {
                var count=Scalar.Integer(x["dims"]["nNations"]);
                var banking=nations["banking"];
                var freeze=b?["freezeUntil"];
                var weekToken=x["week"];
                if(!(count>0)) return new int[0];
                var ids=new int[count];
                int k=0;
                for(int m=0;m<count;m++)
                {
                    if(At(w,banking,m,2)==0 || At(w,freeze,m,-1)>Scalar.Integer(weekToken) ||
                        (m!=host && !ForeignOk(w,m,host))) continue;
                    ids[k++]=m;
                }
                if(k!=ids.Length) Array.Resize(ref ids,k);
                return ids;
            }
            var lenders=eligible==null ? Lenders() : (eligible[host]??=Lenders());
            var banks=storage??new PrivateQuotes.Bank[lenders.Length];
            var abroad=Col(w,b?["foreign"]); var home=Col(w,b?["loans"]);
            var limits=Col(w,x["credit"]?["foreignLimit"]);
            for(int i=0;i<lenders.Length;i++)
            {
                int m=lenders[i];
                bool foreign=m!=host;
                banks[i]=new PrivateQuotes.Bank { Id=m,Foreign=foreign,Room=room?[m]??0,
                    Fx=!foreign || par==null ? 1 : par[host]/par[m],
                    Abroad=abroad?[m]??0,Home=home?[m]??0,Limit=limits?[m]??.2,Rate=Rate(w,m,foreign) };
            }
            return new Terms(banks,n==host?1:(par==null ? 1 : par[n]/par[host])*.995,revision);
        }

        static void Funding(JObject c,PrivateQuotes.Quote quote)
        {
            var u=c["perUnit"]; var own=c["place"]?["own"] as JObject;
            // Newtonsoft treats close floating values as equal on assignment. The financed
            // return must replace even a sub-epsilon pre-quote value in the reason.
            static void Replace(JToken obj,string key,JToken value)
            {
                obj[key]?.Parent.Remove();
                obj[key]=value;
            }
            Replace(u,"hurdle",quote.Hurdle); Replace(u,"ret",quote.Return);
            if(own!=null) Replace(own,"ret",quote.Own);
            c["funding"]=new JObject { ["available"]=quote.Available, ["equity"]=quote.Equity, ["loan"]=quote.Debt,
                ["rate"]=quote.Lender?.Rate, ["missing"]=quote.Missing, ["size"]=quote.Size };
        }
    }
}
```