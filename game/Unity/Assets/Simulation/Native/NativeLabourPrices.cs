using System;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeLabour
    {
        static double Scale(NativeWorld w,JObject b,int state,int[] limits)
        {
            double levels=Scalar.OptionalReal(b["levels"])??0;
            string type=Scalar.Text(b["type"]);
            if(levels<=1 || type=="construction" || Flag(b["plot"])) return 1;
            var t=NativeData.Tables(w.Data);
            string group=Scalar.Text(t.Find("buildings",type)?["group"])??"";
            if(type!="tenements" && type!="university" && type!="government_offices" &&
                !group.StartsWith("Mines",StringComparison.Ordinal) && !group.StartsWith("Land",StringComparison.Ordinal) &&
                !group.StartsWith("Works",StringComparison.Ordinal)) return 1;
            // Signals assigns every building in a given state to one worker.
            if(limits!=null && limits[state]!=0)return 1+.01*(Math.Min(levels,limits[state])-1);
            int n=Nation(w,state),cap=20;
            if(n>=0)
            {
                bool Has(string tech)
                {
                    if(!t.Has("techs")) return false;
                    int k=t["techs"].IndexOf(tech);
                    return k>=0 && At(w,w.State["nations"]["tech"],n*t["techs"].Count+k)==1;
                }
                cap+=(Has("P-45")?10:0)+(Has("P-51")?20:0);
                var diplo=w.State["diplo"] as JObject;
                int leader=(int)At(w,diplo?["union"],n,-1);
                if(leader>=0)
                {
                    var bloc=diplo["blocs"].FirstOrDefault(x=>Scalar.Integer(x["leader"])==leader);
                    if(Scalar.OptionalInteger((bloc?["principles"] as JObject)?["transport"])>=3) cap+=10;
                }
            }
            if(limits!=null)limits[state]=cap;
            return 1+.01*(Math.Min(levels,cap)-1);
        }

        public static double SalesShare(NativeWorld w,JObject bd)
        {
            Price(w,bd,null,0,false,true,out double sold);
            return sold;
        }

        public static JObject ExpectedWeek(NativeWorld w,JObject bd,double? wage=null)
        {
            var x=Price(w,bd,Staff(w,bd),wage??Scalar.Real(bd["wage"]),false,false,out _);
            // Carriers also earn fees, which their method's outputs do not show.
            return new JObject { ["rev"]=x.Revenue+(Scalar.OptionalReal(bd["fees"])??0), ["cost"]=x.Cost };
        }

        sealed class WagePrices
        {
            internal readonly NativeWorld.NumericColumn Goods,Services,Output,Fertility,ServiceFill,Fill;
            internal readonly int NG,NK;
            internal readonly JToken States,Items;
            internal readonly int[] ScaleLimits;
            internal readonly double[] Covers;
            internal WagePrices(NativeWorld w,int states=0)
            {
                var state=w.State;
                NG=Scalar.Integer(state["dims"]["nGoods"]);
                if(states>0)
                {
                    ScaleLimits=new int[states];
                    Covers=new double[NG];
                }
                var services=state["services"] as JObject;
                NK=services?["pe"] is JObject pe ? w.Column(pe).Length/Scalar.Integer(state["dims"]["nStates"]) : 0;
                Goods=new NativeWorld.NumericColumn(w,state["markets"]?["pe"]);
                Services=new NativeWorld.NumericColumn(w,services?["pe"]);
                Output=new NativeWorld.NumericColumn(w,state["mods"]?["output"]);
                Fertility=new NativeWorld.NumericColumn(w,state["states"]?["fertility"]);
                ServiceFill=new NativeWorld.NumericColumn(w,services?["fill"]);
                Fill=new NativeWorld.NumericColumn(w,(state["invest"] as JObject)?["fillLast"]);
                States=w.Data["states"]?["rows"];Items=w.Data["goods"]?["rows"];
            }
        }

        static (double Revenue,double Cost,double LimitedRevenue,double LimitedCost) Price(NativeWorld w,JObject b,JobLine[] lines,double wage,bool shortage,bool sales,out double sold,WagePrices prices=null,Recipe method=null)
        {
            prices??=new WagePrices(w);
            var r=method??Method(w,b);int s=Scalar.Integer(b["state"]);
            double cap=Scalar.Real(b["capacity"]),scale=Scale(w,b,s,prices.ScaleLimits);
            double fertility=1;
            if(r.YieldApplies)
            {
                var row=prices.States[s];
                fertility=prices.Fertility.At(s,Scalar.OptionalReal(row["farmYield"])??Scalar.OptionalReal(row["fertility"])??1);
            }
            double rev=0,cost=0,low=1;
            int Index(Recipe.Flow f) => s*(f.IsService?prices.NK:prices.NG)+f.Index;
            double Pe(Recipe.Flow f) => (f.IsService?prices.Services:prices.Goods).At(Index(f));
            sold=0;bool any=false;
            foreach(var f in r.Outputs)
            {
                double mult=f.IsService?1:prices.Output.At(Index(f));
                double qty=f.PerCapacity*mult;
                if(r.YieldApplies) qty*=fertility;
                if(lines!=null && !f.Unsold)rev+=qty*Pe(f);
                if(!sales || f.IsService) { sold=1;continue; }
                double full=f.PerCapacity*cap*scale*mult;
                if(r.YieldApplies) full*=fertility;
                if(!(full>0))continue;
                any=true;
                var g=prices.Items[f.Index];string id=Scalar.Text(g["id"]);
                if(!(NativeWorld.Shelf.Read(b["soldAvg"] as JObject,id) is double sale)) { sold=1;continue; }
                // Goods are shared across state blocks. Publish only the immutable
                // cover, and only after this output actually needs a sale estimate.
                double cover=prices.Covers==null ? 0 : System.Threading.Volatile.Read(ref prices.Covers[f.Index]);
                if(cover==0)
                {
                    cover=PriceCurve.ForGood(id,Scalar.Text(g["spoil"]),Scalar.OptionalReal(g["spoilWeek"])??0,Scalar.OptionalReal(g["cover"])??0).Cover;
                    if(prices.Covers!=null)System.Threading.Volatile.Write(ref prices.Covers[f.Index],cover);
                }
                double held=NativeWorld.Shelf.Read(b["held"] as JObject,id)??0;
                double plan=Math.Max(0,Math.Min(full,(double)sale+(cover*(double)sale-held)/4));
                sold=Math.Max(sold,plan/full);
            }
            sold=any ? Math.Min(1,sold) : 1;
            if(lines==null)return default;
            double limited=0;
            foreach(var f in r.Inputs)
            {
                double price=Pe(f);
                cost+=f.PerCapacity*price;
                if(!shortage)continue;
                if(f.PerCapacity<=0)continue;
                double fill=(f.IsService?prices.ServiceFill:prices.Fill).At(Index(f),1);
                fill=Math.Max(0,Math.Min(1,fill));low=Math.Min(low,fill);limited+=fill*f.PerCapacity*price;
            }
            double reduced=shortage?rev*(.5+.5*low):0;
            foreach(var f in r.Running)
            {
                double amount=f.PerCapacity*Pe(f);
                cost+=amount;
                if(shortage) limited+=amount;
            }
            rev*=scale;cost*=scale;
            if(shortage){reduced*=scale;limited*=scale;}
            foreach(var x in lines)
            {
                double amount=x.PerCap*wage*x.Ladder;
                cost+=amount;
                if(shortage)limited+=amount;
            }
            return (rev*cap,cost*cap,reduced*cap,limited*cap);
        }
    }
}
