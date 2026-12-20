using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class BankRuns
    {
        public static JObject Run(JObject packet)
        {
            int count=(int)packet["count"], week=(int)packet["week"];
            double price=(double)packet["silverPrice"];
            var bytes=Convert.FromBase64String((string)packet["data"]);
            var x=new double[bytes.Length/8];
            Buffer.BlockCopy(bytes,0,x,0,bytes.Length);
            var loans=new List<int>[count];
            var cash=new Dictionary<int,double>();
            for(int i=22*count;i<x.Length;i+=9)
            {
                int n=(int)x[i+1];
                (loans[n]??=new List<int>()).Add(i);
                cash[(int)x[i+3]]=x[i+4];
            }
            var events=new List<double>();
            var deposits=new double[count];
            Array.Copy(x,4*count,deposits,0,count);
            for(int n=0;n<count;n++)
            {
                int i=9*count+13*n;
                double par=x[i],law=x[i+2],conf=x[i+3],capital=x[i+6],book=x[i+7];
                ref double gold=ref x[n];
                ref double silver=ref x[count+n];
                ref double hg=ref x[2*count+n];
                ref double hs=ref x[3*count+n];
                ref double dep=ref deposits[n];
                ref double hoard=ref x[5*count+n];
                ref double running=ref x[6*count+n];
                ref double calling=ref x[8*count+n];
                double gap=.3*Math.Max(0,45-conf)/45*Math.Max(0,dep+hoard)-hoard;
                double move=(gap>0?.3:.1)*gap/(52.0/12);
                move=Math.Max(-hoard,Math.Min(move,Math.Max(0,Math.Min(dep,.5*((gold+silver*price)/par)))));
                if(Math.Abs(move)>1e-9)
                {
                    if(move>0)
                    {
                        double left=move*par;
                        for(int pass=0;pass<2;pass++)
                        {
                            if((x[i+1]==0)==(pass==0))
                            {
                                double take=Math.Min(silver,left/price);
                                silver-=take; hs+=take; left-=take*price;
                            }
                            else
                            {
                                double take=Math.Min(gold,left);
                                gold-=take; hg+=take; left-=take;
                            }
                        }
                        move-=left/par;
                    }
                    else
                    {
                        double back=Math.Min(-move,hoard), share=back/hoard;
                        double g=hg*share,s=hs*share;
                        hg-=g; gold+=g; hs-=s; silver+=s;
                        move=-back;
                    }
                    dep-=move; hoard+=move;
                    if(running==0 && move>.01*Math.Max(dep,0))
                    {
                        running=1; events.AddRange(new double[]{n,1,move});
                    }
                    else if(running!=0 && move<0)
                    {
                        running=0; events.AddRange(new double[]{n,2,-move});
                    }
                }
                x[4*count+n]=dep;
                double Ledger()=>book+x[i+8]+x[i+9]+x[i+10];
                double room=0;
                if(law!=0 && week>=x[i+4])
                {
                    double reserveRatio=law==1?.15:.25, ratio=law==3?x[i+11]:law==1?.05:.08;
                    if(ratio!=0) room=Math.Min(((gold+silver*price)/par+x[i+5])/reserveRatio-dep,
                        capital/ratio-Ledger())*(.5+.5*Math.Min(100,Math.Max(0,conf))/100);
                }
                x[7*count+n]=room;
                if(room<0 && x[i+12]==0 && loans[n]!=null)
                {
                    double wanted=-room;
                    foreach(int j in loans[n])
                    {
                        if(!(wanted>1e-9)) break;
                        int key=(int)x[j+3], owner=(int)x[j+2];
                        double free=Math.Max(0,cash[key]-(x[j+5]+x[j+6]));
                        double amount=Math.Min(x[j+7]+x[j+8],Math.Min(free,wanted));
                        if(!(amount>0)) continue;
                        cash[key]-=amount; deposits[owner]-=amount;
                        book-=amount; wanted-=amount;
                        events.AddRange(new double[]{n,0,x[j],amount});
                    }
                }
                if((room<0)!=(calling==1))
                {
                    calling=room<0?1:0;
                    events.AddRange(new double[]{n,room<0?3:4,room,capital/Math.Max(Ledger(),1)});
                }
            }
            // Repayment postings follow each nation's withdrawal. Send the
            // exact post-withdrawal balance in order for cross-border holders.
            using var stream=new MemoryStream();
            using var output=new BinaryWriter(stream);
            for(int i=0;i<count*9;i++) output.Write(x[i]);
            foreach(var value in events) output.Write(value);
            return new JObject {["data"]=Convert.ToBase64String(stream.ToArray())};
        }
    }
}
