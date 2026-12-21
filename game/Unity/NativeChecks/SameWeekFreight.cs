using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

// dotnet run --project Unity/NativeChecks -c Release -- --spot CONTENT aurelith
internal static class SameWeekFreight
{
    static void Check(bool ok,string message)
    {
        if(!ok)throw new InvalidOperationException(message);
    }

    static void Equal(double actual,double expected,string label)
    {
        Check(NativeFreightAudit.Equal(actual,expected),$"{label}: {actual:R} expected {expected:R}");
    }

    static double[] Holdings(NativeWorld w)
    {
        var held=w.TradeValues(w.State["trade"]["held"]);
        return Enumerable.Range(0,held.Length).Select(i=>held[i]).ToArray();
    }

    static void Same(double[] a,double[] b,string label)
    {
        Check(a.Length==b.Length,label+" shape");
        for(int i=0;i<a.Length;i++)
            if(a[i]!=b[i])Equal(a[i],b[i],label+" "+i);
    }

    static JArray Lots(NativeWorld w) => (JArray)w.State["trade"]["lots"];
    static double[] Transit(NativeWorld w) => w.Column<double>(w.State["stocks"]["inTransit"]);
    static void UnchangedTransit(NativeWorld w,JArray before,double[] transit)
    {
        Check(JToken.DeepEquals(before,Lots(w)) && !(w.Dispatched?.Count>0),"Changed freight lots");
        Same(transit,Transit(w),"Spot cargo entered transit");
    }

