using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        static bool Yes(JToken value) => value is JContainer || Scalar.OptionalFlag(value) == true;
        static bool Live(JToken site) => !Yes(site["done"]) && !Yes(site["abandoned"]);
        static double Open(JToken b) => Yes(b["mothballed"]) ? 0 :
            Math.Max(0, (Scalar.OptionalReal(b["capacity"]) ?? 0) - Math.Max(0,Scalar.OptionalReal(b["moth"]) ?? 0));
        static double[] Col(NativeWorld w, JToken token) => token is JObject ? w.Column<double>(token) : null;

        // A sample owns no references to the current world. Read each
        // account independently before reducing in original building order.
        internal struct ProfitSample
        {
            internal int State,Type;
            internal bool Closed,Plot;
            internal double Profit,Capacity,Revenue,Made,Eaten;
        }

        static ProfitSample ReadProfit(JToken b,GameTables.Table types,bool closing,bool staple)
        {
            ProfitSample row=default;
            if(staple && Yes(b["plot"]))
                row.Eaten=WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.Eaten);
            row.Closed=Yes(b["closed"]);
            if(!row.Closed || row.Eaten>0)row.State=BuildingMetrics.StateOf(b);
            if(row.Closed)return row;
            row.Type=types.IndexOf(BuildingMetrics.KindOf(b));
            var account=b["acct"] as JObject;
            row.Profit=WeeklyAccount.Read(account,WeeklyAccount.Field.Profit);
            if(closing && row.Type>=0)row.Capacity=Open(b);
            row.Plot=BuildingMetrics.Plot(b);
            if(row.Plot || row.Type<0)return row;
            row.Revenue=WeeklyAccount.Read(account,WeeklyAccount.Field.Revenue);
            row.Made=WeeklyAccount.Read(account,WeeklyAccount.Field.MadeVal);
            return row;
        }

        // Cell, nation and sell-through histories have different treatment of subsistence plots.
        public static void RecordProfits(NativeWorld w, JObject scratch)
        {
            var x = w.State;
            var inv = x["invest"];
            var tables = NativeData.Tables(w.Data);
            var recipes = Recipes.Shared(tables);
            int S = Scalar.Integer(x["dims"]["nStates"]), N = Scalar.Integer(x["dims"]["nNations"]), G = Scalar.Integer(x["dims"]["nGoods"]);
            int T = tables["buildings"].Count, K = recipes.ServiceCount, I = G+K;
            int cp = recipes.ServiceIndex("construction"), grain = Scalar.OptionalInteger(x["households"]?["staple"]) ?? tables["goods"].IndexOf("grain");
            var nation = w.Column<int>(x["states"]["nation"]);
            double[] Field(string key) => w.Column<double>(inv[key]);
            bool Missing(string key,int length) => !(inv[key] is JObject) || w.Column(inv[key]).Length != length;
            void Add(string key,int length) => inv[key]=w.AddColumn(new double[length]);
            if (Missing("stRev",N*T))
            {
                Add("stRev",N*T); Add("stMade",N*T); inv["stSeen"]=w.AddColumn(new byte[N*T]);
            }
            if (Missing("buyAcc",S*I)) foreach(string key in new[]{"buyAcc","makeAcc","buyLast","makeLast"}) Add(key,S*I);
            var profit=Field("profitCell"); var natProfit=Field("natProfit");
            var revenue=Field("stRev"); var made=Field("stMade"); var seen=w.Column<byte>(inv["stSeen"]);
            bool closing=new GameDate(Scalar.Integer(x["week"])).MonthEnd;
            var pool=w.InvestmentBuffers;
            var wr=pool==null?new double[N*T]:DemandBuffers.Rent(ref pool.Revenue,N*T);
            var wm=pool==null?new double[N*T]:DemandBuffers.Rent(ref pool.Production,N*T);
            bool history=closing && !Missing("capLast",S*T);
            // A new capLast column escapes into the save. Only rent a grid
            // when an existing column will receive a copy.
            double[] cap=null;
            int[] first=null;
            if(closing)
            {
                if(pool==null || !history)cap=new double[S*T];
                else if(pool.MonthCapacity?.Length!=S*T)cap=pool.MonthCapacity=new double[S*T];
                else cap=DemandBuffers.Rent(ref pool.MonthCapacity,S*T);
                if(history)first=pool==null ? new int[S*T] : DemandBuffers.Rent(ref pool.FirstProducer,S*T);
            }
            var deductions=pool?.Deductions;
            deductions?.Clear();
            var buildings=(JArray)x["buildings"];
            var types=tables["buildings"];
            ProfitSample[] samples=null;
            if(pool!=null && w.LiveAccounts && buildings.Count>=2048 && Environment.ProcessorCount>=4)
            {
                samples=DemandBuffers.Rent(ref pool.ProfitSamples,buildings.Count,false);
                int blocks=Math.Min(16,Math.Min(Environment.ProcessorCount/2,buildings.Count/512));
                System.Threading.Tasks.Parallel.For(0,blocks,block=>
                {
                    int end=buildings.Count*(block+1)/blocks;
                    for(int i=buildings.Count*block/blocks;i<end;i++)
                        samples[i]=ReadProfit(buildings[i],types,closing,grain>=0);
                });
            }
            for(int i=0;i<buildings.Count;i++)
            {
                var row=samples==null ? ReadProfit(buildings[i],types,closing,grain>=0) : samples[i];
                // Closed plots were included by the independent deductions pass.
                if(row.Eaten>0)(deductions??=new List<(int State,double Eaten)>()).Add((row.State,row.Eaten));
                if(row.Closed)continue;
                int s=row.State,t=row.Type;
                if(t>=0){profit[s*T+t]+=row.Profit;if(closing)cap[s*T+t]+=row.Capacity;}
                if(row.Plot)continue;
                if(first!=null && t>=0 && first[s*T+t]==0 && Scalar.OptionalInteger(buildings[i]["into"])==null)
                    first[s*T+t]=i+1;
                natProfit[nation[s]]+=row.Profit;
                if(t<0)continue;
                int j=nation[s]*T+t;
                wr[j]+=row.Revenue;
                wm[j]+=row.Made;
            }
            for (int j=0;j<N*T;j++) if (wm[j]>0)
            {
                revenue[j]=seen[j]==0 ? wr[j] : revenue[j]+.5*(wr[j]-revenue[j]);
                made[j]=seen[j]==0 ? wm[j] : made[j]+.5*(wm[j]-made[j]);
                seen[j]=1;
            }
            var m=x["markets"]; var f=x["flows"]; var sv=x["services"] as JObject;
            var avg=Field("avgPrice"); var fill=Field("fillAcc"); var supply=Field("supplyAcc");
            var buy=Field("buyAcc"); var make=Field("makeAcc");
            var wanted=Col(w,m["localWanted"]); var price=Col(w,m["price"]);
            var waits=Col(w,wanted==null ? m["fill"] : m["localWait"]);
            var orders=wanted ?? Col(w,m["buyLocal"] ?? m["demand"]);
            var output=Col(w,f["made"]); var incoming=Col(w,f["shippedIn"]); var outgoing=Col(w,f["shippedOut"]);
            var demand=Col(w,sv?["demand"]); var services=Col(w,sv?["supply"]); var prices=Col(w,sv?["price"]);
            var unmet=Col(w,scratch["unmetStaple"]);
            bool init=cp>=0 && Missing("avgCon",S);
            if (init) Add("avgCon",S);
            var construction=cp<0 ? null : Field("avgCon");
            for(int s=0;s<S;s++)
            {
                for(int g=0;g<G;g++)
                {
                    int i=s*G+g,j=s*I+g;
                    avg[i]+=(price[i]-avg[i])*(1.0/52);
                    fill[i]+=wanted==null ? waits[i] : wanted[i]>0 ? Math.Max(0,1-waits[i]/wanted[i]) : 1;
                    supply[nation[s]*G+g]+=output[i]+(incoming==null ? 0 : incoming[i]-outgoing[i]);
                    buy[j]+=orders[i]; make[j]+=output[i];
                    if(unmet!=null) buy[j]+=unmet[i];
                }
                for(int k=0;k<K;k++)
                {
                    buy[s*I+G+k]+=demand?[s*K+k] ?? 0;
                    make[s*I+G+k]+=services?[s*K+k] ?? 0;
                }
                if(cp>=0)
                {
                    double p=prices?[s*K+cp] ?? 0;
                    construction[s]=init ? p : construction[s]+(p-construction[s])*(1.0/52);
                }
            }
            if(deductions!=null)foreach(var deduction in deductions)
            {
                int j=deduction.State*I+grain;
                make[j]=Math.Max(0,make[j]-deduction.Eaten);
            }
            if(pool!=null)pool.Deductions=deductions;
            int weeks=Scalar.Integer(inv["weeks"])+1;
            inv["weeks"]=weeks;
            if(!closing)return;
            void Clear(double[] a) => Array.Clear(a,0,a.Length);
            buy.CopyTo(Field("buyLast"),0); make.CopyTo(Field("makeLast"),0);
            Clear(buy); Clear(make);
            var ring=Field("profitRing");
            // Save the new final entries before one overlapping shift. An
            // idle cell repeats its previous final observation.
            for(int c=0;c<cap.Length;c++)
                profit[c]=cap[c]>0 ? profit[c]/cap[c] : ring[c*36+35];
            if(cap.Length>0)Array.Copy(ring,1,ring,0,cap.Length*36-1);
            for(int c=0;c<cap.Length;c++)ring[c*36+35]=profit[c];
            Clear(profit);
            if(Missing("capLast",cap.Length)) inv["capLast"]=w.AddColumn(cap);
            else
            {
                var last=Field("capLast");
                ILookup<int,int> peers=null;
                for(int c=0;c<cap.Length;c++) if(cap[c]>0 && last[c]<=0)
                {
                    int s=c/T,t=c%T;
                    double weight=0;
                    Array.Clear(ring,c*36,35);
                    peers??=Enumerable.Range(0,S).ToLookup(h=>nation[h]);
                    foreach(int h in peers[nation[s]])
                    {
                        int p=h*T+t;
                        if(cap[p]<=0 || last[p]<=0) continue;
                        weight+=cap[p];
                        for(int i=0;i<35;i++) ring[c*36+i]+=cap[p]*ring[p*36+i];
                    }
                    if(weight>0) for(int i=0;i<35;i++) ring[c*36+i]/=weight;
                    else
                    {
                        var recipe=RecipeForLevel(w,recipes,s,Scalar.Text(tables["buildings"][t]["id"]),
                            first[c]==0 ? null : (JObject)buildings[first[c]-1]);
                        double margin=Margin(w,recipes,s,recipe,1)*52/12;
                        for(int i=0;i<35;i++) ring[c*36+i]=margin;
                    }
                }
                cap.CopyTo(last,0);
            }
            var bank=Col(w,x["banks"]?["profitRing"]);
            if(bank!=null) for(int n=0,R=bank.Length/N;n<N;n++)
            {
                Array.Copy(bank,n*R+1,bank,n*R,R-1); bank[n*R+R-1]=natProfit[n];
            }
            Clear(natProfit);
            var fills=Field("fillLast"); var monthly=Field("supplyMonth");
            for(int i=0;i<fill.Length;i++) fills[i]=fill[i]/Math.Max(1,weeks);
            price.CopyTo(Field("priceLast"),0); Clear(fill);
            for(int i=0;i<supply.Length;i++) monthly[i]+=(Math.Max(0,supply[i])-monthly[i])*(1.0/6);
            Clear(supply); inv["weeks"]=0;
        }

        public static void NotePoolIn(NativeWorld w)
        {
            var x=w.State; var inv=x["invest"]; var f=x["flows"];
            var payout=Col(w,f?["payoutBase"]); var owners=Col(w,x["nations"]?["ownersCash"]);
            if(inv==null || payout==null || owners==null || owners.Length==0) return;
            var pool=Col(w,inv["poolIn"]); bool fresh=pool?.Length!=owners.Length;
            if(fresh) inv["poolIn"]=w.AddColumn(pool=new double[owners.Length]);
            var div=Col(w,f["divHH"]); var tax=Col(w,x["households"]?["ownTax"]);
            for(int n=0;n<owners.Length;n++)
            {
                double income=payout[n]-(div?[n]??0)-(tax?[n]??0);
                pool[n]=fresh ? income : pool[n]+(income-pool[n])*(1.0/13);
            }
        }

        public static void CompactSites(NativeWorld w,JObject scratch)
        {
            var sites=(JArray)w.State["sites"];
            var loans=w.State["credit"]?["loans"] as JArray ?? new JArray();
            var hasLoan=new bool[sites.Count]; var map=new int[sites.Count];
            foreach(var loan in loans) if(Scalar.Integer(loan["bType"])==6 && (uint)Scalar.Integer(loan["bId"])<(uint)sites.Count)
                hasLoan[Scalar.Integer(loan["bId"])]=true;
            int count=0;
            for(int i=0;i<sites.Count;i++)
            {
                var site=sites[i];
                if(!Live(site) && !hasLoan[i] && Math.Abs(Scalar.Real(site["cash"]))<=1e-9) { map[i]=-1; continue; }
                site["id"]=map[i]=count++;
            }
            if(count==sites.Count) return;
            // Detach before adding back: JArray clones already parented tokens.
            var retained=new JToken[count];
            for(int i=0;i<map.Length;i++)if(map[i]>=0)retained[map[i]]=sites[i];
            sites.Clear();
            foreach(var site in retained)sites.Add(site);
            foreach(var loan in loans) if(Scalar.Integer(loan["bType"])==6) loan["bId"]=map[Scalar.Integer(loan["bId"])];
            scratch.Remove("invLoans");
        }
    }
}
