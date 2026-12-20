# NativePublicFinanceTaxes.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePublicFinanceTaxes.cs`
- JavaScript reference: `core/fiscal/taxes.js`
- Model: claude-opus-5-5 (high effort); 11722 tokens in, 15738 out, about $0.36
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Most of the work is outside this file: `TaxCollection.Calculate`, `NativeMoney.HhPayOut` and the column store. Inside the file, the cost is repeated string-keyed `JToken` lookups and repeated column resolution in per-nation loops. Ranked by expected gain (all estimates unmeasured):

1. **Hoisting, data layout: per-nation fields in `TaxInputs` resolved once per week.** Each nation made 27 `V(...)` calls. Each call did two `JObject` key lookups plus a `w.Column(marker)` resolution. Each of the 14 distinct fields (`capital`, `tariffLevel`, `stamp`, `farmTaxMult`, `bureau.d`, `band`, `payoutBase`, `divHH`, `divPool`, `ownersCash`, `outputYear`, `on`, `onWeek`, `rate`) is now resolved once into an accessor. The loop then only reads indexes. Expected about 5–15× for the nation loop (unmeasured).
2. **Hoisting: upper-band and tariff booking write straight to the cached arrays.** The arrays are `totals`, `revenues` and `weekly`. Previously `Book` re-resolved `baseTotal`, `revTotal` and `taxWeek` (3 keyed lookups plus column resolution) on every call. The tariff loop also read `V(nat,"tariffWeek",n)` twice per nation. That column is now resolved once and read once per nation. Expected about 3–6× for those two loops (unmeasured).
3. **Repeated lookups: `V` does one key lookup instead of two.** It previously ran `obj?[key]` once for the `JArray` test and again for the `JObject` test. This matters for `V` calls still made from other partial files. Expected about 1.5–2× per call (unmeasured).
4. **Repeated lookups: clearing `taxG` resolves the column once instead of twice.** Expected about 2× for that statement, which is negligible overall (unmeasured).
5. **Hot-path restructuring: the `pop!=null` test is hoisted out of the per-profession loop in the state loop.** This gives two branch-free inner loops. Expected a few percent of that loop (unmeasured).

Considered and left out:
- **Caching the ramp per (nation, tax).** Eagerly reading `starts` past its real length could throw where the original does not, and the gain is tiny.
- **Pooling the `adults` and `dividends` buffers.** `TaxCollection` may keep them inside `Result`.

All public and partial-class members (`V`, `D`, `Nation`, `On`, `Book`, `TaxInputs`, `Taxes`) are kept with their signatures, because other partial files of `Week` may use them.

## Risks

