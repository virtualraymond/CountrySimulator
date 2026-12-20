using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePublicFinance
    {
        sealed partial class Week
        {
            readonly NativeWorld w;
            readonly JArray reasons;
            readonly JObject scratch;
            readonly GameTables tables;
            readonly JToken state, f, fl, h, nat, labour, pol;
            readonly int nn, ns, np, co, fm, hands, week;
            readonly GameDate date;
            readonly bool full;
            readonly JArray buildings;
            public Week(NativeWorld world, JArray log, JObject work)
            {
                w=world; reasons=log; scratch=work;
                state=w.State; f=state["fiscal"]; fl=state["flows"]; h=state["households"];
                nat=state["nations"]; labour=state["labour"]; pol=state["politics"];
                week=(int)state["week"]; date=new GameDate(week);
                buildings=(JArray)state["buildings"];
                tables=w.Data.Annotation<GameTables>();
                if(tables==null)
                {
                    string json=w.Data.ToString(Newtonsoft.Json.Formatting.None);
                    tables=new GameTables(json,GameTables.HashText(json));
                    w.Data.AddAnnotation(tables);
                }
                nn=tables["nations"].Count; ns=tables["states"].Count;
                np=w.Column(labour["wp"]).Length;
                int Prof(string id)=>tables.Has("professions")?tables["professions"].IndexOf(id):-1;
                co=Prof("cottagers"); fm=Prof("farmers"); hands=Math.Max(0,Prof("hands"));
                full=tables.Has("methods");
            }
            double V(JToken obj,string key,int index,double fallback=0)
            {
                if(!(obj?[key] is JObject col)) return fallback;
                return Convert.ToDouble(w.Column(col).GetValue(index));
            }
            double[] D(JToken obj,string key,int size=-1)
            {
                var values=obj[key] is JObject marker?w.Column<double>(marker):null;
                if(size>=0 && values?.Length!=size) obj[key]=w.AddColumn(values=new double[size]);
                return values;
            }
            int Nation(int s)=>(int)V(state["states"],"nation",s);
            static bool On(JToken token)=>token!=null && token.Type!=JTokenType.Null && (bool)token;
            static BinaryReader Reader(JObject result)=>new BinaryReader(new MemoryStream(Convert.FromBase64String((string)result["data"])));

            double Free(int s, JToken pop)
            {
                if(!full || co<0) return 0;
                int g=s*np+co, a=g*3;
                var row=tables["professions"][co];
                double workers;
                if(pop!=null) workers=V(pop,"n",a+1)*(double)row["pw"];
                else if(V(h,"startAges",a)+V(h,"startAges",a+1)+V(h,"startAges",a+2)>0)
                    workers=V(h,"heads",g)*V(h,"startAges",a+1)*(double)row["pw"];
                else workers=V(h,"heads",g)*(double)row["part"];
                return Math.Max(0,workers-V(labour,"coOwnS",s)-V(labour,"crewPeas",s));
            }
            public JObject TaxInputs()
            {
                using var stream=new MemoryStream();
                using var writer=new BinaryWriter(stream);
                void Put(params double[] values) { foreach(double value in values) writer.Write(value); }
                int ng=tables["goods"].Count;
                var svc=state["progress"]?["svc"];
                var pop=On(state["pop"]?["on"])?state["pop"]:null;
                for(int n=0;n<nn;n++)
                {
                    Put(V(f,"capital",n),V(nat,"tariffLevel",n),V(f,"stamp",n*2+1),V(pol,"farmTaxMult",n,1),
                        V(state["bureau"],"d",n),V(f,"band",3*n),V(f,"band",3*n+2),V(fl,"payoutBase",n),
                        V(fl,"divHH",n),V(fl,"divPool",n),V(nat,"ownersCash",n),V(nat,"outputYear",n));
                    for(int i=n*5;i<n*5+5;i++) Put(V(f,"on",i),V(f,"onWeek",i),V(f,"rate",i));
                    for(int i=n*ng;i<(n+1)*ng;i++) Put(V(f,"duty",i));
                }
                for(int s=0;s<ns;s++)
                {
                    double wage=V(labour,"wage",s*np+hands);
                    D(f,"wf")[s]=wage;
                    Put(Nation(s),V(f,"tariffState",s),V(svc,"collectCap",s),V(f,"capBonus",s),
                        V(pol,"stateTaxMult",s,1),V(h,"adults",s,V(h,"pop",s)),wage,
                        V(fl,"dutyBase",s),V(fl,"wageBase",s),Free(s,pop),fm>=0?V(h,"employed",s*np+fm):0);
                    for(int g=s*np;g<(s+1)*np;g++)
                        Put(pop!=null?V(pop,"n",3*g+1)+V(pop,"n",3*g+2):V(h,"heads",g),V(fl,"divG",g));
                }
                if(!(svc?["collectCap"] is JObject))
                    foreach(var b in buildings)
                        if((string)b["type"]=="tax_offices" && !On(b["closed"]) && !On(b["mothballed"]))
                            Put((int)b["state"],(double)b["capacity"],(double)b["run"]);
                return new JObject {["data"]=Convert.ToBase64String(stream.ToArray()),["week"]=week,
                    ["np"]=np,["co"]=co,["fm"]=fm,["mint"]=On(state["fin"]?["on"]) && state["continent"]?["bullion"] is JObject};
            }
            void Book(int n,int t,double due,double paid)
            {
                int i=n*6+t;
                D(f,"baseTotal")[i]+=due;
                D(f,"revTotal")[i]+=paid;
                D(fl,"taxWeek")[i]+=paid;
            }
            public void Taxes()
            {
                var result=TaxCollection.Run(TaxInputs(),tables);
                using var input=Reader(result);
                int Int()=>input.ReadInt32();
                double Num()=>input.ReadDouble();
                foreach(string key in new[]{"collect","effRate"})
                {
                    var col=D(f,key);
                    for(int i=0;i<col.Length;i++) col[i]=Num();
                }
                if(h["taxG"] is JObject) Array.Clear(D(h,"taxG"),0,D(h,"taxG").Length);
                var own=D(h,"ownTax",nn);
                Array.Clear(own,0,nn);
                for(int i=0;i<(int)result["assessments"];i++)
                {
                    int s=Int(),n=Nation(s),tax=Int(),p=Int();
                    double due=Num(),amount=Num();
                    object basis=p>=0?(object)p:p==-1?"cash":p==-2?"adults":"wages";
                    double paid=NativeMoney.HhPayOut(w,s,4,n,amount,basis,tax);
                    Book(n,tax,due,paid);
                    double start=V(f,"onWeek",n*5+tax);
                    double ramp=start<0?1:Math.Min(1,.6+(1-.6)*(week-start)/52);
                    double eff=Math.Min(V(f,"collect",s)*V(pol,"stateTaxMult",s,1),ramp);
                    if(tax==1) eff*=V(pol,"farmTaxMult",n,1);
                    double asked=eff*(1-V(state["bureau"],"d",n))*due;
                    D(fl,"taxState",ns)[s]+=Math.Max(0,paid);
                    D(fl,"wasteState",ns)[s]+=Math.Max(0,due-asked);
                    D(fl,"owedState",ns)[s]+=Math.Max(0,asked-paid);
                }
                for(int i=0;i<(int)result["upper"];i++)
                {
                    int n=Int();
                    double due=Num(),pool=Num(),paid=0;
                    for(int j=Int();j>0;j--)
                    {
                        int s=Int(),p=Int();
                        paid+=NativeMoney.HhPayOut(w,s,4,n,Num(),p,4);
                    }
                    if(pool>0) { NativeMoney.Pay(w,3,n,4,n,pool); paid+=pool; own[n]+=pool; }
                    Book(n,4,due,Math.Max(0,paid));
                }
                if(nat["tariffWeek"] is JObject)
                    for(int n=0;n<nn;n++) Book(n,5,V(nat,"tariffWeek",n),V(nat,"tariffWeek",n));
                if((bool)result["mint"])
                {
                    var mint=D(fl,"mintWeek",nn);
                    for(int n=0;n<nn;n++)
                    {
                        double v=Num();
                        if(v<=0) continue;
                        NativeCurrency.MintMoney(w,reasons,scratch,n,v,4,n);
                        mint[n]+=v;
                    }
                }
                if(input.BaseStream.Position!=input.BaseStream.Length) throw new InvalidDataException("Tax packet length");
            }
        }
    }
}
