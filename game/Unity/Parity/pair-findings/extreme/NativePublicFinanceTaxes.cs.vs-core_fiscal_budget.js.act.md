# NativePublicFinanceTaxes.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePublicFinanceTaxes.cs`
- JavaScript reference: `core/fiscal/budget.js`
- Model: claude-opus-5-5 (high effort); 16906 tokens in, 10767 out, about $0.28
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

**Note on the reference.** The JavaScript supplied is `core/fiscal/budget.js`. It covers budget lines, relief and repayment. It does not contain the tax collection that this C# file implements. I therefore treated the existing C# as the behavioural reference and kept every value, the floating-point order and every write identical to it.

**1. Changes**

All speedups below are estimates and unmeasured.

1. **Nation loop in `TaxInputs`: resolve each input column once.**
   - Area: data layout and hot-path hoisting.
   - Reason: `V()` used to run up to two `JObject` string-key lookups plus a `w.Column(...)` resolution on every call. That is 15 calls per nation for the tax slots plus 12 for the other inputs.
   - Fix: each `(obj,key)` is now resolved once into a reader that keeps exactly the old `JArray` / `JObject` / fallback semantics.
   - Estimated speedup: about 3–8× for that loop.
2. **Tariff booking loop in `Taxes`.**
   - Area: hot-path hoisting.
   - Reason: each nation used to do two `V(nat,"tariffWeek",n)` calls and three `D(...)` lookups inside `Book`. Nothing outside this file runs inside that loop.
   - Fix: the column and the three target arrays are now fetched once before the loop. The write order is unchanged (baseTotal, then revTotal, then taxWeek).
   - Estimated speedup: about 4–6× for that loop.
3. **State × profession loop in `TaxInputs`.**
   - Area: hot-path restructuring.
   - Reason: `pop!=null` does not change inside the loop but was tested for every profession of every state.
   - Fix: the branch is moved outside, with one loop per case. The arithmetic is identical.
   - Estimated speedup: about 1.1–1.3× for that loop.
4. **Clearing `taxG`.**
   - Area: allocations / lookups.
   - Reason: `D(h,"taxG")` was looked up twice.
   - Fix: it is now looked up once.
   - Gain: negligible but free.

**Not done:** a structure-of-arrays layout for the nation and state inputs, and index-based iteration of `Assessments`, `Upper` and `Payments`. Both would need changes to `TaxCollection` (its `Nation`/`State` classes and its result types), which lives in another file. I estimate up to 2× on input preparation (unmeasured). I left `Book` re-fetching its arrays inside the `Upper` loop, because `NativeMoney.Pay` and `HhPayOut` run there and could in principle replace those columns.

**2. Risks**

- **Change 1 (exception timing):** the readers are only created when `nn>0`, and in the same order the original first touched each key. The one possible difference is a malformed save, where a bad column marker could now throw slightly earlier. It would be the same exception type, and it would still happen before any state is mutated. Results for valid data are identical.
- **Change 2:** none. No external code runs between the hoisted fetch and its uses.
- **Changes 3 and 4:** none.

**3. Optimised file**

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
                if(obj?[key] is JArray list) return index<list.Count?Scalar.OptionalReal(list[index])??fallback:fallback;
                if(!(obj?[key] is JObject col)) return fallback;
                return NativeWorld.NumberAt(w.Column(col), index);
            }
            // Same semantics as V(obj,key,index,fallback), with the key lookup and column resolution done once.
            Func<int,double> Reader(JToken obj,string key,double fallback=0)
            {
                var tok=obj?[key];
                if(tok is JArray list) return index=>index<list.Count?Scalar.OptionalReal(list[index])??fallback:fallback;
                if(!(tok is JObject col)) return _=>fallback;
                var data=w.Column(col);
                return index=>NativeWorld.NumberAt(data,index);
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
                    var rCapital=Reader(f,"capital");
                    var rTariff=Reader(nat,"tariffLevel");
                    var rStamp=Reader(f,"stamp");
                    var rFarm=Reader(pol,"farmTaxMult",1);
                    var rWaste=Reader(state["bureau"],"d");
                    var rBand=Reader(f,"band");
                    var rPayout=Reader(fl,"payoutBase");
                    var rDivHH=Reader(fl,"divHH");
                    var rDivPool=Reader(fl,"divPool");
                    var rCash=Reader(nat,"ownersCash");
                    var rOutput=Reader(nat,"outputYear");
                    var rOn=Reader(f,"on");
                    var rOnWeek=Reader(f,"onWeek");
                    var rRate=Reader(f,"rate");
                    for(int n=0;n<nn;n++)
                    {
                        var row=nations[n]=new TaxCollection.Nation {
                            Capital=(int)rCapital(n),Tariff=rTariff(n)>0,Need=rStamp(n*2+1)>0?1:0,
                            Farm=rFarm(n),Waste=rWaste(n),
                            Lower=rBand(3*n),Upper=rBand(3*n+2),Payout=rPayout(n),
                            DivHH=rDivHH(n),DivPool=rDivPool(n),Cash=rCash(n),Output=rOutput(n)
                        };
                        for(int t=0;t<5;t++)
                        {
                            int i=n*5+t;
                            row.SetTax(t,rOn(i),rOnWeek(i),rRate(i),week);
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
                var workers=peasants?new NativeLabour.WorkerSupply(w):default;
                var wf=D(f,"wf");
                bool hasPop=pop!=null;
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
                    if(hasPop)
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
                if(h["taxG"] is JObject) { var tg=D(h,"taxG"); Array.Clear(tg,0,tg.Length); }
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
                    Book(n,4,due,Math.Max(0,paid));
                }
                if(nat["tariffWeek"] is JObject tariffCol && nn>0)
                {
                    var tariffData=w.Column(tariffCol);
                    var bt=D(f,"baseTotal");var rt=D(f,"revTotal");var tw=D(fl,"taxWeek");
                    for(int n=0;n<nn;n++)
                    {
                        double v=NativeWorld.NumberAt(tariffData,n);
                        int i=n*6+5;
                        bt[i]+=v;
                        rt[i]+=v;
                        tw[i]+=v;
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