using System;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Room for cargo on every leg. The best cargo books first and takes room
    // on all its legs together, so bookings never exceed what freight can
    // carry. One pass a week, nothing is cleared twice.
    internal sealed class FreightBookings
    {
        struct Step { internal int Cell; internal double Amount; }
        Step[][] steps=Array.Empty<Step[]>();
        int[] counts=Array.Empty<int>();
        int[] first=Array.Empty<int>(),end=Array.Empty<int>(),owner=Array.Empty<int>(),rows=Array.Empty<int>();
        double[] key=Array.Empty<double>(),left=Array.Empty<double>(),unserved=Array.Empty<double>();
        double[][] parts,missed;
        bool[] open=Array.Empty<bool>(),broke=Array.Empty<bool>();
        int count;
        // New purchases, and goods bought before that now have transport.
        internal double[] Bought=Array.Empty<double>(),Moved=Array.Empty<double>();
        // Goods that found no carrier, by route. Reports read it, no rule does.
        internal double[] Turned=Array.Empty<double>();

        internal void Begin(int routes,int blocks)
        {
            count=routes;
            if(first.Length<routes)
            {
                int n=Math.Max(routes,first.Length*2);
                first=new int[n]; end=new int[n]; owner=new int[n]; rows=new int[n]; key=new double[n];
                open=new bool[n]; broke=new bool[n]; Bought=new double[n]; Moved=new double[n]; Turned=new double[n];
            }
            if(steps.Length<blocks){Array.Resize(ref steps,blocks);Array.Resize(ref counts,blocks);}
            for(int b=0;b<blocks;b++){steps[b]??=new Step[1024];counts[b]=0;}
        }

        internal void Open(int block,int k){first[k]=counts[block];owner[k]=block;Bought[k]=Moved[k]=0;}

        internal void Add(int block,int cell,double amount)
        {
            ref var list=ref steps[block];
            int n=counts[block];
            // Several legs may start in one state. They share its room.
            if(n==list.Length)Array.Resize(ref list,n*2);
            list[n]=new Step { Cell=cell,Amount=amount };
            counts[block]=n+1;
        }

        // Most routes meet a leg with no room at all and need no ranking.
        internal void Close(int block,int k,double want,double[] room,bool funded)
        {
            var list=steps[block];
            int from=first[k],n=counts[block];
            for(int i=from;i<n;i++)
                for(int j=n-1;j>i;j--)
                    if(list[j].Cell==list[i].Cell)
                    {
                        list[i].Amount+=list[j].Amount;
                        list[j]=list[--n];
                    }
            counts[block]=end[k]=n;
            double most=want;
            for(int i=from;i<n;i++)most=Math.Min(most,room[list[i].Cell]/list[i].Amount);
            // A merchant without cash takes no room from the others.
            open[k]=funded && most>1e-9;
            broke[k]=!funded;
        }

        internal void Book(double[] rank,double[] order,double[] waiting,double[] room,int routes,int blocks)
        {
            if(left.Length!=room.Length)left=new double[room.Length];
            Array.Copy(room,left,room.Length);
            int n=0;
            for(int k=0;k<routes;k++)if(open[k]){rows[n]=k;key[n++]=-rank[k];}
            TradeModel.Sort(key,rows,0,n-1);
            for(int i=0;i<n;i++)
            {
                int k=rows[i];
                var list=steps[owner[k]];
                double q=Math.Max(0,waiting[k])+Math.Max(0,order[k]);
                for(int j=first[k];j<end[k];j++)q=Math.Min(q,left[list[j].Cell]/list[j].Amount);
                double moved=Math.Min(q,Math.Max(0,waiting[k])),bought=q-moved;
                if(bought<FlowPlanning.Minimum)bought=0;
                q=moved+bought;
                if(!(q>0))continue;
                Moved[k]=moved; Bought[k]=bought;
                for(int j=first[k];j<end[k];j++)
                {
                    ref double room1=ref left[list[j].Cell];
                    room1=Math.Max(0,room1-q*list[j].Amount);
                }
            }
        }

        // Cargo that wanted transport and got none still shows in the freight
        // market's demand and price. A fixed number of parts keeps the sums
        // the same on every machine. The same pass notes goods turned away, in
        // slots of state times road, rail and ship. Slots maps each service.
        internal double[] Leftover(double[] order,double[] wish,double[] waiting,double[] paid,int width,int[] slots,double[] held)
        {
            const int split=16;
            int spans=width/Math.Max(1,slots.Length)*3;
            parts??=new double[split][]; missed??=new double[split][];
            void Run(int p)
            {
                var sum=parts[p];
                if(sum==null || sum.Length!=width)sum=parts[p]=new double[width]; else Array.Clear(sum,0,width);
                var lost=missed[p];
                if(lost==null || lost.Length!=spans)lost=missed[p]=new double[spans]; else Array.Clear(lost,0,spans);
                int stop=(int)((long)count*(p+1)/split);
                for(int k=(int)((long)count*p/split);k<stop;k++)
                {
                    double q=Math.Max(order[k],wish[k])+Math.Max(0,waiting[k])-(Bought[k]+Moved[k])*paid[k];
                    if(!(q>0))continue;
                    var list=steps[owner[k]];
                    for(int j=first[k];j<end[k];j++)sum[list[j].Cell]+=q*list[j].Amount;
                }
                for(int k=(int)((long)count*p/split);k<stop;k++)Turned[k]=Refused(k,
                    Math.Max(order[k],wish[k])+Math.Max(0,waiting[k])-Bought[k]-Moved[k],slots,lost);
            }
            if(count<4096)for(int p=0;p<split;p++)Run(p);
            else System.Threading.Tasks.Parallel.For(0,split,Run);
            if(unserved.Length!=width)unserved=new double[width]; else Array.Clear(unserved,0,width);
            for(int p=0;p<split;p++){var sum=parts[p];for(int i=0;i<width;i++)unserved[i]+=sum[i];}
            // Carriers hold four values for each state. The last is its port.
            for(int p=0;p<split;p++){var lost=missed[p];for(int i=0;i<spans;i++)held[i/3*4+i%3]+=lost[i];}
            return unserved;
        }

        // Goods beyond what the weakest leg could still carry. A merchant without
        // cash could not have sent them, so its goods are not counted. Every leg
        // that cannot carry them takes an equal share, so totals stay true and
        // each missing link shows at once.
        double Refused(int k,double goods,int[] slots,double[] lost)
        {
            if(broke[k] || goods<FlowPlanning.Minimum)return 0;
            var list=steps[owner[k]];
            double least=goods;
            int lacking=0;
            for(int j=first[k];j<end[k];j++)
            {
                double spare=left[list[j].Cell]/list[j].Amount;
                if(spare<goods)lacking++;
                least=Math.Min(least,spare);
            }
            double refused=goods-least;
            if(lacking==0 || refused<FlowPlanning.Minimum)return 0;
            for(int j=first[k];j<end[k];j++)
            {
                int cell=list[j].Cell;
                if(left[cell]/list[j].Amount<goods)
                    lost[cell/slots.Length*3+slots[cell%slots.Length]]+=refused/lacking;
            }
            return refused;
        }
    }

    public static partial class NativeFreight
    {
        sealed partial class Planner
        {
            double[] wishes,freightRoom;
            int[] modeService,serviceSlots;
            int serviceCount;
            void FreightServices()
            {
                var services=tables.Has("services") ? tables.Rows("services") :
                    tables.Rows("goods").Where((_,i)=>MarketOrder.ServiceSlot(tables,i));
                var ids=services.Select(s=>Scalar.Text(s["id"])).ToArray();
                int road=Array.IndexOf(ids,"haulage"),ship=Array.IndexOf(ids,"shipping");
                modeService=new[]{road,road,road,Array.IndexOf(ids,"railfreight"),ship,ship};
                serviceCount=ids.Length;
                serviceSlots=new int[serviceCount];
                for(int m=0;m<modeService.Length;m++)
                    if(modeService[m]>=0)serviceSlots[modeService[m]]=m==RouteUnits.Rail ? 1 : modeService[m]==ship && ship!=road ? 2 : 0;
                freightRoom=FreightRoom(S*serviceCount);
            }

            // What each freight market could give merchants last week, after
            // its other buyers. A campaign without the record uses its supply.
            double[] FreightRoom(int width)
            {
                var services=(JObject)w.State["services"];
                if(services["room"] is JObject known && A(known).Length==width)return A(known);
                var room=new double[width];
                if(services["supply"] is JObject supply && A(supply).Length==width)Array.Copy(A(supply),room,width);
                services["room"]=w.AddColumn(room);
                return A(services["room"]);
            }
        }
    }
}
