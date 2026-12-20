using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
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
            var type=Scalar.Text(b["type"]);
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
                int s=Scalar.Integer(b["state"]),n=Nation(s),idx=n*5+3;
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

            public JObject BudgetInputs()
            {
                using var stream=new MemoryStream();
                using var writer=new BinaryWriter(stream);
                void Short(int i)=>writer.Write((short)i);
                void Num(double value)=>writer.Write(value);
                var types=new List<string>();
                var records=D(f,"obl4");
                bool valid=records?.Length==32*nn;
                for(int n=0;n<nn;n++)
                {
                    writer.Write((byte)V(nat,"publicSpending",n));
                    writer.Write(V(f,"forced",n)!=0);
                    Short((int)V(nat,"poorRelief",n));
                    Num(V(state["socsec"],"size",n,2)); Num(V(f,"pace",n)); Num(V(nat,"debt",n));
                    for(int i=0;i<=8;i++) Num(V(f,"level",n*18+i));
                    if(valid) for(int i=0;i<32;i++) Num(records[n*32+i]);
                }
                bool Eligible(int p)=>V(labour,"wp",p)!=0;
                for(int p=0;p<np;p++) writer.Write(Eligible(p));
                for(int s=0;s<ns;s++)
                {
                    Short(Nation(s)); Num(V(labour,"wage",s*np+hands));
                    if(V(nat,"poorRelief",Nation(s))<=0) continue;
                    for(int p=0;p<np;p++) if(Eligible(p))
                    {
                        int i=s*np+p;
                        Num(V(labour,"supply",i)); Num(V(h,"employed",i)); Num(V(h,"onPlot",i));
                    }
                }
                var bonds=state["credit"]?["bonds"] as JArray??new JArray();
                foreach(var b in bonds) { Short(Scalar.Integer(b["issuer"])); Num(Scalar.Real(b["rate"])); Num(Scalar.Real(b["face"])); }
                int projects=0;
                foreach(var site in state["sites"] as JArray??new JArray())
                {
                    if(On(site["done"])||On(site["abandoned"])||On(site["retool"])||Scalar.OptionalInteger(site["ownerType"])!=4) continue;
                    Short(Scalar.Integer(site["owner"])); writer.Write(Scalar.Text(site["purpose"])=="state");
                    Num(Scalar.OptionalReal(site["cost"])??0); Num(Scalar.OptionalReal(site["weeks"])??double.NaN); projects++;
                }
                for(int i=0;i<buildings.Count;i++)
                {
                    var b=(JObject)buildings[i];
                    int s=Scalar.Integer(b["state"]);
                    var shares=b["shares"] as JArray;
                    bool mixed=shares?.Count>1,missing=b["ownerType"]==null,gov=Scalar.OptionalInteger(b["ownerType"])==4;
                    bool owner=missing||gov||mixed;
                    var staff=new List<(int p,double ladder,double count)>();
                    if(V(nat,"poorRelief",Nation(s))>0 && !On(b["plot"]) && !On(b["closed"]) && !On(b["mothballed"]) &&
                        Scalar.Real(b["capacity"])>0 && b["emp"] is JArray employees)
                    {
                        var lines=NativeLabour.Staff(w,b);
                        for(int j=0;j<Math.Min(lines.Length,Employment.Count(employees));j++)
                        {
                            int p=lines[j].Profession;
                            if(Employment.At(employees,j)>0 && Eligible(p)) staff.Add((p,lines[j].Ladder,Employment.At(employees,j)));
                        }
                    }
                    if(!owner && staff.Count==0) continue;
                    writer.Write(i); Short(s);
                    writer.Write((byte)((owner?1:0)|(missing?2:0)|(gov?4:0)|(mixed?8:0)));
                    if(owner)
                    {
                        string type=Scalar.Text(b["type"]);
                        if(!types.Contains(type)) types.Add(type);
                        Short(types.IndexOf(type)); Short(Scalar.OptionalInteger(b["ownerNation"])??Nation(s)); Num(Scalar.OptionalReal(b["run"])??double.NaN);
                        var account=b["acct"];
                        Num(WeeklyAccount.Optional(account,WeeklyAccount.Field.Wages)??double.NaN);
                        Num(WeeklyAccount.Optional(account,WeeklyAccount.Field.Inputs)??double.NaN);
                        Num(WeeklyAccount.Optional(account,WeeklyAccount.Field.Revenue)??double.NaN);
                        if(mixed)
                        {
                            Short(shares.Count);
                            foreach(var share in shares) { writer.Write(Direct(share)); Num(Scalar.Real(share["lv"])); }
                        }
                    }
                    Short(staff.Count);
                    if(staff.Count>0) Num(Scalar.OptionalReal(b["wage"])??0);
                    foreach(var job in staff) { Short(job.p); Num(job.ladder); Num(job.count); }
                }
                return new JObject { ["nations"]=nn,["states"]=ns,["professions"]=np,["records"]=valid,["bonds"]=bonds.Count,
                    ["projects"]=projects,["types"]=new JArray(types),["data"]=stream.ToArray() };
            }

            public void Budget()
            {
                using var input=Reader(BudgetLines.Run(BudgetInputs(),tables));
                int Int()=>input.ReadInt32();
                double Num()=>input.ReadDouble();
                for(int n=0;n<nn;n++)
                {
                    int flags=Int();
                    for(int l=0;l<=8;l++) if((flags&(1<<l))!=0) D(f,"level")[n*18+l]=Num();
                    if((flags&512)!=0) w.Column<byte>(f["works"])[n]=0;
                }
                for(int i=Int();i>=0;i=Int())
                {
                    int flags=input.ReadByte();
                    if((flags&1)!=0) buildings[i]["ownerType"]=4;
                    if((flags&2)!=0) BuildingMetrics.Put(buildings[i],BuildingMetrics.Field.Cap,Num());
                }
                D(f,"obl4",32*nn);
                for(int n=0;n<nn;n++)
                {
                    double fund=Num();
                    if(state["research"]?["fund"] is JObject col) w.Column<double>(col)[n]=fund;
                    for(int l=0;l<18;l++) D(f,"need")[n*18+l]=Num();
                }
                for(int i=Int();i>=0;i=Int())
                {
                    int line=input.ReadByte(),s=Scalar.Integer(buildings[i]["state"]),n=Scalar.OptionalInteger(buildings[i]["ownerNation"])??Nation(s);
                    double paid=NativeMoney.HhPayIn(w,4,n,s,Num(),"wages");
                    BookSpend(w,n,line,paid,s);
                    if(paid>0) D(fl,"wageBase")[s]+=paid;
                }
                for(int s=0;s<ns;s++)
                {
                    int n=Nation(s);
                    double paid=0;
                    for(int p=Int();p>=0;p=Int()) paid+=NativeMoney.HhPayIn(w,4,n,s,Num(),p);
                    BookSpend(w,n,7,paid,s);
                }
                if(input.BaseStream.Position!=input.BaseStream.Length) throw new InvalidDataException("Budget packet length");
            }
        }
    }
}
