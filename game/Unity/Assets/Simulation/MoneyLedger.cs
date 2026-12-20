using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One memo per weekly ledger. The two pre-finance checks use fixed par;
    // finance replaces both with bank operations and physical bullion.
    public sealed class MoneyLedger
    {
        const int Interbank=8;
        static readonly int[] OpMoney={1,-1,-1,0,1,1,-1,-1,1,1,-1,-1,-1,0,-1,1};
        static readonly string[] Books={"loans","foreign","bondsHeld","foreignBonds"};
        Snapshot before;

        static double[] Column(BinaryReader r)
        {
            int length=r.ReadInt32();
            if (length<0) return null;
            var values=new double[length];
            for (int i=0;i<length;i++) values[i]=r.ReadDouble();
            return values;
        }

        sealed class Snapshot
        {
            public readonly bool Finance, Overseas;
            public readonly int Week, Count;
            public readonly double[] Cash, Gross, Par, Normal, Subsist, GoldNet;
            public readonly double[] Gold, Silver, HoardGold, HoardSilver;
            public readonly double Total, MetalGold, MetalSilver;
            public double Price(int n) => Par==null?1:(uint)n<(uint)Par.Length?Par[n]:double.NaN;
            public double Fx(int from,int to) => from==to?1:Price(from)/Price(to);

            public Snapshot(JToken p,BinaryReader r,bool end)
            {
                Finance=(bool)p["fin"];
                Week=(int)p["week"];
                Count=(int)p["nations"];
                Cash=new double[Count];
                Gross=end?new double[Count]:null;
                if (end || !Finance) Par=Column(r);

                // The worldwide total is accumulated directly in holder order.
                // Converting national subtotals would round differently.
                double total=0;
                void Add(int n,double cash)
                {
                    if ((uint)n<(uint)Count)
                    {
                        Cash[n]+=cash;
                        if (end) Gross[n]+=Math.Abs(cash);
                    }
                    if (!Finance) total+=cash*Price(n);
                }
                var nation=Column(r);
                int households=r.ReadInt32();
                double professions=(double)households/nation.Length;
                for (int g=0;g<households;g++) Add((int)nation[(int)(g/professions)],r.ReadDouble());
                var owners=Column(r);
                var treasury=Column(r);
                for (int n=0;n<Count;n++)
                {
                    double joint=owners[n]+treasury[n];
                    Cash[n]+=joint;
                    if (end) Gross[n]+=Math.Abs(owners[n])+Math.Abs(treasury[n]);
                    if (!Finance) total+=joint*Price(n);
                }
                int buildings=r.ReadInt32();
                for (int b=0;b<buildings;b++) Add((int)nation[r.ReadInt32()],r.ReadDouble());
                int sites=r.ReadInt32();
                for (int s=0;s<sites;s++) Add(r.ReadInt32(),r.ReadDouble());
                Overseas=r.ReadInt32()!=0;
                var purse=Column(r)??Array.Empty<double>();
                if (end)
                {
                    Normal=Column(r)??Array.Empty<double>();
                    Subsist=Column(r)??new double[Count];
                }
                if (!Finance)
                {
                    GoldNet=Column(r)??new double[Count];
                    foreach (double amount in purse) total+=amount;
                    Total=total;
                    return;
                }
                Gold=Column(r);
                Silver=Column(r);
                HoardGold=Column(r);
                HoardSilver=Column(r);
                var centralGold=Column(r);
                var centralSilver=Column(r);
                for (int n=0;n<Count;n++)
                {
                    MetalGold+=Gold[n]+HoardGold[n]+(centralGold?[n]??0);
                    MetalSilver+=Silver[n]+HoardSilver[n]+(centralSilver?[n]??0);
                }
                foreach (double amount in purse) MetalGold+=amount;
            }
        }

        static BinaryReader Reader(JToken p) =>
            new BinaryReader(new MemoryStream(Convert.FromBase64String((string)p["data"]),false));

        static bool Close(double a,double b,double scale=0,double epsilon=1e-9) =>
            Math.Abs(a-b)<=epsilon*Math.Max(Math.Max(1,Math.Abs(a)),Math.Max(Math.Abs(b),scale));

        // Distinct local loan, foreign loan, local bond, foreign bond books.
        // An interbank loan also creates a negative claim at the debtor bank.
        static double[][] Rebuild(Snapshot s,double[] owed,BinaryReader r)
        {
            var home=new double[s.Count];
            var foreign=new double[s.Count];
            var bonds=new double[s.Count];
            var abroad=new double[s.Count];
            int loans=r.ReadInt32();
            for (int i=0;i<loans;i++)
            {
                int bank=r.ReadInt32(),currency=r.ReadInt32(),type=r.ReadByte(),borrower=r.ReadInt32();
                double due=r.ReadDouble()+r.ReadDouble();
                if (bank==currency && type!=Interbank) home[bank]+=due;
                else foreign[bank]+=due*s.Fx(currency,bank);
                if (type==Interbank) foreign[borrower]-=due*s.Fx(currency,borrower);
            }
            if (owed!=null)
                for (int n=0;n<s.Count;n++) foreign[n]-=owed[n]/s.Price(n);
            int count=r.ReadInt32();
            for (int i=0;i<count;i++)
            {
                bool owners=r.ReadByte()!=0;
                int holder=r.ReadInt32(),issuer=r.ReadInt32();
                double face=r.ReadDouble();
                if (owners) continue;
                if (holder==issuer) bonds[holder]+=face;
                else abroad[holder]+=face*s.Fx(issuer,holder);
            }
            return new[]{home,foreign,bonds,abroad};
        }

        public void Begin(JToken packet,GameTables tables)
        {
            using var r=Reader(packet);
            before=new Snapshot(packet,r,false);
        }

        public JArray End(JToken packet,GameTables tables)
        {
            using var r=Reader(packet);
            var s=new Snapshot(packet,r,true);
            int count=s.Count;
            var output=new JArray();
            string Nation(int n) => "nation:"+(n<tables["nations"].Count?(string)tables["nations"][n]["id"]:n.ToString());
            void Break(string check,string holder,double expected,double actual)
            {
                output.Add(new JObject {
                    ["check"]=check,["week"]=s.Week,["holder"]=holder,["expected"]=expected,["actual"]=actual
                });
            }
            // Overseas regions and their existing reserves enter at the end
            // of the first week. Opening reserves are not a minting flow.
            double WithPurses(double amount)
            {
                if (!before.Overseas && s.Overseas)
                    foreach (double value in s.Normal) amount+=value;
                return amount;
            }
            if (!s.Finance)
            {
                double total=before.Total;
                for (int n=0;n<count;n++) total+=s.Subsist[n]*s.Price(n);
                total=WithPurses(total);
                if (!Close(total,s.Total,0,1e-6)) Break("money-gold","money:gold",total,s.Total);
                for (int n=0;n<count;n++)
                {
                    double par=s.Price(n);
                    double cash=(s.Cash[n]-before.Cash[n])*par;
                    double gold=s.GoldNet[n]-before.GoldNet[n]+s.Subsist[n]*par;
                    double scale=Math.Max(Math.Max(1,Math.Abs(s.Cash[n]*par)),s.Gross[n]*par);
                    scale=Math.Max(scale,Math.Max(Math.Abs(cash),Math.Abs(gold)));
                    if (Math.Abs(cash-gold)>1e-9*scale) Break("money-nation",Nation(n),gold,cash);
                }
                return output;
            }

            var ops=Column(r);
            var cross=Column(r);
            var made=Column(r);
            var deposits=Column(r);
            var hoard=Column(r);
            var issued=Column(r);
            var books=new[]{Column(r),Column(r),Column(r),Column(r)};
            var debt=Column(r);
            var capital=Column(r);
            var owed=Column(r);
            double silver=Column(r)?[0]??(1/15.5);

            for (int n=0;n<count;n++)
            {
                double delta=cross[n]-cross[count+n]+s.Subsist[n];
                for (int op=0;op<OpMoney.Length;op++) delta+=OpMoney[op]*ops[op*count+n];
                double want=before.Cash[n]+delta;
                if (!Close(want,s.Cash[n],s.Gross[n])) Break("money-banks",Nation(n),want,s.Cash[n]);
            }
            for (int n=0;n<count;n++)
            {
                double want=s.Cash[n]-hoard[n];
                if (!Close(want,deposits[n],Math.Abs(s.Cash[n]))) Break("deposits",Nation(n),want,deposits[n]);
            }
            for (int n=0;n<count;n++)
            {
                double assets=(s.Gold[n]+s.Silver[n]*silver)/s.Price(n)+(issued?[n]??0)
                    +books[0][n]+books[1][n]+books[2][n]+books[3][n];
                double want=assets-deposits[n]-debt[n];
                if (!Close(want,capital[n],Math.Abs(deposits[n]))) Break("bank-balance","bank:"+n,want,capital[n]);
            }
            var expected=Rebuild(s,owed,r);
            for (int n=0;n<count;n++)
                for (int k=0;k<books.Length;k++)
                    if (!Close(expected[k][n],books[k][n],Math.Abs(deposits[n])))
                        Break("loan-book","bank:"+n+" "+Books[k],expected[k][n],books[k][n]);

            double goldMade=WithPurses(before.MetalGold)+made[0],silverMade=before.MetalSilver+made[1];
            if (!Close(goldMade,s.MetalGold,0,1e-6)) Break("bullion","metal:gold",goldMade,s.MetalGold);
            if (!Close(silverMade,s.MetalSilver,0,1e-6)) Break("bullion","metal:silver",silverMade,s.MetalSilver);
            for (int n=0;n<count;n++)
            {
                double want=s.HoardGold[n]+s.HoardSilver[n]*silver,have=hoard[n]*s.Price(n);
                if (!Close(want,have,0,1e-6)) Break("hoard",Nation(n),want,have);
            }
            return output;
        }
    }
}
