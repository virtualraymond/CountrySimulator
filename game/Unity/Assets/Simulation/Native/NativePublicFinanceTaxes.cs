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
                for(int n=0;n<nn;n++)
                {
                    var row=nations[n]=new TaxCollection.Nation {
                        Capital=(int)V(f,"capital",n),Tariff=V(nat,"tariffLevel",n)>0,Need=V(f,"stamp",n*2+1)>0?1:0,
                        Farm=V(pol,"farmTaxMult",n,1),Waste=V(state["bureau"],"d",n),
                        Lower=V(f,"band",3*n),Upper=V(f,"band",3*n+2),Payout=V(fl,"payoutBase",n),
                        DivHH=V(fl,"divHH",n),DivPool=V(fl,"divPool",n),Cash=V(nat,"ownersCash",n),Output=V(nat,"outputYear",n)
                    };
                    for(int t=0;t<5;t++)
                    {
                        int i=n*5+t;
                        row.SetTax(t,V(f,"on",i),V(f,"onWeek",i),V(f,"rate",i),week);
                    }
                    if(row.On[2])for(int i=n*ng;i<(n+1)*ng;i++)if(duty.At(i)>0)row.Need++;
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
                    for(int g=s*np;g<(s+1)*np;g++)
                    {
                        adults[g]=pop!=null?people.At(3*g+1)+people.At(3*g+2):people.At(g);
                        dividends[g]=div.At(g);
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
                if(h["taxG"] is JObject) Array.Clear(D(h,"taxG"),0,D(h,"taxG").Length);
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
                if(nat["tariffWeek"] is JObject)
                {
                    // Road tolls are booked on the tariff line.
                    var tolls=fl["roadTolls"] is JObject t ? w.Column<double>(t) : null;
                    for(int n=0;n<nn;n++)
                    {
                        double paid=V(nat,"tariffWeek",n)+(tolls==null ? 0 : tolls[n]);
                        Book(n,5,paid,paid);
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
