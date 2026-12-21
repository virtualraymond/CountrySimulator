using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeCurrency
    {
        // Table rows are immutable across campaign forks. The kernels consume GameTables.
        static readonly ConditionalWeakTable<JObject,GameTables> Cache = new ConditionalWeakTable<JObject,GameTables>();
        // Loaded campaigns already own the canonical tables. Only standalone
        // inputs without a campaign need to construct them from the wire data.
        static GameTables Tables(NativeWorld w) => w.Data.Annotation<GameTables>() ?? Cache.GetValue(w.Data, data =>
        {
            var rows = new JObject();
            foreach (var key in new[]{"goods","overseas_regions","nations","states","techs"})
                if (data[key] != null) rows[key] = data[key];
            var json = rows.ToString(Formatting.None);
            return new GameTables(json, GameTables.HashText(json));
        });

        static GameDate Date(NativeWorld w) => new GameDate(Scalar.Integer(w.State["week"]),Scalar.OptionalInteger(w.State["startYear"]) ?? 1836);
        static int Count(NativeWorld w) => Scalar.Integer(w.State["dims"]["nNations"]);
        static string Id(NativeWorld w,int n) => Scalar.Text(w.Data["nations"]["rows"][n]["id"]);
        static double Get(NativeWorld w,JToken field,int i,double fallback=0) =>
            field == null || field.Type==JTokenType.Null ? fallback : NativeWorld.NumberAt(w.Column(field), i);
        static void Set(NativeWorld w,JToken field,int i,double x)
        {
            var a = w.Column(field);
            NativeWorld.SetNumber(a, i, x);
        }
        static void Emit(NativeWorld w,JArray log,JObject item)
        {
            var record = new JObject {["week"]=w.State["week"]};
            foreach(var p in item.Properties()) record[p.Name]=p.Value;
            log.Add(record);
        }
        static void Alert(NativeWorld w,JObject alert) => Emit(w,(JArray)w.State["alerts"],alert);
        static double BankRate(NativeWorld w,int n) => Get(w,w.State["central"]?["on"],n)!=0
            ? Get(w,w.State["central"]["rate"],n) : Scalar.OptionalReal(w.State["continent"]["rate"]) ?? .05;

        public static double MintMoney(NativeWorld w,JArray reasons,JObject scratch,int n,double value,int holderType,int holderId)
        {
            if (!(value>0)) return 0;
            NativeFinance.BankOp(w,reasons,scratch,n,8,holderType,holderId,value);
            var b=w.State["banks"];
            if (!(b["issued"] is JObject) || w.Column(b["issued"]).Length!=Count(w))
                b["issued"]=w.AddColumn(new double[Count(w)]);
            w.Column<double>(b["issued"])[n]+=value;
            return value;
        }

        // Settlement can post thousands of transfers against the same reserves.
        // Keep live column references. The credit fallback still posts immediately.
        internal sealed class ReserveColumns
        {
            internal readonly double[] Gold,Silver,Par;
            internal readonly NativeWorld.NumericColumn Standard;
            internal readonly double Price;
            // Service clearing holds standards and the silver price fixed.
            // Cache the choice only. Vault balances change on every transfer.
            sbyte[] firstMetal;
            internal bool TryShipFirst(int from,int to,double gold)
            {
                // ShipMetal also leaves dust and nonpositive transfers alone.
                // Positive infinity requires the full credit path.
                if(!(gold>1e-12))return true;
                if(double.IsInfinity(gold))return false;
                firstMetal??=new sbyte[Gold.Length];
                int first=firstMetal[from];
                if(first==0)
                {
                    double standard=Standard.At(from);
                    first=standard==0 || standard==1 && Price>1/15.5 ? 1 : 2;
                    firstMetal[from]=(sbyte)first;
                }
                var stock=first==1 ? Silver : Gold;
                double unit=first==1 ? Price : 1;
                // On a shortage leave both stocks untouched so ShipMetal
                // can consume the two metals in order and open any loan.
                if(!(unit>0 && stock[from]>0 && stock[from]*unit>=gold))return false;
                double amount=gold/unit;
                stock[from]-=amount;
                stock[to]+=amount;
                return true;
            }

            internal ReserveColumns(NativeWorld w)
            {
                var b=w.State["banks"];var nat=w.State["nations"];
                Gold=w.Column<double>(b["gold"]);Silver=w.Column<double>(b["silver"]);
                Par=w.Column<double>(nat["par"]);
                Standard=new NativeWorld.NumericColumn(w,nat["standard"]);
                Price=Scalar.Real(w.State["continent"]["bullion"]["silverPrice"]);
            }
        }
        public static double ShipMetal(NativeWorld w,JArray reasons,JObject scratch,int from,int to,double gold,int region=-1)
            =>ShipMetal(w,reasons,scratch,from,to,gold,region,null);

        internal static double ShipMetal(NativeWorld w,JArray reasons,JObject scratch,int from,int to,double gold,int region,ReserveColumns reserves)
        {
            if (!(gold>0) || from==to) return 0;
            var b=reserves==null?w.State["banks"]:null; var nat=reserves==null?w.State["nations"]:null;
            var bu=reserves==null?w.State["continent"]["bullion"]:null;
            var vault=reserves?.Gold??w.Column<double>(b["gold"]);
            if (from==-1) { vault[to]+=gold; return gold; }
            double need=gold, price=reserves?.Price??Scalar.Real(bu["silverPrice"]), standard=reserves==null?Get(w,nat["standard"],from):reserves.Standard.At(from);
            bool silverFirst=to!=-1 && (standard==0 || standard==1 && price>1/15.5);
            for (int k=0;k<(to==-1?1:2) && need>1e-12;k++)
            {
                bool silver=(k==0)==silverFirst;
                var stock=silver?(reserves?.Silver??w.Column<double>(b["silver"])):vault;
                double unit=silver?price:1, take=Math.Min(need,Math.Max(0,stock[from])*unit);
                if (!(take>0)) continue;
                stock[from]-=take/unit;
                if(to!=-1) stock[to]+=take/unit;
                need-=take;
            }
            if (need<=1e-12) return gold;
            b??=w.State["banks"];
            if(to==-1)bu??=w.State["continent"]["bullion"];
            var par=reserves?.Par??w.Column<double>(nat["par"]);
            if(to==-1)
            {
                var purse=w.Column<double>(w.State["continent"]["overseas"]["purse"]);
                if(region>=0) purse[region]-=need;
                else
                {
                    double total=0;
                    foreach(double x in purse) total+=Math.Max(0,x);
                    for(int i=0;i<purse.Length;i++) purse[i]-=total>0?need*Math.Max(0,purse[i])/total:need/purse.Length;
                }
                w.Column<double>(bu["owed"])[from]+=need;
                w.Column<double>(b["foreign"])[from]-=need/par[from];
            }
            else
            {
                double conf=Get(w,b["conf"],to,60);
                double rate=BankRate(w,to)+.02+.04*(1-Math.Max(0,Math.Min(100,conf))/100)+.005;
                NativeFinance.NewLoan(w,reasons,scratch,new JObject { ["bank"]=to, ["kind"]="interbank", ["bType"]=8, ["bId"]=from,
                    ["principal"]=need/par[to], ["rate"]=rate });
            }
            return gold-need;
        }

        static void Mine(NativeWorld w,JArray reasons,JObject scratch)
        {
            var s=w.State; var b=s["banks"]; var bu=s["continent"]["bullion"]; var o=s["continent"]["overseas"] as JObject;
            double[] Read(JToken field)=>NativeWorld.Numbers(w.Column(field));
            var week=new Bullion.Week {
                Year=Date(w).Year, Rush=Scalar.Integer(bu["plan"]["rushStart"]), Fields=Scalar.Integer(bu["plan"]["newFields"]),
                PreviousEra=Scalar.OptionalInteger(bu["era"]), Rate=Scalar.OptionalReal(bu["rate"]),
                GoldStock=Scalar.Real(bu["goldStock"]), SilverStock=Scalar.Real(bu["silverStock"]),
                OpeningStock=Scalar.OptionalReal(bu["goldStock0"]), SilverPrice=Scalar.Real(bu["silverPrice"]),
                Miners=Read(s["nations"]["goldMiner"]), Par=Read(s["nations"]["par"]),
                Gold=w.Column<double>(b["gold"]), Silver=w.Column<double>(b["silver"]),
                Made=w.Column<double>(s["flows"]["metalMade"])
            };
            if(o!=null && w.Column(o["purse"]).Length>0)
            {
                week.Purse=Read(o["purse"]);
                if(o["normalPurse"] is JObject)week.Normal=Read(o["normalPurse"]);
            }
            var buildings=(JArray)s["buildings"];
            if(!NativeWorld.AnyPositive(week.Miners))
            {
                int width=Scalar.Integer(s["dims"]["nGoods"]);
                var nation=w.Column(s["states"]["nation"]);
                int gold=Scalar.OptionalInteger(w.Data["goods"]?["index"]?["gold"])??-1;
                int silver=Scalar.OptionalInteger(w.Data["goods"]?["index"]?["silver"])??-1;
                // Read each shelf once. Process all gold lots before silver, in building order.
                List<(int Building,double Amount)> later=null;
                void Include(int i,int metal,int good,double amount)
                {
                    int state=BuildingMetrics.StateOf(buildings[i]), cell=state*width+good;
                    if(!week.Cells.ContainsKey(cell))week.Cells.Add(cell,(Get(w,s["stocks"]["qty"],cell),Get(w,s["flows"]["used"],cell)));
                    week.Lots.Add((i,NativeWorld.IntegerAt(nation,state),cell,metal,amount));
                }
                for(int i=0;i<buildings.Count;i++)
                {
                    var held=buildings[i]["held"] as JObject;
                    if(held==null)continue;
                    double g=0,v=0;
                    if(held.Annotation<NativeWorld.Shelf>() is NativeWorld.Shelf shelf)
                    {
                        for(int j=0;j<shelf.Count;j++)
                        {
                            var item=shelf.Items[j];
                            if(item.Good=="gold")g=item.Quantity;
                            else if(item.Good=="silver")v=item.Quantity;
                        }
                    }
                    else
                    {
                        g=Scalar.OptionalReal(held["gold"])??0;
                        v=Scalar.OptionalReal(held["silver"])??0;
                    }
                    if(gold>=0 && !(g<=0))Include(i,0,gold,g);
                    if(silver>=0 && !(v<=0))(later??=new List<(int,double)>()).Add((i,v));
                }
                if(later!=null)foreach(var lot in later)Include(lot.Building,1,silver,lot.Amount);
            }
            week.Apply(Tables(w));
            if(week.Reason!=null)Emit(w,reasons,week.Reason);
            bu["era"]=week.Era;
            NativeWorld.Put(bu,"timelineWeek",week.Timeline);
            NativeWorld.Put(bu,"minedWeek",week.Mined);
            NativeWorld.Put(bu,"outputWeek",week.Output);
            NativeWorld.Put(bu,"goldStock",week.GoldStock);
            NativeWorld.Put(bu,"silverStock",week.SilverStock);
            foreach(var row in week.Cells)
            {
                Set(w,s["stocks"]["qty"],row.Key,row.Value.Stock);
                Set(w,s["flows"]["used"],row.Key,row.Value.Used);
            }
            foreach(var row in week.Consumed)
                NativeWorld.Shelf.Write(buildings[row.Building]["held"],row.Metal==0?"gold":"silver",0);
            foreach(var row in week.Payments)
                NativeFinance.BankOp(w,reasons,scratch,row.Nation,8,row.Building<0?3:1,
                    row.Building<0?row.Nation:row.Building,row.Value);
            if(week.UpdatedPurse!=null)week.UpdatedPurse.CopyTo(w.Column(o["purse"]),0);
        }

        // Close updates monetary columns only. The book stays fixed until the
        // subsequent bank postings, so no temporary claim arrays are needed.
        sealed class NativeEntries : Currency.Entries
        {
            readonly JToken s;
            internal NativeEntries(JToken state) { s=state; }
            internal override void ApplyClaims(Currency.Revaluation change)
            {
                foreach(var loan in (s["credit"]?["loans"] as JArray)??new JArray())
                {
                    int cur=Scalar.Integer(loan["cur"]),bank=Scalar.Integer(loan["bank"]),borrower=Scalar.Integer(loan["bId"]);
                    bool foreign=bank>=0 && cur!=bank, inter=Scalar.Text(loan["kind"])=="interbank" && borrower>=0 && cur!=borrower;
                    if(!foreign && !inter) continue;
                    change.Loan(cur,foreign?bank:-1,inter?borrower:-1,
                        Scalar.Real(loan["principal"])+(Scalar.OptionalReal(loan["arrears"])??0));
                }
                foreach(var bond in (s["credit"]?["bonds"] as JArray)??new JArray())
                {
                    if(Scalar.Text(bond["holderType"])!="foreign" || Scalar.Integer(bond["issuer"])==Scalar.Integer(bond["holder"]) || Scalar.Real(bond["face"])<=0) continue;
                    change.Bond(Scalar.Integer(bond["issuer"]),Scalar.Integer(bond["holder"]),Scalar.Real(bond["face"]));
                }
            }
        }

        public static void WeeklyCurrency(NativeWorld w,JArray reasons,JObject scratch)
        {
            Mine(w,reasons,scratch);
            var s=w.State; var b=s["banks"]; var nat=s["nations"]; var bu=s["continent"]["bullion"];
            var o=s["continent"]["overseas"] as JObject;
            var date=Date(w);
            int count=Count(w),slot=GameDate.Slot(date.Week, 13);
            double stock=Currency.WeeklySilver(Scalar.Real(bu["silverStock"]),date.Year);
            var ledger=new NativeEntries(s);
            // Most money columns are doubles. Narrow legacy columns need
            // their converted results applied back to the same storage.
            List<(JToken Field,double[] Values)> converted=null;
            double[] Read(JToken field)=>NativeWorld.Numbers(w.Column(field));
            double[] Balance(JToken field)
            {
                var values=w.Column(field);
                if(values is double[] direct)return direct;
                var numbers=NativeWorld.Numbers(values);
                (converted??=new List<(JToken,double[])>()).Add((field,numbers));
                return numbers;
            }
            var history=new double[count];
            var ring=Read(bu["drainRing"]);
            for(int i=0;i<count;i++)history[i]=ring[i*13+slot];
            var purse=o==null?Array.Empty<double>():Balance(o["purse"]);
            var draining=Balance(bu["drainOn"]);
            double price=Currency.Close(count,o==null?-1:purse.Length,date.Year,Scalar.Real(bu["plan"]["oldRealmsGold"]),
                Scalar.Real(bu["silverPrice"]),Balance(b["gold"]),Balance(b["silver"]),Balance(b["hoardGold"]),Balance(b["hoardSilver"]),
                Balance(b["foreign"]),Balance(b["foreignBonds"]),Balance(bu["owed"]),Balance(bu["parNoted"]),draining,Balance(nat["par"]),
                history,purse,o==null?Array.Empty<double>():Read(o["normalPurse"]),Read(b["hoard"]),Read(nat["standard"]),
                Read(nat["metalPar"]),Read(bu["coinW"]),Read(bu["coinStart"]),ledger);
            if(converted!=null)foreach(var pair in converted)
                for(int i=0;i<pair.Values.Length;i++)Set(w,pair.Field,i,pair.Values[i]);
            NativeWorld.Put(bu,"silverStock",stock);
            NativeWorld.Put(bu,"silverPrice",price);
            for(int i=0;i<count;i++)
            {
                Set(w,bu["drainRing"],i*13+slot,history[i]);
            }
            foreach(var row in ledger.Floats)
            {
                int n=row.Nation;double amount=Get(w,nat["par"],n);
                Emit(w,reasons,new JObject { ["kind"]="fx", ["actor"]=new JObject { ["type"]="nation", ["id"]=Id(w,n) },
                    ["act"]="float", ["amount"]=amount, ["because"]=new JArray { new JObject { ["factor"]="par_change",
                    ["value"]=row.Amount }, new JObject { ["factor"]="target", ["value"]=amount } } });
            }
            foreach(var row in ledger.Revalue)NativeFinance.BankOp(w,reasons,scratch,row.Nation,13,0,row.Nation,row.Amount);
            foreach(var row in ledger.Drain)Alert(w,new JObject { ["kind"]="gold-drain", ["nation"]=Id(w,row.Nation), ["lost"]=row.Amount });
        }
    }
}
