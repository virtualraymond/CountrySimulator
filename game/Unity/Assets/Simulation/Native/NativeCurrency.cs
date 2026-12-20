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
            a.SetValue(Convert.ChangeType(x,a.GetType().GetElementType()),i);
        }
        static void Emit(NativeWorld w,JArray log,JObject item)
        {
            var record = new JObject {["week"]=w.State["week"]};
            foreach(var p in item.Properties()) record[p.Name]=p.Value;
            log.Add(record);
        }
        static void Alert(NativeWorld w,object alert) => Emit(w,(JArray)w.State["alerts"],JObject.FromObject(alert));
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

        public static double ShipMetal(NativeWorld w,JArray reasons,JObject scratch,int from,int to,double gold,int region=-1)
        {
            if (!(gold>0) || from==to) return 0;
            var b=w.State["banks"]; var nat=w.State["nations"]; var bu=w.State["continent"]["bullion"];
            var vault=w.Column<double>(b["gold"]);
            if (from==-1) { vault[to]+=gold; return gold; }
            double need=gold, price=Scalar.Real(bu["silverPrice"]), standard=Get(w,nat["standard"],from);
            bool silverFirst=to!=-1 && (standard==0 || standard==1 && price>1/15.5);
            for (int k=0;k<(to==-1?1:2) && need>1e-12;k++)
            {
                bool silver=(k==0)==silverFirst;
                var stock=silver?w.Column<double>(b["silver"]):vault;
                double unit=silver?price:1, take=Math.Min(need,Math.Max(0,stock[from])*unit);
                if (!(take>0)) continue;
                stock[from]-=take/unit;
                if(to!=-1) stock[to]+=take/unit;
                need-=take;
            }
            if (need<=1e-12) return gold;
            var par=w.Column<double>(nat["par"]);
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
                NativeFinance.NewLoan(w,reasons,scratch,JObject.FromObject(new {
                    bank=to,kind="interbank",bType=8,bId=from,principal=need/par[to],rate
                }));
            }
            return gold-need;
        }

        static void Mine(NativeWorld w,JArray reasons,JObject scratch)
        {
            var s=w.State; var b=s["banks"]; var bu=s["continent"]["bullion"]; var o=s["continent"]["overseas"] as JObject;
            var miners=w.Column(s["nations"]["goldMiner"]); var lots=new JArray(); var cells=new JArray();
            var p=new JObject {
                ["year"]=Date(w).Year,["rushStart"]=bu["plan"]["rushStart"],["newFields"]=bu["plan"]["newFields"],
                ["miners"]=JArray.FromObject(miners),["par"]=JArray.FromObject(w.Column(s["nations"]["par"])),
                ["gold"]=JArray.FromObject(w.Column(b["gold"])),["silver"]=JArray.FromObject(w.Column(b["silver"])),
                ["made"]=JArray.FromObject(w.Column(s["flows"]["metalMade"])),["lots"]=lots,["cells"]=cells
            };
            foreach(var key in new[]{"era","rate","goldStock","goldStock0","silverStock","silverPrice"}) p[key]=bu[key];
            if(o!=null && w.Column(o["purse"]).Length>0)
            {
                p["purse"]=JArray.FromObject(w.Column(o["purse"]));
                if(o["normalPurse"] is JObject) p["normal"]=JArray.FromObject(w.Column(o["normalPurse"]));
            }
            var metals=new[]{"gold","silver"};
            if(!NativeWorld.AnyPositive(miners))
            {
                var seen=new HashSet<int>();
                for(int m=0;m<2;m++)
                {
                    int? good=Scalar.OptionalInteger(w.Data["goods"]?["index"]?[metals[m]]);
                    if(!good.HasValue) continue;
                    var buildings=(JArray)s["buildings"];
                    for(int i=0;i<buildings.Count;i++)
                    {
                        var bd=buildings[i];
                        double qty=NativeWorld.Shelf.Read(bd["held"] as JObject,metals[m])??0;
                        if(qty<=0) continue;
                        int state=Scalar.Integer(bd["state"]),cell=state*Scalar.Integer(s["dims"]["nGoods"])+good.Value;
                        if(seen.Add(cell)) cells.Add(new JArray(cell,Get(w,s["stocks"]["qty"],cell),Get(w,s["flows"]["used"],cell)));
                        lots.Add(new JArray(i,Get(w,s["states"]["nation"],state),cell,m,qty));
                    }
                }
            }
            var result=Bullion.Run(p,Tables(w));
            if(result["reason"] is JObject reason) Emit(w,reasons,reason);
            bu["era"]=result["era"]; foreach(var key in new[]{"timelineWeek","minedWeek","outputWeek","goldStock","silverStock"}) NativeWorld.Put(bu,key,Scalar.Real(result[key]));
            void Copy(string key,JToken field) => result[key].ToObject<double[]>().CopyTo(w.Column(field),0);
            Copy("gold",b["gold"]); Copy("silver",b["silver"]); Copy("made",s["flows"]["metalMade"]);
            foreach(var row in result["cells"])
            {
                Set(w,s["stocks"]["qty"],Scalar.Integer(row[0]),Scalar.Real(row[1]));
                Set(w,s["flows"]["used"],Scalar.Integer(row[0]),Scalar.Real(row[2]));
            }
            foreach(var row in result["consumed"]) NativeWorld.Shelf.Write(s["buildings"][Scalar.Integer(row[0])]["held"],metals[Scalar.Integer(row[1])],0);
            foreach(var row in result["payments"])
            {
                int n=Scalar.Integer(row[0]), building=Scalar.Integer(row[1]);
                NativeFinance.BankOp(w,reasons,scratch,n,8,building<0?3:1,building<0?n:building,Scalar.Real(row[2]));
            }
            if(result["purse"]!=null) Copy("purse",o["purse"]);
        }

        public static void WeeklyCurrency(NativeWorld w,JArray reasons,JObject scratch)
        {
            Mine(w,reasons,scratch);
            var s=w.State; var b=s["banks"]; var nat=s["nations"]; var bu=s["continent"]["bullion"];
            var o=s["continent"]["overseas"] as JObject;
            int count=Count(w),slot=Date(w).Week%13;
            var ledger=new Currency.Entries();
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
            foreach(var loan in (s["credit"]?["loans"] as JArray)??new JArray())
            {
                int cur=Scalar.Integer(loan["cur"]),bank=Scalar.Integer(loan["bank"]),borrower=Scalar.Integer(loan["bId"]);
                bool foreign=bank>=0 && cur!=bank, inter=Scalar.Text(loan["kind"])=="interbank" && borrower>=0 && cur!=borrower;
                if(!foreign && !inter) continue;
                ledger.Loans.Add((cur,foreign?bank:-1,inter?borrower:-1,
                    Scalar.Real(loan["principal"])+(Scalar.OptionalReal(loan["arrears"])??0)));
            }
            foreach(var bond in (s["credit"]?["bonds"] as JArray)??new JArray())
            {
                if(Scalar.Text(bond["holderType"])!="foreign" || Scalar.Integer(bond["issuer"])==Scalar.Integer(bond["holder"]) || Scalar.Real(bond["face"])<=0) continue;
                ledger.Bonds.Add((Scalar.Integer(bond["issuer"]),Scalar.Integer(bond["holder"]),Scalar.Real(bond["face"])));
            }
            var purse=o==null?Array.Empty<double>():Balance(o["purse"]);
            var draining=Balance(bu["drainOn"]);
            double price=Currency.Close(count,o==null?-1:purse.Length,Date(w).Year,Scalar.Real(bu["plan"]["oldRealmsGold"]),
                Scalar.Real(bu["silverPrice"]),Balance(b["gold"]),Balance(b["silver"]),Balance(b["hoardGold"]),Balance(b["hoardSilver"]),
                Balance(b["foreign"]),Balance(b["foreignBonds"]),Balance(bu["owed"]),Balance(bu["parNoted"]),draining,Balance(nat["par"]),
                history,purse,o==null?Array.Empty<double>():Read(o["normalPurse"]),Read(b["hoard"]),Read(nat["standard"]),
                Read(nat["metalPar"]),Read(bu["coinW"]),Read(bu["coinStart"]),ledger);
            if(converted!=null)foreach(var pair in converted)
                for(int i=0;i<pair.Values.Length;i++)Set(w,pair.Field,i,pair.Values[i]);
            NativeWorld.Put(bu,"silverPrice",price);
            for(int i=0;i<count;i++)
            {
                Set(w,bu["drainRing"],i*13+slot,history[i]);
            }
            foreach(var row in ledger.Floats)
            {
                int n=row.Nation;double amount=Get(w,nat["par"],n);
                Emit(w,reasons,JObject.FromObject(new {kind="fx",actor=new {type="nation",id=Id(w,n)},act="float",amount,
                    because=new[]{new {factor="par_change",value=row.Amount},new {factor="target",value=amount}}}));
            }
            foreach(var row in ledger.Revalue)NativeFinance.BankOp(w,reasons,scratch,row.Nation,13,0,row.Nation,row.Amount);
            foreach(var row in ledger.Drain)Alert(w,new {kind="gold-drain",nation=Id(w,row.Nation),lost=row.Amount});
        }
    }
}
