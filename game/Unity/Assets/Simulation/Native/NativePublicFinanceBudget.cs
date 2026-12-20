using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePublicFinance
    {
        static bool Direct(JToken x)=>Scalar.OptionalInteger(x["type"])==4 && x["heldBy"]?.Type is null or JTokenType.Null;
        public static int LineOf(NativeWorld w,JObject b)
        {
            bool owned=b["shares"] is JArray shares && shares.Count>1?
                shares.Any(x=>Direct(x) && Scalar.Real(x["lv"])>0):Scalar.OptionalInteger(b["ownerType"])==4;
            if(!owned) return -1;
            var type=BuildingMetrics.KindOf(b);
            var rows=w.Data["buildings"];
            var row=rows?["index"]?[type] is JValue idx?rows["rows"][(int)idx]:null;
            return type switch {
                "tax_offices" or "government_offices"=>0,
                "school" or "trade_school" or "university"=>1,
                "hospital" or "sanitation_works"=>2,
                "telegraph_office" or "cable_station" or "telephone_exchange" or "tramway"=>5,
                _ when Scalar.OptionalFlag(row?["public"])==true=>Scalar.Text(row["line"]) switch {
                    "education"=>1,"health"=>2,"infra" or "infrastructure"=>5,_=>0},
                "railway" or "port" or "wagons" or "wagonyard"=>5,_=>6
            };
        }

        static double[] Ensure(NativeWorld w,JToken owner,string key,int size)
        {
            if(owner[key] is JObject col && w.Column<double>(col) is double[] arr && arr.Length==size) return arr;
            var values=new double[size];
            owner[key]=w.AddColumn(values);
            return values;
        }
        static void EnsureMonth(NativeWorld w)
        {
            int size=Scalar.Integer(w.State["dims"]["nNations"]);
            Ensure(w,w.State["fiscal"],"lineMonth",size);
            Ensure(w,w.State["fiscal"],"siteMonth",size);
        }
        public static void BookSite(NativeWorld w,int n,double amount)
        {
            if(!(amount>0)) return;
            EnsureMonth(w);
            w.Column<double>(w.State["fiscal"]["siteMonth"])[n]+=amount;
        }
        public static void BookPaid(NativeWorld w,int n,int line,double amount)
        {
            if(!(amount>0) || !(w.State["fiscal"] is JObject f)) return;
            w.Column<double>(w.State["flows"]["spendWeek"])[n*18+line]+=amount;
            w.Column<double>(f["spendTotal"])[n*18+line]+=amount;
        }
        public static void BookUnpaid(NativeWorld w,int n,int line,double amount)
        {
            if(!(amount>0) || !(w.State["fiscal"] is JObject f)) return;
            if(line!=10) w.Column<double>(f["spendMonth"])[n]+=amount;
            if(line>=0 && line<=7) { EnsureMonth(w); w.Column<double>(f["lineMonth"])[n]+=amount; }
        }
        public static void BookSpend(NativeWorld w,int n,int line,double amount,int s=-1)
        {
            if(!(amount>0)) return;
            BookPaid(w,n,line,amount);
            if(s>=0) Ensure(w,w.State["flows"],"spendState",Scalar.Integer(w.State["dims"]["nStates"]))[s]+=amount;
            BookUnpaid(w,n,line,amount);
        }

        internal static Action<int> TaxPass(NativeWorld w,JArray reasons,JObject scratch) =>
            new Week(w,reasons,scratch).ProfitTax;

        public static void BuildingTax(NativeWorld w,JArray reasons,JObject scratch,int b)
        {
            if(w.State["fiscal"] is JObject) new Week(w,reasons,scratch).ProfitTax(b);
        }
        sealed partial class Week
        {
            public void ProfitTax(int i)
            {
                var b=buildings[i];
                double profit=BuildingMetrics.Read(b,BuildingMetrics.Field.Profit)??0;
                BuildingMetrics.Put(b,BuildingMetrics.Field.Profit,0);
                double fraction=Scalar.OptionalInteger(b["ownerType"])==4?0:1;
                if(b["shares"] is JArray shares && shares.Count>1)
                {
                    double total=0,gov=0;
                    foreach(var x in shares) { total+=Scalar.Real(x["lv"]); if(Direct(x)) gov+=Scalar.Real(x["lv"]); }
                    fraction=total>0?1-gov/total:1;
                }
                int s=BuildingMetrics.StateOf(b),n=Nation(s),idx=n*5+3;
                if(fraction<=0 || V(f,"on",idx)==0) return;
                double due=V(f,"rate",idx)*Math.Max(0,profit)*fraction;
                if(!(due>0)) return;
                double start=V(f,"onWeek",idx);
                double ramp=start<0?1:Math.Min(1,.6+(1-.6)*(week-start)/52);
                double asked=Math.Min(V(f,"collect",s)*V(pol,"stateTaxMult",s,1),ramp)*(1-V(state["bureau"],"d",n))*due;
                double paid=Math.Min(asked,Math.Max(0,Scalar.Real(b["cash"])));
                if(paid>0) NativeMoney.Pay(w,1,i,4,n,paid);
                Book(n,3,due,Math.Max(0,paid));
                D(fl,"taxState",ns)[s]+=Math.Max(0,paid);
                D(fl,"wasteState",ns)[s]+=Math.Max(0,due-asked);
                D(fl,"owedState",ns)[s]+=Math.Max(0,asked-paid);
            }

            public void Budget()
            {
                var plan=new BudgetLines.Plan(nn,ns,np);
                var levels=D(f,"level");
                var records=D(f,"obl4");
                if(records?.Length!=32*nn)records=null;
                for(int n=0;n<nn;n++)
                {
                    int offset=n*18;
                    int flags=plan.Nation(n,(byte)V(nat,"publicSpending",n),V(f,"forced",n)!=0,
                        (int)V(nat,"poorRelief",n),V(state["socsec"],"size",n,2),V(f,"pace",n),V(nat,"debt",n),
                        levels,offset,records,n*32);
                    for(int l=0;l<=8;l++)if((flags&(1<<l))!=0)levels[offset+l]=plan.Levels[offset+l];
                    if((flags&512)!=0)w.Column<byte>(f["works"])[n]=0;
                }
                var eligible=new bool[np];
                for(int p=0;p<np;p++)eligible[p]=V(labour,"wp",p)!=0;
                NativeWorld.NumericColumn Read(JToken obj,string key)=>new NativeWorld.NumericColumn(w,obj?[key]);
                var wage=Read(labour,"wage");
                var supply=Read(labour,"supply");
                var employed=Read(h,"employed");
                var onPlot=Read(h,"onPlot");
                for(int s=0;s<ns;s++)
                {
                    int n=Nation(s);
                    plan.State(s,n,wage.At(s*np+hands));
                    if(plan.Step[n]<=0)continue;
                    for(int p=0;p<np;p++)if(eligible[p])
                    {
                        int i=s*np+p;
                        plan.Jobless(s,p,supply.At(i),employed.At(i),onPlot.At(i));
                    }
                }
                if(state["credit"]?["bonds"] is JArray bonds)
                    foreach(var bond in bonds)plan.Bond(Scalar.Integer(bond["issuer"]),Scalar.Real(bond["rate"]),Scalar.Real(bond["face"]));

                var types=new Dictionary<string,BudgetLines.Building>();
                for(int i=0;i<buildings.Count;i++)
                {
                    var b=(JObject)buildings[i];
                    int s=BuildingMetrics.StateOf(b);
                    int n=plan.Owner[s];
                    if(plan.Floor[s]>0 && !On(b["plot"]) && !On(b["closed"]) && !On(b["mothballed"]) &&
                        Scalar.Real(b["capacity"])>0 && b["emp"] is JArray employees)
                    {
                        var lines=NativeLabour.Staff(w,b);
                        double pay=Scalar.OptionalReal(b["wage"])??0;
                        int count=Math.Min(lines.Length,Employment.Count(employees));
                        for(int j=0;j<count;j++)
                        {
                            int p=lines[j].Profession;
                            double hired=Employment.At(employees,j);
                            if(hired>0 && (uint)p<(uint)np && eligible[p])plan.Staff(s,p,pay*lines[j].Ladder,hired);
                        }
                    }
                    var shares=b["shares"] as JArray;
                    bool missing=b["ownerType"]==null,gov=Scalar.OptionalInteger(b["ownerType"])==4;
                    double? mixed=null;
                    if(shares?.Count>1)
                    {
                        double direct=0,total=0;
                        foreach(var share in shares)
                        {
                            double lv=Scalar.Real(share["lv"]);
                            total+=lv;
                            if(Direct(share))direct+=lv;
                        }
                        mixed=total>0?direct/total:0;
                    }
                    if(!missing && !gov && mixed==null)continue;
                    string type=BuildingMetrics.KindOf(b);
                    if(!types.TryGetValue(type,out var info))types[type]=info=new BudgetLines.Building(tables,type);
                    var account=b["acct"];
                    var change=plan.Plant(i,info,Scalar.OptionalInteger(b["ownerNation"])??n,missing,gov,
                        BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??double.NaN,
                        WeeklyAccount.Optional(account,WeeklyAccount.Field.Wages)??double.NaN,
                        WeeklyAccount.Optional(account,WeeklyAccount.Field.Inputs)??double.NaN,
                        WeeklyAccount.Optional(account,WeeklyAccount.Field.Revenue)??double.NaN,mixed);
                    if(change.Assign)b["ownerType"]=4;
                    if(change.Capped)BuildingMetrics.Put(b,BuildingMetrics.Field.Cap,change.Limit);
                }
                plan.TotalRelief();
                if(state["sites"] is JArray sites)
                    foreach(var site in sites)
                    {
                        if(On(site["done"])||On(site["abandoned"])||On(site["retool"])||Scalar.OptionalInteger(site["ownerType"])!=4)continue;
                        plan.Project(Scalar.Integer(site["owner"]),Scalar.Text(site["purpose"])=="state",
                            Scalar.OptionalReal(site["cost"])??0,Scalar.OptionalReal(site["weeks"])??double.NaN);
                    }
                D(f,"obl4",32*nn);
                if(state["research"]?["fund"] is JObject col)
                {
                    var fund=w.Column<double>(col);
                    for(int n=0;n<nn;n++)fund[n]=plan.Fund(n);
                }
                Array.Copy(plan.Need,D(f,"need"),plan.Need.Length);
                foreach(var bonus in plan.Bonuses)
                {
                    var b=buildings[bonus.building];
                    int s=BuildingMetrics.StateOf(b),n=Scalar.OptionalInteger(b["ownerNation"])??plan.Owner[s];
                    double paid=NativeMoney.HhPayIn(w,4,n,s,bonus.amount,"wages");
                    BookSpend(w,n,bonus.line,paid,s);
                    if(paid>0)D(fl,"wageBase")[s]+=paid;
                }
                for(int s=0;s<ns;s++)
                {
                    int n=plan.Owner[s];
                    double paid=0;
                    for(int p=0;p<np;p++)
                    {
                        double amount=plan.Payment(s,p);
                        if(amount>0)paid+=NativeMoney.HhPayIn(w,4,n,s,amount,p);
                    }
                    BookSpend(w,n,7,paid,s);
                }
            }
        }
    }
}
