using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeTrade
    {
        static string Id(NativeWorld w,string table,int i) => Scalar.Text(w.Data[table]["rows"][i]["id"]);
        static double Growth(NativeWorld w)
        {
            var bu=w.State["continent"]["bullion"];
            double now=Scalar.OptionalReal(bu?["goldStock"])??0,start=Scalar.OptionalReal(bu?["goldStock0"])??0;
            return now>0 && start>0?now/start:1;
        }

        static double Volume(double[] ring,int i)
        {
            double sum=0;
            for(int k=0;k<52;k++) sum+=ring[i*52+k];
            return sum;
        }

        static double Purse(NativeWorld w,JToken o,int r) =>
            Simulation.Overseas.PurseFactor(D(w,o,"purse")[r],D(w,o,"normalPurse")[r]*Growth(w));

        public static double AskPrice(NativeWorld w,int r,int g)
        {
            int i=r*Goods(w)+g;
            return w.State["continent"]?["overseas"] is JObject o && At(w,o["side"],i)==-1
                ?D(w,o,"price")[i]:double.PositiveInfinity;
        }

        public static double BidPrice(NativeWorld w,int r,int g)
        {
            int i=r*Goods(w)+g;
            return w.State["continent"]?["overseas"] is JObject o && At(w,o["side"],i)==1 && Purse(w,o,r)!=0
                ?D(w,o,"price")[i]:0;
        }

        public static double PlanBid(NativeWorld w,int r,int g,double pending=0)
        {
            int i=r*Goods(w)+g;
            if(!(w.State["continent"]?["overseas"] is JObject o) || At(w,o["side"],i)!=1) return 0;
            double pf=Purse(w,o,r);
            if(pf==0) return 0;
            double volume=Volume(D(w,o,"shipped"),i)+Math.Max(0,D(w,o,"inbound")[i])+pending;
            return D(w,o,"ref")[i]*D(w,o,"cycle")[i]*Simulation.Overseas.DepthFactor(volume,D(w,o,"normal")[i])*pf;
        }

        static void Record(NativeWorld w,JArray reasons,int r,int g,double amount,int n,bool sale)
        {
            var o=w.State["continent"]["overseas"];
            int week=Scalar.Integer(w.State["week"]),head=week%52,start=(r*Goods(w)+g)*52;
            var ring=D(w,o,sale?"shipped":"bought");
            if(ring[start+head]==0 && ring[start+(head+51)%52]==0)
                reasons.Add(new JObject { ["week"]=week, ["kind"]="trade", ["actor"]=new JObject { ["type"]="trader",
                    ["id"]=Id(w,"nations",n) }, ["act"]=sale?"sell_overseas":"buy_overseas",
                    ["target"]=new JObject { ["type"]="good", ["id"]=Id(w,"goods",g) },
                    ["where"]=new JObject{[sale?"to":"from"]=Id(w,"overseas_regions",r)}, ["amount"]=amount });
            ring[start+head]+=amount;
        }

        public static double SellTo(NativeWorld w,JArray reasons,JObject scratch,int r,int g,double qty,int nation)
        {
            if(!(qty>0) || !(w.State["continent"]?["overseas"] is JObject o)) return 0;
            int i=r*Goods(w)+g;
            Record(w,reasons,r,g,qty,nation,true);
            D(w,o,"inbound")[i]-=qty;
            D(w,o,"wkSold")[i]+=qty;
            double paid=Math.Min(qty*BidPrice(w,r,g),Math.Max(0,D(w,o,"purse")[r]));
            if(paid>0) PayAcross(w,reasons,scratch,7,r,5,nation,paid);
            if(o["soldCum"] is JObject) { D(w,o,"soldCum")[i]+=qty; D(w,o,"paidCum")[i]+=paid; }
            return paid;
        }

        // Legacy SellTo alone consumes in-flight volume. New exports settle against
        // the common purse and binding bid reserved before any spot sale.
        internal static void SellSpot(NativeWorld w,JArray reasons,JObject scratch,int r,int g,double qty,int nation,double bid)
        {
            var o=w.State["continent"]["overseas"];
            double due=qty*bid,available=D(w,o,"purse")[r];
            if(!(bid>0 && due>0 && due<=double.MaxValue && (due<=available || NativeFreightAudit.Equal(due,available))))
                throw new InvalidOperationException("Unfunded regional export");
            int i=r*Goods(w)+g;
            Record(w,reasons,r,g,qty,nation,true);
            D(w,o,"wkSold")[i]+=qty;
            PayAcross(w,reasons,scratch,7,r,5,nation,due);
            if(o["soldCum"] is JObject) { D(w,o,"soldCum")[i]+=qty; D(w,o,"paidCum")[i]+=due; }
        }

        public static double BuyFrom(NativeWorld w,JArray reasons,JObject scratch,int r,int g,double qty,int nation)
        {
            if(!(qty>0) || !(w.State["continent"]?["overseas"] is JObject o)) return 0;
            int i=r*Goods(w)+g;
            double ask=AskPrice(w,r,g);
            if(double.IsInfinity(ask) || double.IsNaN(ask)) return 0;
            var pool=D(w,o,"pool");
            if(D(w,o,"normal")[i]>0 && qty>pool[i])
            {
                double add=qty-Math.Max(0,pool[i]);
                pool[i]+=add;
                D(w,o,"wkRefill")[i]+=add;
            }
            double got=Math.Min(qty,Math.Max(0,pool[i]));
            if(!(got>0)) return 0;
            Record(w,reasons,r,g,got,nation,false);
            pool[i]-=got;
            D(w,o,"wkBought")[i]+=got;
            double cost=Convert(w,got*ask,-1,nation);
            if(cost>0) PayAcross(w,reasons,scratch,5,nation,7,r,cost);
            return got;
        }

        public static void Overseas(NativeWorld w,JArray reasons,JObject scratch)
        {
            if(!(w.State["continent"]?["overseas"] is JObject o)) return;
            int week=Scalar.Integer(w.State["week"]),goods=Goods(w);
            var side=w.Column<sbyte>(o["side"]);
            var status=w.Column<sbyte>(o["status"]);
            var bought=D(w,o,"bought");
            var shipped=D(w,o,"shipped");
            var normal=D(w,o,"normal");
            var pool=D(w,o,"pool");
            var cycle=D(w,o,"cycle");
            var price=D(w,o,"price");
            var reference=D(w,o,"ref");
            var purse=D(w,o,"purse");
            foreach(string key in new[]{"wkRefill","wkBought","wkSent","wkSold","wkSpoil"})
                Array.Clear(D(w,o,key),0,side.Length);
            if(!(o["normal0"] is JObject) || D(w,o,"normal0").Length!=side.Length)
                o["normal0"]=w.AddColumn((double[])normal.Clone());
            var initial=D(w,o,"normal0");
            var totals=w.RouteBuffers?.BoughtVolume;
            if(totals==null || totals.Length<side.Length)
            {
                totals=new double[side.Length];
                if(w.RouteBuffers!=null)w.RouteBuffers.BoughtVolume=totals;
            }
            double phi=DMath.Pow(2,-1.0/156),sd=.15*Math.Sqrt(1-phi*phi);
            var stream=Scalar.Flag(o["cycleOn"])?w.Random["overseas"]:null;
            for(int i=0;i<side.Length;i++)
            {
                shipped[i*52+week%52]=bought[i*52+week%52]=0;
                if(side[i]<0)
                {
                    totals[i]=Volume(bought,i);
                    if(initial[i]>0) normal[i]=Math.Max(initial[i],normal[i]+(totals[i]-normal[i])/52);
                    double add=Math.Min(normal[i]/52,normal[i]/2-pool[i]);
                    if(add>0) { pool[i]+=add;D(w,o,"wkRefill")[i]=add; }
                }
                if(stream!=null) cycle[i]=1+(cycle[i]-1)*phi+sd*stream.Normal();
            }
            double growth=Growth(w);
            var yard=D(w,o,"normalPurse").Select(x=>x*growth).ToArray();
            double yards=0;
            foreach(double y in yard) yards+=Math.Max(0,y);
            if(yards>0) for(int r=0;r<purse.Length;r++)
            {
                if(yard[r]>0) continue;
                double sales=0;
                for(int i=r*goods;i<(r+1)*goods;i++) if(side[i]<0) sales+=totals[i]*reference[i];
                double target=2*sales*growth,excess=purse[r]-target/.5;
                if(!(target>0 && excess>0)) continue;
                purse[r]-=excess;
                for(int q=0;q<yard.Length;q++) if(yard[q]>0) purse[q]+=excess*yard[q]/yards;
            }
            string[] acts={"normal","glut","thin_purse","barter"};
            for(int i=0;i<side.Length;i++)
            {
                if(side[i]==0) continue;
                int r=i/goods;
                double target,volume=0;
                sbyte next=0;
                if(side[i]>0)
                {
                    volume=Volume(shipped,i);
                    double depth=Simulation.Overseas.DepthFactor(volume,normal[i]),pf=Purse(w,o,r);
                    target=reference[i]*cycle[i]*depth*pf;
                    next=(sbyte)(pf==0?3:pf<1?2:depth<.9?1:0);
                }
                else target=reference[i]*cycle[i]*Simulation.Overseas.AskFactor(totals[i],normal[i]);
                price[i]+=(1.0/13)*(target-price[i]);
                if(status[i]==next) continue;
                status[i]=next;
                reasons.Add(new JObject { ["week"]=week, ["kind"]="overseas", ["actor"]=new JObject { ["type"]="region",
                    ["id"]=Id(w,"overseas_regions",r) }, ["act"]=acts[next], ["target"]=new JObject { ["type"]="good",
                    ["id"]=Id(w,"goods",i%goods) }, ["amount"]=price[i],
                    ["because"]=new JArray { new JObject { ["factor"]="shipped_share", ["value"]=normal[i]>0?volume/normal[i]:0 },
                    new JObject { ["factor"]="purse_share", ["value"]=yard[r]>0?purse[r]/yard[r]:1 } } });
            }
        }
    }
}
