using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static JObject Gather(NativeWorld w) => new GroupContext(w).Inputs();

        sealed partial class GroupContext
        {
            readonly NativeWorld world;
            readonly JObject state,data,p,c,info;
            readonly int N,S,P,K,week;
            readonly JToken owner;
            public GroupContext(NativeWorld w)
            {
                world=w; state=w.State; data=w.Data; p=(JObject)state["politics"];
                c=(JObject)data["politicsConstants"]; info=data["lawInfo"] as JObject;
                N=Scalar.Integer(state["dims"]["nNations"]); S=Scalar.Integer(state["dims"]["nStates"]);
                P=Math.Max(1,data["professions"]["rows"].Count()); K=Scalar.Integer(state["dims"]["nGoods"]);
                owner=state["states"]["nation"]; week=Scalar.Integer(state["week"]);
            }
            double At(JToken t,int i,double fallback=0)
            {
                if(t==null || t.Type==JTokenType.Null || i<0) return fallback;
                if(t is JArray a) return i<a.Count ? Scalar.OptionalReal(a[i])??fallback : fallback;
                var b=world.Column(t);
                return i<b.Length ? NativeWorld.NumberAt(b, i) : fallback;
            }
            double Get(string key,int i,double fallback=0)=>At(p[key],i,fallback);
            void Put(string key,int i,double value)
            {
                var a=world.Column(p[key]);
                // Browser typed arrays truncate and wrap before storing integer writes.
                if(a is sbyte[] signed)signed[i]=unchecked((sbyte)(int)value);
                else if(a is byte[] unsigned)unsigned[i]=unchecked((byte)(int)value);
                else a.SetValue(Convert.ChangeType(value,a.GetType().GetElementType()),i);
            }
            int Country(int s)=>(int)At(owner,s);
            double[] Taxes(int n,out byte tier)
            {
                var f=state["fiscal"]; var r=new double[5]; tier=2;
                if(n<0 || f?["on"]==null) return r;
                for(int j=0;j<5;j++) if(At(f["on"],n*5+j)!=0) r[j]=At(f["rate"],n*5+j);
                double level=Math.Max(r[0]/1.5,r[1]);
                if(At(f["on"],n*5+4)!=0)
                {
                    double[] cap={.05,.1,.2};
                    for(int j=0;j<3;j++) level=Math.Max(level,At(f["band"],3*n+j)/cap[j]);
                    r[4]=At(f["band"],3*n+2,r[4]);
                }
                if(At(f["on"],n*5+2)!=0)
                {
                    double sum=0; int count=0;
                    for(int g=0;g<K;g++) { var d=At(f["duty"],n*K+g); if(d>0){sum+=d;count++;} }
                    r[2]=count==0?0:sum/count;
                }
                tier=(byte)Math.Max(new[]{.475,.625,.775,.925}.Count(x=>level>=x),
                    Math.Max(new[]{.0375,.075,.125,.175}.Count(x=>r[3]>=x),new[]{.175,.225,.275,.325}.Count(x=>r[2]>=x)));
                return r;
            }
            public JObject Inputs(bool typed=false)
            {
                var h=state["households"]; var pop=state["pop"]; var f=state["fiscal"]; var flows=state["flows"];
                bool on=pop?["on"]!=null && Scalar.Flag(pop["on"]); var ages=on?pop["n"]:null;
                var lp=data["labourParams"]; var weights=NativeLabour.Weights(lp); var ids=data["professions"]["rows"].Select(r=>Scalar.Text(r["id"])).ToArray();
                var q=new JObject { ["nS"]=S,["nN"]=N,["nP"]=P };
                var a=new System.Collections.Generic.Dictionary<string,double[]>();
                foreach(string key in "heads inc lit expected lsr rw savings".Split(' ')) a[key]=new double[S*P];
                foreach(string key in "wFarm city jobless famine yeoman arable deathRate bread unrestFix".Split(' ')) a[key]=new double[S];
                foreach(string key in "stampDuty spendRatio worksOn weekOutput".Split(' ')) a[key]=new double[N];
                a["taxRate"]=new double[N*5];
                var tier=new byte[N];
                for(int n=0;n<N;n++)
                {
                    Taxes(n,out tier[n]).CopyTo(a["taxRate"],5*n);
                    a["worksOn"][n]=At(f?["works"],n)!=0?1:0;
                    double spent=0,need=0;
                    if(f?["on"]!=null && flows["spendWeek"]!=null && f["need"]!=null)
                        for(int j=0;j<8;j++){spent+=At(flows["spendWeek"],n*18+j);need+=At(f["need"],n*18+j);}
                    a["spendRatio"][n]=need>0?spent/need:1;
                }
                double Fix(string key,int i,double x=double.NaN)
                {
                    var v=At((p?["fix"] as JObject)?[key],i,double.NaN);return double.IsNaN(v)?x:v;
                }
                var made=new NativeWorld.NumericColumn(world,flows["made"]);
                var prices=new NativeWorld.NumericColumn(world,state["markets"]["price"]);
                double[] persons=new double[P];
                int hands=Array.IndexOf(ids,"hands");
                for(int s=0;s<S;s++)
                {
                    int n=Country(s); double beds=0,urbanBeds=0,total=0;
                    for(int j=0;j<P;j++)
                    {
                        int i=s*P+j; var id=ids[j]; var raw=At(h["heads"],i);
                        a["heads"][i]=Fix("heads",i,raw);
                        double income=raw>0?At(h["incomeLast"],i)/raw:0;
                        if(hands<0 && j==0) a["wFarm"][s]=income;
                        a["inc"][i]=Fix("income",i,income);
                        a["savings"][i]=4*a["inc"][i];
                        double lit=a["lit"][i]=on?At(pop["lit"],i,At(h["lit0"],s,.3)):At(h["lit0"],s,.3);
                        double sol=Math.Max(0,Math.Min(99,At(h["wl"],i)+At(state["health"]?["solAdd"],i)));
                        var start=h["startAges"];
                        double count=ages!=null?At(ages,i*3+1)*weights.Weight[j]:
                            At(start,i*3)+At(start,i*3+1)+At(start,i*3+2)>0?raw*At(start,i*3+1)*weights.Weight[j]:
                            raw*weights.Participation[j]/weights.HouseholdSize;
                        double plots=j==Scalar.Integer(lp["co"])?count-At(state["labour"]?["coOwnS"],s):At(h["onPlot"],i);
                        int stratum=Scalar.Text(lp["strata"][j]) switch {"upper"=>3,"middle"=>2,_=>1};
                        double shift=(n<0?2:tier[n]) switch {0=>-stratum,1=>-.5*stratum,3=>stratum+.5,4=>2*stratum+1,_=>0};
                        double Unit(double v)=>Math.Max(0,Math.Min(1,v));
                        double target=Math.Min(99,5*stratum+5*Unit(lit)*(1-.75*Unit(count>0?plots/count:0)))+shift;
                        var ratio=Fix("lsr",i); var expected=on?At(pop["E"],i):0;
                        a["expected"][i]=ratio>0?sol/ratio:target;
                        a["lsr"][i]=double.IsNaN(ratio)?sol/target:ratio;
                        a["rw"][i]=double.IsNaN(ratio)?(expected>0?At(h["realSpend"],i)/expected:1):ratio;
                        double people=persons[j]=At(ages,i*3)+At(ages,i*3+1)+At(ages,i*3+2);
                        total+=people;
                        double weight=id switch {"merchants"=>.04,"professionals"=>.04,"proprietors"=>1d/6,"gentry"=>.25,_=>0};
                        beds+=people*weight;if(id!="gentry")urbanBeds+=people*weight;
                    }
                    double town=0;
                    for(int j=0;j<P;j++) town+=ids[j] switch {
                        "cottagers"=>0,"farmers"=>0,"gentry"=>0,"servants"=>(beds>0?urbanBeds/beds:0)*persons[j],_=>persons[j]};
                    a["city"][s]=total>0?town/total:0;
                    if(hands>=0) a["wFarm"][s]=a["inc"][s*P+hands];
                    double force=At(h["labour"],s);
                    a["jobless"][s]=Fix("jobless",s,force>0?At(h["jobless"],s)/force:0);
                    a["famine"][s]=on&&At(pop["famState"],s)>0?1:0;
                    a["bread"][s]=Fix("bread",s,-1);
                    a["unrestFix"][s]=Fix("unrest",s);
                    if(n>=0) for(int g=0;g<K;g++) a["weekOutput"][n]+=made.At(s*K+g)*prices.At(s*K+g);
                }
                for(int n=0;n<N;n++){var y=At(state["nations"]["outputYear"],n);if(y>0)a["weekOutput"][n]=y/52;}
                foreach(var pair in a)
                    q[pair.Key]=typed && pair.Key is ("heads" or "inc" or "lit" or "expected" or "lsr" or "rw" or "savings")
                        ?world.AddColumn(pair.Value):new JArray(pair.Value);
                return q;
            }
        }
    }
}