    internal static void Run(string directory,CampaignSetup setup,JObject data)
    {
        using var stream=File.OpenRead(Path.Combine(directory,setup.Map+".opening.gz"));
        using var gzip=new GZipStream(stream,CompressionMode.Decompress);
        using var reader=new StreamReader(gzip);
        var root=GameTables.ReadJson(reader.ReadToEnd());
        var nations=NativeData.Tables(data)["nations"];
        root["nation"]=Enumerable.Range(0,nations.Count).Select(i=>nations[i])
            .First(n=>(bool?)n["playable"]!=false && (string)n["id"]!="unclaimed")["id"].DeepClone();
        var w=new NativeWorld(new SaveEnvelope(root),data);
        NativeWorld Reload(NativeWorld source) => NativeSaveReader.OpenWorld(
            new SaveEnvelope(source.Capture().Serialize()),directory,setup,data,new JArray());
        Console.WriteLine($"Opening legacy lots={Lots(w).Count}");
        int goods=(int)w.State["dims"]["nGoods"],area=goods*(int)w.State["dims"]["nStates"];
        var tables=NativeData.Tables(data);
        string Id(string table,int i)=>(string)tables[table][i]["id"];
        bool observed=false;
        bool duplicate=false;
        for(int week=0;week<3;week++)
        {
            var scratch=new JObject();
            var reasons=new JArray();
            double[] opening=null,after=null,transit=null;
            JArray remaining=null;
            var incoming=new double[area];
            var outgoing=new double[area];
            var sold=new double[goods];
            var left=new double[goods];
            var delivered=new double[goods];
            var prior=new double[goods];
            var stateNation=w.Column<int>(w.State["states"]["nation"]);
            var par=w.Column<double>(w.State["nations"]["par"]);
            var purchases=new double[par.Length];
            var freight=new double[par.Length];
            double Cost(int state,int payer,double charge)
            {
                int owner=stateNation[state];
                return payer==owner?charge:charge*par[owner]/par[payer]/(1-Tariffs.ExchangeFee);
            }
            w.FreightAudit=new NativeFreightAudit("same-week",Array.Empty<string>());
            void Boundary(string stage)
            {
                if(stage=="clearing")
                {
                    opening=Holdings(w);
                    transit=(double[])Transit(w).Clone();
                    remaining=(JArray)Lots(w).DeepClone();
                }
                if(stage!="households")return;
                UnchangedTransit(w,remaining,transit);
                Same(after,Holdings(w),"Dispatch credited stock twice");
                var inward=w.Column<double>(w.State["flows"]["shippedIn"]);
                Same(incoming,inward,"Inbound by destination and good");
                Same(outgoing,w.Column<double>(w.State["flows"]["shippedOut"]),"Outbound by source and good");
                var stages=w.FreightAudit.Result["stages"];
                double[] Values(string stage,string name) => stages.Single(x=>(string)x["stage"]==stage)[name].Values<double>().ToArray();
                var beforeDispatch=Values("services","qty");
                var atDispatch=Values("dispatch","qty");
                for(int i=0;i<area;i++) Equal(atDispatch[i],beforeDispatch[i]-outgoing[i],"Source withdrawal "+i);
                var before=Values("clearing","traderOut");
                var paidGoods=Values("goods","traderOut");
                var paidServices=Values("services","traderOut");
                for(int n=0;n<par.Length;n++)
                {
                    Equal(paidGoods[n]-before[n],purchases[n],"Goods charged once "+n);
                    Equal(paidServices[n]-paidGoods[n],freight[n],"Freight charged once "+n);
                }
                if(!duplicate && delivered.Any(q=>q>0))
                {
                    var charges=(double[])w.Column<double>(scratch["tradeSpent"]).Clone();
                    var money=(double[])w.Column<double>(w.State["nations"]["ownersCash"]).Clone();
                    try { NativeFreight.Dispatch(w,reasons,scratch); }
                    catch(InvalidOperationException e) when(e.Message=="Invalid freight settlement week")
                    { duplicate=true; }
                    Check(duplicate,"Repeated settlement accepted");
                    Same(charges,w.Column<double>(scratch["tradeSpent"]),"Duplicate charge");
                    Same(money,w.Column<double>(w.State["nations"]["ownersCash"]),"Duplicate debit");
                    Same(after,Holdings(w),"Duplicate dispatch mutated holdings");
                }
            }
            // Enumerate to completion so WeeklySchedule closes its real goods,
            // money and shipment ledger before the next reload.
            foreach(var phase in NativeWeek.Run(w,reasons,Boundary,scratch))
            {
                if(phase!="goods")continue;
                after=Holdings(w);
                var arrivals=new double[after.Length];
                var routes=TradeRows.Get(w);
                var single=new TradeRow[after.Length];
                var purchasePrice=w.Column<double>(w.State["markets"]["price"]);
                var services=w.Column<double>(w.State["services"]["price"]);
                int serviceCount=services.Length/(area/goods);
                var orders=scratch.Annotation<NativeTraders.FreightOrders>();
                var routeCost=new double[routes.Count];
                for(int j=0;j<orders.Cells.Length;j++)
                {
                    var list=orders.Cells[j];
                    if(list==null)continue;
                    int cell=j%orders.Width;
                    foreach(var o in list)
                    {
                        var r=routes[o.Route];
                        double cost=Cost(cell/serviceCount,r.Nation,(r.Confirmed??0)*o.Share*o.Units*services[cell]);
                        routeCost[o.Route]+=cost;
                        freight[r.Nation]+=cost;
                    }
                }
                foreach(var r in routes)
                {
                    double q=r.Confirmed??0;
                    if(r.Src>=0)
                    {
                        int origin=r.Src*goods+r.Good;
                        outgoing[origin]+=q;
                        purchases[r.Nation]+=Cost(r.Src,r.Nation,r.Bought*purchasePrice[origin]);
                    }
                    if(!(r.Dst>=0 && q>0))continue;
                    int d=r.Dst*goods+r.Good,i=r.Nation*area+d;
                    single[i]=arrivals[i]>0?null:r;
                    arrivals[i]+=q;
                    incoming[d]+=q;
                }
                var examples=new bool[goods];
                for(int i=0;i<after.Length;i++)
                {
                    double q=arrivals[i],available=opening[i]+q;
                    Check(after[i]>=0 && (after[i]<=available || NativeFreightAudit.Equal(after[i],available)),
                        "Unbacked trader holding "+i);
                    if(!(q>0))continue;
                    int g=i%goods;
                    delivered[g]+=q;
                    prior[g]+=opening[i];
                    // These lower bounds hold for any sale order when old
                    // and newly arrived stock have the same owner and good.
                    sold[g]+=Math.Max(0,q-after[i]);
                    left[g]+=Math.Max(0,after[i]-opening[i]);
                    var r=single[i];
                    if(r==null || r.Src<0 || examples[g] || opening[i]!=0 || q-after[i]<=1e-8 || after[i]<=1e-8)continue;
                    double bill=routeCost[routes.IndexOf(r)];
                    if(!(bill>0))continue;
                    examples[g]=observed=true;
                    Console.WriteLine($"example week={week} good={Id("goods",g)} trader={Id("nations",r.Nation)} src={Id("states",r.Src)} dst={Id("states",r.Dst)} prior=0 delivered={q:R} sold={q-after[i]:R} retained={after[i]:R} freight={bill:R}");
                }
                UnchangedTransit(w,remaining,transit);
            }
            for(int g=0;g<goods;g++)if(delivered[g]>0)
                Console.WriteLine($"week={week} good={Id("goods",g)} delivered={delivered[g]:R} prior={prior[g]:R} newSoldMin={sold[g]:R} newHeldMin={left[g]:R}");
            w.FreightAudit=null;
            var snapshot=Holdings(w);
            w=Reload(w);
            Same(snapshot,Holdings(w),"Reload holdings");
            UnchangedTransit(w,remaining,transit);
        }
        Check(observed && duplicate,"No positive spot sales or unsold stock");
        // Drain genuine outstanding opening lots on a separate copy without
        // production or spoilage to isolate the legacy landing rule.
        var legacy=Lots(w).Where(x=>(int)x["dst"]>=0).ToArray();
        Check(legacy.Length>0,"Missing opening legacy lots");
        var expected=Holdings(w);
        var qty=(double[])w.Column<double>(w.State["stocks"]["qty"]).Clone();
        int last=legacy.Max(x=>(int)x["arrive"]);
        for(int week=(int)w.State["week"];week<=last;week++)
        {
            w.State["week"]=week;
            foreach(var lot in legacy.Where(x=>(int)x["arrive"]==week))
            {
                int cell=(int)lot["dst"]*goods+(int)lot["good"];
                double q=(double)lot["qty"];
                expected[(int)lot["nation"]*area+cell]+=q;
                qty[cell]+=q;
            }
            NativeFreight.Land(w,new JArray(),new JObject());
            NativeFreight.Land(w,new JArray(),new JObject());
            Same(expected,Holdings(w),"Legacy holdings");
            Same(qty,w.Column<double>(w.State["stocks"]["qty"]),"Legacy stock");
            Check(Lots(w).Count(x=>(int)x["dst"]>=0)==legacy.Count(x=>(int)x["arrive"]>week),"Legacy schedule");
        }
        foreach(double q in Transit(w))Equal(q,0,"Final transit");
        Console.WriteLine($"PASS ledger, reload, closed receipt, zero new lots, legacy={legacy.Length} last={last}");
    }
}