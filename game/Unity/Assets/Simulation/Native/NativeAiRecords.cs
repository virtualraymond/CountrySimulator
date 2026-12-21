using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeAi
    {
        static double Value(NativeWorld w,JToken field,int i) => field==null || field.Type==JTokenType.Null ? 0 :
            NativeWorld.NumberAt(w.Column(field), i);

        static void Records(NativeWorld w)
        {
            var s=w.State;
            var a=s["ai"];
            var c=s["central"] as JObject;
            var date=new GameDate(Scalar.Integer(s["week"]),Scalar.Integer(s["startYear"]));
            var tables=NativeData.Tables(w.Data);
            int nn=tables["nations"].Count, ng=tables["goods"].Count, ns=tables["states"].Count;
            a["spendWeeks"]=Math.Min(13,(Scalar.OptionalInteger(a["spendWeeks"]) ?? 12)+1);
            var stuckWeeks=w.Column<short>(a["stuckWeeks"]);
            for(int n=0;n<nn;n++)
            {
                w.Column<double>(a["spendRing"])[13*n+GameDate.Slot(date.Week, 13)]=
                    w.Column<double>(a["spend52"])[52*n+GameDate.Slot(date.Week, 52)]=Value(w,s["flows"]["treasuryOut"],n);
                double rate=Value(w,c?["rate"],n);
                if(Value(w,c?["on"],n)!=0 && (rate<=.02+1e-12 || rate>=.10-1e-12))
                {
                    if(stuckWeeks[n]<32000) stuckWeeks[n]++;
                }
                else { stuckWeeks[n]=0; w.Column<byte>(a["stuck"])[n]=0; }
            }
            if(!date.MonthEnd) return;
            int m=date.Year*12+date.Month;
            bool labour=date.Month%3==2 && s["labour"] is JObject;
            var sums=new double[nn];
            var cells=new int[nn];
            var jobs=new double[nn];
            var workforce=new double[nn];
            var prices=w.Column<double>(s["markets"]["pe"]);
            var bases=new double[ng];
            var services=new bool[ng];
            for(int g=0;g<ng;g++)
            {
                bases[g]=Scalar.OptionalReal(tables["goods"][g]["basePrice"]) ?? 1;
                services[g]=MarketOrder.ServiceSlot(tables,g);
            }
            for(int i=0;i<ns;i++)
            {
                int n=(int)Value(w,s["states"]["nation"],i);
                if(n<0 || n>=nn) continue;
                if(labour)
                {
                    jobs[n]+=Value(w,s["households"]["jobless"],i);
                    workforce[n]+=Value(w,s["households"]["labour"],i);
                }
                for(int g=0;g<ng;g++) if(!services[g])
                {
                    sums[n]+=prices[i*ng+g]/bases[g];
                    cells[n]++;
                }
            }
            var pr=w.Column<double>(a["priceRing"]);
            var gr=w.Column<double>(a["goldRing"]);
            var q=w.Column<double>(a["qIn"]);
            for(int n=0;n<nn;n++)
            {
                double price=pr[n*16+m%16]=cells[n]>0?sums[n]/cells[n]:1;
                double gold=gr[n*4+m%4]=Value(w,s["banks"]?["gold"],n)+Value(w,c?["gold"],n);
                if(date.Month%3!=2) continue;
                int head=Scalar.OptionalInteger(c?["ringHead"]) ?? 0;
                double prev=pr[n*16+(m+4)%16], oldGold=gr[n*4+(m+1)%4];
                q[n*4]=prev>0?price/prev-1:0;
                q[n*4+1]=CentralBank.LendGrowth(Value(w,c?["loansRing"],n*13+head),
                    Value(w,c?["loansRing"],n*13+(head+1)%13));
                q[n*4+2]=Scalar.OptionalReal(Override(a,n)?["jobless"]) ?? (!labour?.06:workforce[n]>0?jobs[n]/workforce[n]:0);
                q[n*4+3]=oldGold>0?Math.Max(0,1-gold/oldGold):0;
            }
        }

        static int Central(NativeWorld w,JArray reasons,int n,JObject d)
        {
            var s=w.State;
            var a=s["ai"];
            var c=s["central"] as JObject;
            var date=new GameDate(Scalar.Integer(s["week"]),Scalar.Integer(s["startYear"]));
            var techs=w.Data["techs"];
            int tech=Scalar.OptionalInteger(techs?["index"]?["T-44"]) ?? -1;
            var p=new JObject { ["enabled"]=c!=null && Value(w,s["nations"]["banking"],n)==3,
                ["limit"]=tech>=0 && Value(w,s["nations"]["tech"],n*((JArray)techs["rows"]).Count+tech)==1,
                ["week"]=date.Week, ["month"]=date.Month, ["year"]=date.Year, ["monthEnd"]=date.MonthEnd,
                ["q"]=new JArray(), ["overrides"]=Override(a,n), ["gold"]=Value(w,s["nations"]["standard"],n)==2,
                ["r"]=d["r"], ["stance"]=d["stance"], ["factor"]=Value(w,c?["limitFactor"],n) };
            for(int i=0;i<4;i++) ((JArray)p["q"]).Add(Value(w,a["qIn"],n*4+i));
            foreach(string k in new[]{"rateTarget","rate","manual"}) p[k]=Value(w,c?[k],n);
            foreach(string k in new[]{"stuckWeeks","stuck","limMonth"}) p[k]=Value(w,a[k],n);
            foreach(string k in new[]{"failures","noFailUntil"}) p[k]=Value(w,s["banks"]?[k],n);
            var result=CentralDesk.Run(p);
            foreach(JObject effect in result["effects"])
            {
                if(effect["month"]!=null) { w.Column<int>(a["limMonth"])[n]=Scalar.Integer(effect["month"]); continue; }
                if(effect["command"]!=null) Issue(w,n,Scalar.Text(effect["command"]),(JObject)effect["args"]);
                if(Scalar.Text(effect["act"])=="rate_stuck") w.Column<byte>(a["stuck"])[n]=1;
                Reason(w,reasons,n,"central",Scalar.Text(effect["act"]),effect);
            }
            return Scalar.Integer(result["units"]);
        }
    }
}
