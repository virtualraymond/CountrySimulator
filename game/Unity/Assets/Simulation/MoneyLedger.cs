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

        internal sealed class Columns
        {
            internal double[] Par,Nation,Households,Owners,Treasury,Purse,Normal,Subsist,GoldNet;
            internal double[] Gold,Silver,HoardGold,HoardSilver,CentralGold,CentralSilver;
            internal double[] Ops,Cross,Made,Deposits,Hoard,Issued,Debt,Capital,Owed;
            internal double[][] Books;
            internal double SilverPrice;
            internal bool Overseas;
            internal JArray Buildings,Sites,Loans,Bonds;
        }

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
                var live=p.Annotation<Columns>();
                Finance=(bool)p["fin"];
                Week=(int)p["week"];
                Count=(int)p["nations"];
                Cash=new double[Count];
                Gross=end?new double[Count]:null;
                if (end || !Finance) Par=(live==null ? Column(r) : live.Par);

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
                var nation=(live==null ? Column(r) : live.Nation);
                int households=live==null ? r.ReadInt32() : live.Households.Length;
                if(live!=null && Finance && households>0 && nation.Length>0 && households%nation.Length==0)
                {
                    // Each state owns a contiguous block. Keep household order
                    // and every addition, including gross turnover at close.
                    int width=households/nation.Length;
                    var accounts=live.Households;
                    for(int state=0;state<nation.Length;state++)
                    {
                        int n=(int)nation[state];
                        if((uint)n>=(uint)Count)continue;
                        int first=state*width,last=first+width;
                        double balance=Cash[n],gross=end ? Gross[n] : 0;
                        for(int g=first;g<last;g++)
                        {
                            double amount=accounts[g];
                            balance+=amount;
                            if(end)gross+=Math.Abs(amount);
                        }
                        Cash[n]=balance;
                        if(end)Gross[n]=gross;
                    }
                }
                else
                {
                    double professions=(double)households/nation.Length;
                    for(int g=0;g<households;g++)Add((int)nation[(int)(g/professions)],live==null ? r.ReadDouble() : live.Households[g]);
                }
                var owners=(live==null ? Column(r) : live.Owners);
                var treasury=(live==null ? Column(r) : live.Treasury);
                for (int n=0;n<Count;n++)
                {
                    double joint=owners[n]+treasury[n];
                    Cash[n]+=joint;
                    if (end) Gross[n]+=Math.Abs(owners[n])+Math.Abs(treasury[n]);
                    if (!Finance) total+=joint*Price(n);
                }
                if (live!=null)
                {
                    if (live.Buildings!=null) foreach (var b in live.Buildings) Add((int)nation[BuildingMetrics.StateOf(b)],Scalar.Real(b["cash"]));
                    if (live.Sites!=null) foreach (var site in live.Sites) Add(Scalar.Integer(site["nation"]),Scalar.Real(site["cash"]));
                    Overseas=live.Overseas;
                }
                else
                {
                    int buildings=r.ReadInt32();
                    for (int b=0;b<buildings;b++) Add((int)nation[r.ReadInt32()],r.ReadDouble());
                    int sites=r.ReadInt32();
                    for (int s=0;s<sites;s++) Add(r.ReadInt32(),r.ReadDouble());
                    Overseas=r.ReadInt32()!=0;
                }
                var purse=(live==null ? Column(r) : live.Purse)??Array.Empty<double>();
                if (end)
                {
                    Normal=(live==null ? Column(r) : live.Normal)??Array.Empty<double>();
                    Subsist=(live==null ? Column(r) : live.Subsist)??new double[Count];
                }
                if (!Finance)
                {
                    GoldNet=(live==null ? Column(r) : live.GoldNet)??new double[Count];
                    foreach (double amount in purse) total+=amount;
                    Total=total;
                    return;
                }
                Gold=(live==null ? Column(r) : live.Gold);
                Silver=(live==null ? Column(r) : live.Silver);
                HoardGold=(live==null ? Column(r) : live.HoardGold);
                HoardSilver=(live==null ? Column(r) : live.HoardSilver);
                var centralGold=(live==null ? Column(r) : live.CentralGold);
                var centralSilver=(live==null ? Column(r) : live.CentralSilver);
                for (int n=0;n<Count;n++)
                {
                    MetalGold+=Gold[n]+HoardGold[n]+(centralGold?[n]??0);
                    MetalSilver+=Silver[n]+HoardSilver[n]+(centralSilver?[n]??0);
                }
                foreach (double amount in purse) MetalGold+=amount;
            }
        }

        static BinaryReader Reader(JToken p) =>
            p.Annotation<Columns>()==null ? new BinaryReader(new MemoryStream((byte[])p["data"],false)) : null;

        static bool Close(double a,double b,double scale=0,double epsilon=1e-9) =>
            Math.Abs(a-b)<=epsilon*Math.Max(Math.Max(1,Math.Abs(a)),Math.Max(Math.Abs(b),scale));

        // Distinct local loan, foreign loan, local bond, foreign bond books.
        // An interbank loan also creates a negative claim at the debtor bank.
        static double[][] Rebuild(Snapshot s,double[] owed,BinaryReader r,Columns live)
        {
            var home=new double[s.Count];
            var foreign=new double[s.Count];
            var bonds=new double[s.Count];
            var abroad=new double[s.Count];
            int loans=live==null ? r.ReadInt32() : live.Loans?.Count ?? 0;
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.MoneyLedgerLoans, loans);
            for (int i=0;i<loans;i++)
            {
                var row=live?.Loans[i];
                int bank=live==null ? r.ReadInt32() : Scalar.Integer(row["bank"]);
                int currency=live==null ? r.ReadInt32() : Scalar.Integer(row["cur"]);
                int type=live==null ? r.ReadByte() : (byte)row["bType"];
                int borrower=live==null ? r.ReadInt32() : Scalar.Integer(row["bId"]);
                double due=live==null ? r.ReadDouble()+r.ReadDouble() : Scalar.Real(row["principal"])+Scalar.Real(row["arrears"]);
                if (bank==currency && type!=Interbank) home[bank]+=due;
                else foreign[bank]+=due*s.Fx(currency,bank);
                if (type==Interbank) foreign[borrower]-=due*s.Fx(currency,borrower);
            }
            if (owed!=null)
                for (int n=0;n<s.Count;n++) foreign[n]-=owed[n]/s.Price(n);
            int count=live==null ? r.ReadInt32() : live.Bonds?.Count ?? 0;
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.MoneyLedgerBonds, count);
            for (int i=0;i<count;i++)
            {
                var row=live?.Bonds[i];
                bool owners=live==null ? r.ReadByte()!=0 : Scalar.Text(row["holderType"])=="owners";
                int holder=live==null ? r.ReadInt32() : Scalar.Integer(row["holder"]);
                int issuer=live==null ? r.ReadInt32() : Scalar.Integer(row["issuer"]);
                double face=live==null ? r.ReadDouble() : Scalar.Real(row["face"]);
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

            var live=packet.Annotation<Columns>();
            var ops=(live==null ? Column(r) : live.Ops);
            var cross=(live==null ? Column(r) : live.Cross);
            var made=(live==null ? Column(r) : live.Made);
            var deposits=(live==null ? Column(r) : live.Deposits);
            var hoard=(live==null ? Column(r) : live.Hoard);
            var issued=(live==null ? Column(r) : live.Issued);
            var books=live?.Books ?? new[]{Column(r),Column(r),Column(r),Column(r)};
            var debt=(live==null ? Column(r) : live.Debt);
            var capital=(live==null ? Column(r) : live.Capital);
            var owed=(live==null ? Column(r) : live.Owed);
            double silver=live?.SilverPrice ?? Column(r)?[0] ?? (1/15.5);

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
            var expected=Rebuild(s,owed,r,live);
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