- **Change 1 (exception paths only):** fields are now resolved before any values are read, instead of interleaved with the reads for nation 0. With malformed state that throws, a different one of two exceptions could surface first. Resolution only happens when `nn>0`, as before. Normal results are identical, because nothing writes to these columns during the loop.
- **Change 1 (compile assumption):** the accessors capture the return value of `w.Column(JObject)` in a lambda. This assumes it is a normal type such as `Array`, not a `ref struct`/`Span`. That is consistent with `NumberAt(w.Column(col), i)` and the `.Length` use. If it were a `Span`, the file would fail to compile; it would not run with different results.
- **Change 2:** this relies on `f.baseTotal`, `f.revTotal` and `fl.taxWeek` not being replaced by `NativeMoney.HhPayOut`/`Pay` during the weekly collection. The existing assessment loop already relies on the same arrays staying valid. If those calls did swap the columns, the original's per-call `D` would write to the new arrays.
- Changes 3–5: none.

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePublicFinance
    {
        sealed partial class Week
        {
            readonly NativeWorld w;
            readonly JArray reasons;
            readonly JObject scratch;
            readonly GameTables tables;
            readonly JToken state, f, fl, h, nat, labour, pol;
            readonly int nn, ns, np, co, fm, hands, week;
            readonly GameDate date;
            readonly bool full;
            readonly JArray buildings;
            readonly NativeWorld.NumericColumn owners;
            public Week(NativeWorld world, JArray log, JObject work)
            {
                w=world; reasons=log; scratch=work;
                state=w.State; f=state["fiscal"]; fl=state["flows"]; h=state["households"];
                nat=state["nations"]; labour=state["labour"]; pol=state["politics"];
                week=Scalar.Integer(state["week"]); date=new GameDate(week);
                buildings=(JArray)state["buildings"];
                owners=new NativeWorld.NumericColumn(w,state["states"]?["nation"]);
                tables=NativeData.Tables(w.Data);
                nn=tables["nations"].Count; ns=tables["states"].Count;
                np=w.Column(labour["wp"]).Length;
                int Prof(string id)=>tables.Has("professions")?tables["professions"].IndexOf(id):-1;
                co=Prof("cottagers"); fm=Prof("farmers"); hands=Math.Max(0,Prof("hands"));
                full=tables.Has("methods");
            }
            double V(JToken obj,string key,int index,double fallback=0)
            {
                var token=obj?[key];
                if(token is JArray list) return index<list.Count?Scalar.OptionalReal(list[index])??fallback:fallback;
                if(!(token is JObject col)) return fallback;
                return NativeWorld.NumberAt(w.Column(col), index);
            }
            // Resolves obj[key] (and its column) once; the returned accessor gives exactly V(obj,key,index,fallback)
            // as long as the field is not mutated or replaced between resolution and reads.
            Func<int,double,double> TaxFieldAccessor(JToken obj,string key)
            {
                var token=obj?[key];
                if(token is JArray list) return (index,fallback)=>index<list.Count?Scalar.OptionalReal(list[index])??fallback:fallback;
                if(!(token is JObject col)) return (index,fallback)=>fallback;
                var values=w.Column(col);
                return (index,fallback)=>NativeWorld.NumberAt(values,index);
            }
            double[] D(JToken obj,string key,int size=-1)
            {
                var values=obj[key] is JObject marker?w.Column<double>(marker):null;
                if(size>=0 && values?.Length!=size) obj[key]=w.AddColumn(values=new double[size]);
                return values;
            }
            int Nation(int s)=>(int)owners.At(s);
            static bool On(JToken token)=>token!=null && token.Type!=JTokenType.Null && Scalar.Flag(token);

            TaxCollection.Result TaxInputs()
            {
                int ng=tables["goods"].Count;
                var svc=state["progress"]?["svc"];
                var pop=On(state["pop"]?["on"])?state["pop"]:null;
                var nations=new TaxCollection.Nation[nn];
                var states=new TaxCollection.State[ns];
                var adults=new double[ns*np];
                var dividends=new double[ns*np];
                var duty=new NativeWorld.NumericColumn(w,f["duty"]);
                if(nn>0)
                {
                    // resolved in the same order the original first evaluated them
                    var capital=TaxFieldAccessor(f,"capital");
                    var tariffLevel=TaxFieldAccessor(nat,"tariffLevel");
                    var stamp=TaxFieldAccessor(f,"stamp");
                    var farmMult=TaxFieldAccessor(pol,"farmTaxMult");
                    var bureauD=TaxFieldAccessor(state["bureau"],"d");
                    var band=TaxFieldAccessor(f,"band");
                    var payoutBase=TaxFieldAccessor(fl,"payoutBase");
                    var divHH=TaxFieldAccessor(fl,"divHH");
                    var divPool=TaxFieldAccessor(fl,"divPool");
                    var ownersCash=TaxFieldAccessor(nat,"ownersCash");
                    var outputYear=TaxFieldAccessor(nat,"outputYear");
                    var taxOn=TaxFieldAccessor(f,"on");
                    var taxOnWeek=TaxFieldAccessor(f,"onWeek");
                    var taxRate=TaxFieldAccessor(f,"rate");
                    for(int n=0;n<nn;n++)
                    {
                        var row=nations[n]=new TaxCollection.Nation {
                            Capital=(int)capital(n,0),Tariff=tariffLevel(n,0)>0,Need=stamp(n*2+1,0)>0?1:0,
                            Farm=farmMult(n,1),Waste=bureauD(n,0),
                            Lower=band(3*n,0),Upper=band(3*n+2,0),Payout=payoutBase(n,0),
                            DivHH=divHH(n,0),DivPool=divPool(n,0),Cash=ownersCash(n,0),Output=outputYear(n,0)
                        };
                        for(int t=0;t<5;t++)
                        {
                            int i=n*5+t;
                            row.SetTax(t,taxOn(i,0),taxOnWeek(i,0),taxRate(i,0),week);
                        }
                        if(row.On[2])for(int i=n*ng;i<(n+1)*ng;i++)if(duty.At(i)>0)row.Need++;
                    }
                }
                var people=new NativeWorld.NumericColumn(w,pop!=null?pop["n"]:h["heads"]);
                var div=new NativeWorld.NumericColumn(w,fl["divG"]);
                var tariffStateColumn=new NativeWorld.NumericColumn(w,f?["tariffState"]);
                var collectCapColumn=new NativeWorld.NumericColumn(w,svc?["collectCap"]);
                var capBonusColumn=new NativeWorld.NumericColumn(w,f?["capBonus"]);
                var stateTaxMultColumn=new NativeWorld.NumericColumn(w,pol?["stateTaxMult"]);
                var adultsColumn=new NativeWorld.NumericColumn(w,h?["adults"]);
                var popColumn=new NativeWorld.NumericColumn(w,h?["pop"]);
                var dutyBaseColumn=new NativeWorld.NumericColumn(w,fl?["dutyBase"]);
                var wageBaseColumn=new NativeWorld.NumericColumn(w,fl?["wageBase"]);
                var employedColumn=new NativeWorld.NumericColumn(w,h?["employed"]);
                var coOwnSColumn=new NativeWorld.NumericColumn(w,labour?["coOwnS"]);
                var crewPeasColumn=new NativeWorld.NumericColumn(w,labour?["crewPeas"]);
                bool peasants=full && co>=0;
                bool ages=pop!=null;
                var workers=peasants?new NativeLabour.WorkerSupply(w):default;
                var wf=D(f,"wf");
                for(int s=0;s<ns;s++)
                {
                    int n=Nation(s);
                    var owner=(uint)n<(uint)nn?nations[n]:null;
                    owner?.States.Add(s);
                    states[s]=new TaxCollection.State {
                        Nation=owner,Border=tariffStateColumn.At(s)!=0,Cap=collectCapColumn.At(s),
                        Bonus=capBonusColumn.At(s),Mult=stateTaxMultColumn.At(s,1),
                        Adults=adultsColumn.At(s,popColumn.At(s)),Wage=wf[s],DutyBase=dutyBaseColumn.At(s),
                        WageBase=wageBaseColumn.At(s),Peasants=peasants?Math.Max(0,workers.At(s,co)-coOwnSColumn.At(s)-crewPeasColumn.At(s)):0,Farmers=fm>=0?employedColumn.At(s*np+fm):0
                    };
                    int end=(s+1)*np;
                    if(ages)
                    {
                        for(int g=s*np;g<end;g++)
                        {
                            adults[g]=people.At(3*g+1)+people.At(3*g+2);
                            dividends[g]=div.At(g);
                        }
                    }
                    else
                    {
                        for(int g=s*np;g<end;g++)
                        {
                            adults[g]=people.At(g);
                            dividends[g]=div.At(g);
                        }
                    }
                }
                if(!(svc?["collectCap"] is JObject) && tables.Find("buildings","tax_offices") is JObject office)
                {
                    double jobs=Scalar.OptionalReal(office["jobsPerLevel"])??0;
                    double per=!full && jobs>0?jobs:1;
                    foreach(var b in buildings)
                        if(Scalar.Text(b["type"])=="tax_offices" && !On(b["closed"]) && !On(b["mothballed"]))
                            states[Scalar.Integer(b["state"])].Cap+=Scalar.Real(b["capacity"])/per*(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0);
                }
                bool mint=On(state["fin"]?["on"]) && state["continent"]?["bullion"] is JObject;
                return TaxCollection.Calculate(nations,states,adults,dividends,np,co,fm,full,mint);
            }
            void Book(int n,int t,double due,double paid)
            {
                int i=n*6+t;
                D(f,"baseTotal")[i]+=due;
                D(f,"revTotal")[i]+=paid;
                D(fl,"taxWeek")[i]+=paid;
            }
            public void Taxes()
            {
                var result=TaxInputs();
                result.Collection.CopyTo(D(f,"collect"),0);
                result.Rates.CopyTo(D(f,"effRate"),0);
                if(h["taxG"] is JObject) { var taxG=D(h,"taxG"); Array.Clear(taxG,0,taxG.Length); }
                var own=D(h,"ownTax",nn);
                Array.Clear(own,0,nn);
                var taxState=D(fl,"taxState",ns);
                var wasteState=D(fl,"wasteState",ns);
                var owedState=D(fl,"owedState",ns);
                var starts=new NativeWorld.NumericColumn(w,f["onWeek"]);
                var mult=new NativeWorld.NumericColumn(w,pol?["stateTaxMult"]);
                var farm=new NativeWorld.NumericColumn(w,pol?["farmTaxMult"]);
                var waste=new NativeWorld.NumericColumn(w,state["bureau"]?["d"]);
                var totals=D(f,"baseTotal");var revenues=D(f,"revTotal");var weekly=D(fl,"taxWeek");
                var balances=D(h,"cash");
                var treasury=D(nat,"treasury");
                int width=ns==0?0:balances.Length/ns;
                double[] paidTax=null;
                double Collect(int region,int nation,int profession,double requested,int category)
                {
                    if(!(requested>0))return 0;
                    if((uint)profession>=(uint)width)
                    {
                        object basis=profession>=0?(object)profession:profession==-1?"cash":profession==-2?"adults":"wages";
                        return NativeMoney.HhPayOut(w,region,4,nation,requested,basis,category);
                    }
                    int g=region*width+profession;
                    double value=Math.Min(requested,Math.Max(0,balances[g]));
                    if(!(value>0))return 0;
                    balances[g]-=value;
                    treasury[nation]+=value;
                    paidTax??=NativeMoney.ColumnOfSize(w,h,"taxG",balances.Length*5);
                    paidTax[g*5+category]+=value;
                    return value;
                }
                foreach(var (s,tax,p,due,amount) in result.Assessments)
                {
                    int n=(int)owners.At(s);
                    double paid=Collect(s,n,p,amount,tax);
                    int slot=n*6+tax;
                    totals[slot]+=due;revenues[slot]+=paid;weekly[slot]+=paid;
                    double start=starts.At(n*5+tax);
                    double ramp=start<0?1:Math.Min(1,.6+(1-.6)*(week-start)/52);
                    double eff=Math.Min(result.Collection[s]*mult.At(s,1),ramp);
                    if(tax==1) eff*=farm.At(n,1);
                    double asked=eff*(1-waste.At(n))*due;
                    taxState[s]+=Math.Max(0,paid);
                    wasteState[s]+=Math.Max(0,due-asked);
                    owedState[s]+=Math.Max(0,asked-paid);
                }
                foreach(var (n,due,pool,start,count) in result.Upper)
                {
                    double paid=0;
                    for(int j=start;j<start+count;j++)
                    {
                        var (s,p,value)=result.Payments[j];
                        paid+=Collect(s,n,p,value,4);
                    }
                    if(pool>0) { NativeMoney.Pay(w,3,n,4,n,pool); paid+=pool; own[n]+=pool; }
                    // Book(n,4,due,Math.Max(0,paid)) on the already-resolved columns
                    int slot=n*6+4;
                    double booked=Math.Max(0,paid);
                    totals[slot]+=due;
                    revenues[slot]+=booked;
                    weekly[slot]+=booked;
                }
                if(nn>0 && nat["tariffWeek"] is JObject)
                {
                    var tariffWeek=TaxFieldAccessor(nat,"tariffWeek");
                    for(int n=0;n<nn;n++)
                    {
                        // Book(n,5,tw,tw)
                        double tw=tariffWeek(n,0);
                        int slot=n*6+5;
                        totals[slot]+=tw;
                        revenues[slot]+=tw;
                        weekly[slot]+=tw;
                    }
                }
                if(result.Mint!=null)
                {
                    var mint=D(fl,"mintWeek",nn);
                    for(int n=0;n<nn;n++)
                    {
                        double v=result.Mint[n];
                        if(v<=0) continue;
                        NativeCurrency.MintMoney(w,reasons,scratch,n,v,4,n);
                        mint[n]+=v;
                    }
                }
            }
        }
    }
}
```