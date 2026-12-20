using System;
using System.IO;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // After this week's mines and overseas output, settle metal debts, move
    // the silver price, and book foreign claims at the new exchange rates.
    public static class Currency
    {
        // The packet adapter and the live column path perform the same weekly step.
        internal static double WeeklySilver(double stock,int year)=>stock+stock*(year<1870?.015:.03)/52;

        public static JObject Close(JObject packet)
        {
            int count=(int)packet["count"], regions=(int)packet["regions"], year=(int)packet["year"];
            var bytes=(byte[])packet["data"];
            using var input=new BinaryReader(new MemoryStream(bytes,false));
            double[] Read(int n)
            {
                var values=new double[n];
                for(int i=0;i<n;i++) values[i]=input.ReadDouble();
                return values;
            }
            double stock=input.ReadDouble(), price=input.ReadDouble();
            stock=WeeklySilver(stock,year);
            var gold=Read(count); var silver=Read(count); var hg=Read(count); var hs=Read(count);
            var foreign=Read(count); var bonds=Read(count); var owed=Read(count); var noted=Read(count);
            var draining=Read(count); var par=Read(count); var history=Read(count);
            var purse=Read(Math.Max(0,regions)); var normal=Read(purse.Length);
            var hoard=Read(count); var standard=Read(count); var peg=Read(count);
            var weight=Read(count); var initial=Read(count);
            var ledger=new Entries();
            for(int j=0;j<(int)packet["loans"];j++)
                ledger.Loans.Add(((int)input.ReadDouble(),(int)input.ReadDouble(),(int)input.ReadDouble(),
                    input.ReadDouble()+input.ReadDouble()));
            while(input.BaseStream.Position<bytes.Length)
                ledger.Bonds.Add(((int)input.ReadDouble(),(int)input.ReadDouble(),input.ReadDouble()));
            price=Close(count,regions,year,(double)packet["old"],price,gold,silver,hg,hs,foreign,bonds,owed,
                noted,draining,par,history,purse,normal,hoard,standard,peg,weight,initial,ledger);
            static JArray Export(List<(int Nation,double Amount)> list)
            {
                var rows=new JArray();
                foreach(var row in list)rows.Add(new JArray(row.Nation,row.Amount));
                return rows;
            }
            using var stream=new MemoryStream();
            using var writer=new BinaryWriter(stream);
            writer.Write(stock);writer.Write(price);
            foreach(var array in new[]{gold,silver,hg,hs,foreign,bonds,owed,noted,draining,par,history,purse})
                foreach(double x in array) writer.Write(x);
            return new JObject {["data"]=stream.ToArray(),["floats"]=Export(ledger.Floats),
                ["revalue"]=Export(ledger.Revalue),["drain"]=Export(ledger.Drain)};
        }

        internal readonly struct Revaluation
        {
            readonly double[] par,before,loans,debt;
            internal Revaluation(double[] par,double[] before,double[] loans,double[] debt)
            {
                this.par=par; this.before=before; this.loans=loans; this.debt=debt;
            }
            double Diff(int cur,int n)=>par[cur]/par[n]-before[cur]/before[n];
            internal void Loan(int cur,int lender,int borrower,double amount)
            {
                if(amount==0 || par==null) return;
                if(lender>=0) loans[lender]+=amount*Diff(cur,lender);
                if(borrower>=0) loans[borrower]-=amount*Diff(cur,borrower);
            }
            internal void Bond(int issuer,int holder,double face)
            {
                if(par!=null) debt[holder]+=face*Diff(issuer,holder);
            }
        }

        internal class Entries
        {
            internal virtual void ApplyClaims(Revaluation change)
            {
                foreach(var (cur,lender,borrower,amount) in Loans) change.Loan(cur,lender,borrower,amount);
                foreach(var (issuer,holder,face) in Bonds) change.Bond(issuer,holder,face);
            }
            internal readonly List<(int Currency,int Lender,int Borrower,double Amount)> Loans=new();
            internal readonly List<(int Issuer,int Holder,double Face)> Bonds=new();
            internal readonly List<(int Nation,double Amount)> Floats=new(),Revalue=new(),Drain=new();
        }

        internal static double Close(int count,int regions,int year,double old,double price,double[] gold,
            double[] silver,double[] hg,double[] hs,double[] foreign,double[] bonds,double[] owed,double[] noted,
            double[] draining,double[] par,double[] history,double[] purse,double[] normal,double[] hoard,
            double[] standard,double[] peg,double[] weight,double[] initial,Entries ledger)
        {
            double total=0;
            foreach(double amount in normal) total+=amount;
            if(regions>=0) for(int n=0;n<count;n++)
            {
                if(!(owed[n]>0)) continue;
                double paid=Math.Min(owed[n]*(owed[n]<1e-6?1:1.0/13),Math.Max(0,gold[n]));
                if(!(paid>0)) continue;
                gold[n]-=paid;
                for(int i=0;i<regions;i++) purse[i]+=total>0?paid*normal[i]/total:paid/regions;
                owed[n]-=paid;
                foreign[n]+=paid/par[n];
            }

            var before=(double[])par.Clone();
            var value=new double[count];
            double left=.6*Math.Min(1,Math.Max(0,(year-old+1)/20));
            for(int n=0;n<count;n++)
            {
                value[n]=(gold[n]+silver[n]*price)/par[n];
                double demand=standard[n]==0?1:standard[n]==1?.5:0;
                left+=weight[n]*Math.Max(0,initial[n]-demand);
            }
            double ratio=15.5*(1+1.2*Math.Min(1,Math.Max(0,left)));
            double next=price+(1/ratio-price)*(1.0/26);
            bool moved=next!=price;
            price=next;
            for(int n=0;n<count;n++)
            {
                // Paper's current target is the existing par.
                double p=standard[n]==3?par[n]:standard[n]==0?peg[n]*price:peg[n];
                if(p>0 && p!=par[n]) {par[n]=p;moved=true;}
                if(standard[n]==3 && Math.Abs(par[n]-noted[n])>=.02*noted[n])
                {
                    ledger.Floats.Add((n,par[n]/noted[n]-1));
                    noted[n]=par[n];
                }
            }
            if(moved)
            {
                var missing=new double[count]; var loans=new double[count]; var debt=new double[count];
                for(int n=0;n<count;n++)
                {
                    double gap=hoard[n]*par[n]-(hg[n]+hs[n]*price);
                    if(Math.Abs(gap)<1e-12) continue;
                    double need=Math.Abs(gap);
                    for(int pass=0;pass<2;pass++)
                    {
                        bool useSilver=(standard[n]==0)==(pass==0);
                        var bank=useSilver?silver:gold; var coin=useSilver?hs:hg;
                        double rate=useSilver?price:1;
                        var from=gap>0?bank:coin; var to=gap>0?coin:bank;
                        double take=Math.Min(need,from[n]*rate);
                        if(take>0) {from[n]-=take/rate;to[n]+=take/rate;need-=take;}
                    }
                    if(gap>0 && regions>=0 && need>1e-12) missing[n]=need;
                }
                ledger.ApplyClaims(new Revaluation(par,before,loans,debt));
                for(int n=0;n<count;n++)
                {
                    loans[n]-=owed[n]*(1/par[n]-1/before[n]);
                    double metal=(gold[n]+silver[n]*price)/par[n]-value[n];
                    if(loans[n]!=0) foreign[n]+=loans[n];
                    if(debt[n]!=0) bonds[n]+=debt[n];
                    double delta=metal+loans[n]+debt[n];
                    if(delta!=0) ledger.Revalue.Add((n,delta));
                }
                // Any residual shortfall becomes overseas debt at the new par.
                for(int n=0;n<count;n++) if(missing[n]>0)
                {
                    double need=missing[n];
                    total=0;
                    foreach(double amount in purse) total+=Math.Max(0,amount);
                    for(int r=0;r<regions;r++) purse[r]-=total>0?need*Math.Max(0,purse[r])/total:need/regions;
                    hg[n]+=need; owed[n]+=need; foreign[n]-=need/par[n];
                    ledger.Revalue.Add((n,-need/par[n]));
                }
            }
            // Still parse native claim fields on unchanged-rate weeks. The default
            // accumulator validates the input without posting any revaluation.
            else ledger.ApplyClaims(default);
            for(int n=0;n<count;n++)
            {
                bool on=standard[n]==2 && history[n]>0 && (history[n]-gold[n])/history[n]>.1;
                if(on && draining[n]==0) ledger.Drain.Add((n,(history[n]-gold[n])/history[n]));
                draining[n]=on?1:0;
                history[n]=gold[n];
            }
            return price;
        }
    }
}
