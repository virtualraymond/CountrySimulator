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
            readonly NativeWorld.NumericColumn nations;
            public GroupContext(NativeWorld w)
            {
                world=w; state=w.State; data=w.Data; p=(JObject)state["politics"];
                c=(JObject)data["politicsConstants"]; info=data["lawInfo"] as JObject;
                N=Scalar.Integer(state["dims"]["nNations"]); S=Scalar.Integer(state["dims"]["nStates"]);
                P=Math.Max(1,data["professions"]["rows"].Count()); K=Scalar.Integer(state["dims"]["nGoods"]);
                owner=state["states"]["nation"]; nations=new NativeWorld.NumericColumn(w,owner); week=Scalar.Integer(state["week"]);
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
                else NativeWorld.SetNumber(a, i, value);
            }
            int Country(int s)=>s<0 ? 0 : (int)nations.At(s);
            sealed class HeadTotals
            {
                internal readonly double[] Values;
                internal HeadTotals(int count)=>Values=new double[count];
            }
            NativeWorld.NumericColumn taxOn,taxRate,taxBand,taxDuty;
            bool taxesBound;
            double[] Taxes(int n,out byte tier)
            {
                var f=state["fiscal"]; var r=new double[5]; tier=2;
                if(n<0 || f?["on"]==null) return r;
                if(!taxesBound)
                {
                    taxOn=new NativeWorld.NumericColumn(world,f["on"]);
                    taxRate=new NativeWorld.NumericColumn(world,f["rate"]);
                    taxBand=new NativeWorld.NumericColumn(world,f["band"]);
                    taxDuty=new NativeWorld.NumericColumn(world,f["duty"]);
                    taxesBound=true;
                }
                for(int j=0;j<5;j++) if(taxOn.At(n*5+j)!=0) r[j]=taxRate.At(n*5+j);
                double level=Math.Max(r[0]/1.5,r[1]);
                if(taxOn.At(n*5+4)!=0)
                {
                    for(int j=0;j<3;j++) level=Math.Max(level,taxBand.At(3*n+j)/(j==0?.05:j==1?.1:.2));
                    r[4]=taxBand.At(3*n+2,r[4]);
                }
                if(taxOn.At(n*5+2)!=0)
                {
                    double sum=0; int count=0;
                    for(int g=0;g<K;g++) { var d=taxDuty.At(n*K+g); if(d>0){sum+=d;count++;} }
                    r[2]=count==0?0:sum/count;
                }
                static int Tier(double x,double a,double b,double c,double d)=>x>=d?4:x>=c?3:x>=b?2:x>=a?1:0;
                tier=(byte)Math.Max(Tier(level,.475,.625,.775,.925),
                    Math.Max(Tier(r[3],.0375,.075,.125,.175),Tier(r[2],.175,.225,.275,.325)));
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
                // Bind the immutable inputs once for the state-by-profession pass.
                NativeWorld.NumericColumn Bind(JToken source)=>new NativeWorld.NumericColumn(world,source);
                var overrides=p?["fix"] as JObject;
                double Fixed(NativeWorld.NumericColumn column,int i,double fallback)
                {
                    double value=column.At(i,double.NaN);
                    return double.IsNaN(value)?fallback:value;
                }
                var headsIn=Bind(h["heads"]);
                var incomeIn=Bind(h["incomeLast"]);
                var baseLit=Bind(h["lit0"]);
                var literacy=Bind(pop?["lit"]);
                var wealthIn=Bind(h["wl"]);
                var healthIn=Bind(state["health"]?["solAdd"]);
                var ageIn=Bind(ages);
                var startIn=Bind(h["startAges"]);
                var cottages=Bind(state["labour"]?["coOwnS"]);
                var plotIn=Bind(h["onPlot"]);
                var expects=Bind(pop?["E"]);
                var realIn=Bind(h["realSpend"]);
                var forceIn=Bind(h["labour"]);
                var joblessIn=Bind(h["jobless"]);
                var fam=Bind(pop?["famState"]);
                var annual=Bind(state["nations"]["outputYear"]);
                var headsFix=Bind(overrides?["heads"]);
                var incomeFix=Bind(overrides?["income"]);
                var lsrFix=Bind(overrides?["lsr"]);
                var headsOut=a["heads"];
                var totals=typed?new HeadTotals(S):null;
                if(typed)q.AddAnnotation(totals);
                var incOut=a["inc"];
                var litOut=a["lit"];
                var savingsOut=a["savings"];
                var expectedOut=a["expected"];
                var lsrOut=a["lsr"];
                var rwOut=a["rw"];
                var weekOutputOut=a["weekOutput"];
                int co=Scalar.Integer(lp["co"]);
                var strata=new int[P];
                var bedWeights=new double[P];
                for(int j=0;j<P;j++)
                {
                    strata[j]=Scalar.Text(lp["strata"][j]) switch {"upper"=>3,"middle"=>2,_=>1};
                    bedWeights[j]=ids[j] switch {"merchants"=>.04,"professionals"=>.04,"proprietors"=>1d/6,"gentry"=>.25,_=>0};
                }
                double[] persons=new double[P];
                int hands=Array.IndexOf(ids,"hands");
                for(int s=0;s<S;s++)
                {
                    int n=Country(s); double beds=0,urbanBeds=0,total=0;
                    for(int j=0;j<P;j++)
                    {
                        int i=s*P+j; var id=ids[j]; var raw=headsIn.At(i);
                        headsOut[i]=Fixed(headsFix,i,raw);
                        if(typed)totals.Values[s]+=headsOut[i];
                        double income=raw>0?incomeIn.At(i)/raw:0;
                        if(hands<0 && j==0) a["wFarm"][s]=income;
                        incOut[i]=Fixed(incomeFix,i,income);
                        savingsOut[i]=4*incOut[i];
                        double lit=litOut[i]=on?literacy.At(i,baseLit.At(s,.3)):baseLit.At(s,.3);
                        double sol=Math.Max(0,Math.Min(99,wealthIn.At(i)+healthIn.At(i)));
                        double count=ages!=null?ageIn.At(i*3+1)*weights.Weight[j]:
                            startIn.At(i*3)+startIn.At(i*3+1)+startIn.At(i*3+2)>0?raw*startIn.At(i*3+1)*weights.Weight[j]:
                            raw*weights.Participation[j]/weights.HouseholdSize;
                        double plots=j==co?count-cottages.At(s):plotIn.At(i);
                        int stratum=strata[j];
                        double shift=(n<0?2:tier[n]) switch {0=>-stratum,1=>-.5*stratum,3=>stratum+.5,4=>2*stratum+1,_=>0};
                        double Unit(double v)=>Math.Max(0,Math.Min(1,v));
                        double target=Math.Min(99,5*stratum+5*Unit(lit)*(1-.75*Unit(count>0?plots/count:0)))+shift;
                        var ratio=lsrFix.At(i,double.NaN); var expected=on?expects.At(i):0;
                        expectedOut[i]=ratio>0?sol/ratio:target;
                        lsrOut[i]=double.IsNaN(ratio)?sol/target:ratio;
                        rwOut[i]=double.IsNaN(ratio)?(expected>0?realIn.At(i)/expected:1):ratio;
                        double people=persons[j]=ageIn.At(i*3)+ageIn.At(i*3+1)+ageIn.At(i*3+2);
                        total+=people;
                        double weight=bedWeights[j];
                        beds+=people*weight;if(id!="gentry")urbanBeds+=people*weight;
                    }
                    double town=0;
                    for(int j=0;j<P;j++) town+=ids[j] switch {
                        "cottagers"=>0,"farmers"=>0,"gentry"=>0,"servants"=>(beds>0?urbanBeds/beds:0)*persons[j],_=>persons[j]};
                    a["city"][s]=total>0?town/total:0;
                    if(hands>=0) a["wFarm"][s]=incOut[s*P+hands];
                    double force=forceIn.At(s);
                    a["jobless"][s]=Fix("jobless",s,force>0?joblessIn.At(s)/force:0);
                    a["famine"][s]=on&&fam.At(s)>0?1:0;
                    a["bread"][s]=Fix("bread",s,-1);
                    a["unrestFix"][s]=Fix("unrest",s);
                    if(n>=0 && !(annual.At(n)>0)) for(int g=0;g<K;g++) weekOutputOut[n]+=made.At(s*K+g)*prices.At(s*K+g);
                }
                for(int n=0;n<N;n++){var y=annual.At(n);if(y>0)weekOutputOut[n]=y/52;}
                foreach(var pair in a)
                    q[pair.Key]=typed && pair.Key is ("heads" or "inc" or "lit" or "expected" or "lsr" or "rw" or "savings")
                        ?world.AddColumn(pair.Value):new JArray(pair.Value);
                return q;
            }
        }
    }
}
