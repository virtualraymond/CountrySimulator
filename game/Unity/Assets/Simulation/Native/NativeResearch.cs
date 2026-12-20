using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeResearch
    {
        readonly NativeWorld w;
        readonly GameTables tables;
        readonly JObject state, r, scratch;
        readonly JArray reasons;
        readonly int nn, nt, ns;
        readonly GameDate date;
        readonly byte[] known;
        readonly int[] owners;
        readonly short[] queue;
        readonly JObject[] principles;
        readonly int[] advanced;
        int Week => date.Week;

        NativeResearch(NativeWorld world, JArray log, JObject work)
        {
            w = world; state = w.State; r = (JObject)state["research"];
            reasons = log; scratch = work;
            tables = NativeData.Tables(w.Data);
            date = new GameDate(Scalar.Integer(state["week"]));
            nn = tables["nations"].Count; nt = tables["techs"].Count; ns = tables["states"].Count;
            known = w.Column<byte>(state["nations"]["tech"]);
            queue = w.Column<short>(r["queue"]);
            owners = NativeWorld.Integers(w.Column(state["states"]["nation"]));
            principles = new JObject[nn]; advanced = new int[nn];
            if (state["diplo"] is JObject d && d["blocs"] is JArray blocs && d["union"] is JObject union)
            {
                var leaders = w.Column(union);
                for (int n = 0; n < nn; n++)
                {
                    int leader = NativeWorld.IntegerAt(leaders, n);
                    if (leader < 0) continue;
                    principles[n] = (JObject)blocs.FirstOrDefault(b => Scalar.Integer(b["leader"]) == leader)?["principles"];
                    advanced[n] = Scalar.OptionalInteger(principles[n]?["advanced_research"]) ?? 0;
                }
            }
        }

        double[] D(string key) => w.Column<double>(r[key]);
        double Value(string section, string key, int i, double other = 0)
        {
            if (!(state[section] is JObject obj)) return other;
            if (obj[key] is JObject marker) return NativeWorld.NumberAt(w.Column(marker), i);
            return obj[key] is JArray list && i<list.Count ? Scalar.OptionalReal(list[i]) ?? other : other;
        }
        static byte[] Encode(Array values)
        {
            var bytes = new byte[Buffer.ByteLength(values)];
            Buffer.BlockCopy(values, 0, bytes, 0, bytes.Length);
            return bytes;
        }
        // Resolve a composite or alias once per monthly pass, including settlement and experience.
        Dictionary<string,int> resolvedMethods;
        int Method(string id)
        {
            if (id == null || !tables.Has("methods")) return -1;
            if(resolvedMethods!=null && resolvedMethods.TryGetValue(id,out int cached))return cached;
            var alias = tables.Find("methodsteps", id);
            int separator=id.IndexOf('+');
            int result=tables["methods"].IndexOf(Scalar.Text(alias?["group"])=="alias" ?
                Scalar.Text(alias["parts"][0]) : separator<0 ? id : id.Substring(0,separator));
            if(resolvedMethods!=null)resolvedMethods[id]=result;
            return result;
        }
        public static void Weekly(NativeWorld w, JArray reasons, JObject scratch)
        {
            if (w.State["research"] is JObject && !new GameDate(Scalar.Integer(w.State["week"])).MonthEnd)
                new NativeResearch(w, reasons, scratch).Sources(false);
        }
        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            if (w.State["research"] is JObject) new NativeResearch(w, reasons, scratch).Month();
        }
        void Sources(bool monthly,List<Experience.Plant> plants=null)
        {
            var countries=new Innovation.Nation[nn];
            int weeks=Math.Min(date.WeekOfMonth+1,Math.Max(0,Week-(Scalar.OptionalInteger(r["statWeek"])??-1)));
            var funds=D("fund");var extras=D("extraUni");var pool=D("pool");
            var costs=D("cost");var progress=D("prog");var lit=D("lit");
            for(int n=0;n<nn;n++)
            {
                int tech=queue[n*4],i=n*nt+tech;
                countries[n].Set(funds[n],extras[n],Value("nations","patents",n,1),advanced[n]==3?5:0,
                    Value("schools","size",n),tech,pool[n],tech>=0?costs[i]:0,tech>=0?progress[i]:0);
            }
            var population=new NativeWorld.NumericColumn(w,state["households"]?["pop"]);
            for(int s=0;s<ns;s++)
            {
                int n=owners[s];
                if((uint)n>=(uint)nn)continue;
                double people=population.At(s)*1000;
                countries[n].Literate+=people*lit[s];
                countries[n].People+=people;
            }
            foreach(var bd in state["buildings"])
            {
                string type=BuildingMetrics.KindOf(bd);
                if (monthly)
                {
                    int index=tables["buildings"].IndexOf(type);
                    if(index<0)continue;
                    string method=Scalar.Text(bd["method"]);
                    plants.Add(new Experience.Plant { State=BuildingMetrics.StateOf(bd),Type=index,Method=Method(method),
                        Size=Scalar.Real(bd["capacity"]),Powered=method?.Contains("steam")==true });
                }
                if((type!="university" && type!="research_laboratory") || tables.Find("buildings",type)==null)continue;
                int n=owners[BuildingMetrics.StateOf(bd)];
                if((uint)n>=(uint)nn)continue;
                double minimum=NativePublicServices.Minimum(w,bd["inFill"],1);
                minimum=NativePublicServices.Minimum(w,bd["runFill"],minimum);
                countries[n].Facility(tables,type=="university"?Method(Scalar.Text(bd["method"])):-2,
                    Scalar.Real(bd["capacity"])*(BuildingMetrics.Read(bd,BuildingMetrics.Field.StaffFill)??1),minimum);
            }
            Innovation.Calculate(tables,known,countries,weeks,monthly);
            if(!monthly)ResetPoints();
            var rates=D("rate");var src=D("src");var added=monthly?null:D("added");
            for(int n=0;n<nn;n++)
            {
                ref var a=ref countries[n];
                int j=n*5;
                rates[n]=a.Rate;
                src[j]=50;src[j+1]=a.Uni;src[j+2]=a.Lab;src[j+3]=a.Premium;src[j+4]=a.Adjustment;
                if(monthly)continue;
                added[n]=a.Earned;pool[n]=a.Pool;
                if(a.Project>=0)progress[n*nt+a.Project]=a.Progress;
            }
        }
        void ResetPoints()
        {
            r["statWeek"] = Week;
            foreach (string key in new[]{"added","paid","sunk"}) Array.Clear(D(key),0,nn);
        }
        void ExperienceAndSources()
        {
            var rules=Experience.For(tables);
            if(state["pop"] is JObject pop && Scalar.OptionalFlag(pop["on"])==true)
            {
                var h=state["households"];
                var heads=w.Column<double>(h["heads"]);
                var group=pop["lit"] is JObject lit && w.Column(lit).Length==heads.Length?w.Column<double>(lit):null;
                var initial=group==null && h["lit0"] is JObject lit0?w.Column<double>(lit0):null;
                rules.Literacy(ns,w.Column(h["cash"]).Length/ns,D("lit"),heads,group,initial);
            }
            var buffers=w.ExperienceBuffers??new Experience.Workspace();
            var plants=buffers.Plants;
            plants.Clear();
            int count=((JArray)state["buildings"]).Count;
            if(plants.Capacity==0)plants.Capacity=count;
            var loans=state["fin"] is JObject && state["banks"]?["loans"] is JObject marker?w.Column<double>(marker):null;
            Sources(true,plants);
            rules.Update(ns,nn,owners,known,loans,principles,plants,D("exp"),buffers);
        }
        void ReviewCosts(int credit)
        {
            var trade = new double[nn*(nn-1)/2];
            if (state["trade"] is JObject tr && tr["book"] is JObject book)
            {
                var year = w.Column<double>(book["year"]);
                int ng = Scalar.Integer(state["dims"]["nGoods"]);
                for (int n=0; n<nn; n++) for (int m=0; m<n; m++) for (int g=0; g<ng; g++)
                    trade[n*(n-1)/2+m] += year[(n*nn+m)*ng+g] + year[(m*nn+n)*ng+g];
            }
            var policy=new ResearchCosts.Policy[nn];
            var src=D("src");
            for(int n=0;n<nn;n++)policy[n]=new ResearchCosts.Policy(
                Convert.ToInt32(Value("nations","patents",n,1)),Convert.ToInt32(Value("politics","law",n*21+10,-1)),
                Value("schools","size",n),advanced[n]>0?.05:0,advanced[n]>=2?-.05:0,src[n*5+4]);
            byte[] codes=null;
            if(state["diplo"] is JObject d && d["pact"] is JObject pact)
            {
                var source=w.Column(pact);
                codes=new byte[source.Length];
                for(int i=0;i<codes.Length;i++)codes[i]=unchecked((byte)NativeWorld.IntegerAt(source,i));
            }
            var calculator=ResearchCosts.For(tables);
            var links=calculator.Links(trade,codes);
            var literacy=calculator.Literacy(w.Column<double>(state["households"]["pop"]),D("lit"),owners);
            // Spending can change discoveries, but never trade links or literacy.
            void Reprice()=>calculator.Calculate(Week,links,D("exp"),w.Column<short>(r["first"]),
                w.Column<int>(r["firstWeek"]),known,literacy,policy,D("cost"),D("spread"));
            Reprice();
            if (Spend(credit)) Reprice();
        }

        string Nation(int n) => Scalar.Text(tables["nations"][n]["id"]);
        string Tech(int t) => Scalar.Text(tables["techs"][t]["id"]);
        void Alert(JObject a)
        {
            var row = new JObject { ["week"]=Week }; row.Merge(a);
            ((JArray)state["alerts"]).Add(row);
        }
        void Learn(int n, int t, string how)
        {
            known[n*nt+t] = 1;
            var first = w.Column<short>(r["first"]);
            if (how == "research" && first[t] < 0)
            {
                first[t] = (short)n; w.Column<int>(r["firstWeek"])[t] = Week;
            }
            Alert(new JObject { ["kind"]="tech", ["nation"]=Nation(n), ["tech"]=Tech(t), ["how"]=how });
        }
        void Reason(int n, int t, string act, double? amount = null, JArray because = null)
        {
            var row = new JObject { ["week"]=Week, ["kind"]="research", ["actor"]=new JObject { ["type"]="nation",
                ["id"]=Nation(n) }, ["act"]=act, ["target"]=new JObject { ["type"]="tech", ["id"]=Tech(t) } };
            if (amount.HasValue) row["amount"]=amount.Value;
            if (because != null) row["because"]=because;
            reasons.Add(row);
        }
        static int Era(JToken row) => Scalar.Text(row["tier"]) switch {
            "I" or "II" or "III" => 2, "IV" or "V" => 3, "VI" => 4, _ => 0 };
        double Ahead(int n, int t)
        {
            var techs = tables["techs"];
            int e = Era(techs[t]), sum = 0;
            int Branch(int i) => Scalar.Text(techs[i]["branch"]) switch { "T"=>1, "S"=>2, _=>0 };
            for (int u=0; u<nt; u++)
            {
                int era = Era(techs[u]);
                if (era > 0 && era < e && Branch(u)==Branch(t) && known[n*nt+u]!=1) sum += e-era;
            }
            double size = Value("schools","size",n);
            return .25*sum*(1+(advanced[n]>=2 && size>0 ? -.05*Math.Max(1,Math.Min(5,size)) : 0));
        }
        bool Spend(int credit)
        {
            bool discovered=false;
            var idle=w.Column<byte>(r["idle"]);
            var added=D("added");var pool=D("pool");var progress=D("prog");var cost=D("cost");
            ResearchPoints.Spend(tables["techs"],4,credit,known,w.Column<byte>(r["auto"]),queue,
                cost,progress,pool,D("rate"),added,D("paid"),(n,op,t,value)=>
            {
                if(op==ResearchPoints.Edit.Added){added[n]=value;pool[n]=0;return;}
                if(op==ResearchPoints.Edit.Idle || op==ResearchPoints.Edit.Pool)
                {
                    pool[n]=value;
                    if(op==ResearchPoints.Edit.Idle && idle[n]==0)
                    {
                        idle[n]=1;
                        Alert(new JObject { ["kind"]="research-idle", ["nation"]=Nation(n) });
                    }
                    return;
                }
                int i=n*nt+t;
                if(op==ResearchPoints.Edit.Pick)
                {
                    queue[n*4]=(short)t;
                    Reason(n,t,"pick",cost[i]);
                    return;
                }
                idle[n]=0;
                if(op==ResearchPoints.Edit.Progress){progress[i]=value;return;}
                if(op==ResearchPoints.Edit.Learn)
                {
                    Learn(n,t,"research");
                    discovered=true;
                    var factors = new[] { new { factor="experience", value=.35*D("exp")[i] },
                        new { factor="spread", value=D("spread")[i] }, new { factor="ahead of time", value=Ahead(n,t) } };
                    Reason(n,t,"learn",cost[i],new JArray(factors.OrderByDescending(f=>f.value).Select(f=>new JObject { ["factor"]=f.factor,["value"]=f.value })));
                }
                else Reason(n,t,"drop",null,new JArray(new JObject {
                    ["factor"]=op==ResearchPoints.Edit.DropKnown?"known":"needs",["value"]=1 }));
            });
            return discovered;
        }

        void SettleLicences()
        {
            var orders = (JArray)r["orders"]; var licences = (JArray)r["licences"];
            if (orders.Count > 0)
            {
                r["orders"]=new JArray();
                var packet = new JObject { ["week"]=Week, ["orders"]=orders, ["tech"]=Encode(known),
                    ["base"]=new JArray(tables.Rows("techs").Select(row=>Era(row) switch { 2=>10000, 3=>12500, 4=>15000, _=>0 })) };
                foreach (string key in new[]{"treasury","par","patents","sells"})
                    packet[key=="treasury"?"cash":key]=new JArray(Enumerable.Range(0,nn).Select(n=>Value(key=="sells"?"research":"nations",key,n,1)));
                foreach (var decision in Licences.Orders(packet,tables)["decisions"])
                {
                    var order = orders[Scalar.Integer(decision["i"])];
                    int n=Scalar.Integer(order["nation"]), m=Scalar.Integer(order["seller"]), t=Scalar.Integer(order["tech"]);
                    string mode = Scalar.Text(order["mode"]);
                    if (decision["error"] != null)
                    {
                        Alert(new JObject { ["kind"]="command-rejected", ["command"]="buyLicence", ["nation"]=Nation(n),
                            ["code"]=Scalar.Text(decision["error"]) });
                        continue;
                    }
                    double amount=Scalar.Real(decision["amount"]);
                    if (mode=="sum")
                    {
                        NativeTrade.PayAcross(w,reasons,scratch,4,n,4,m,amount);
                        if (state["fiscal"] is JObject fiscal && amount>0)
                        {
                            int line=n*18+16;
                            w.Column<double>(state["flows"]["spendWeek"])[line]+=amount;
                            w.Column<double>(fiscal["spendTotal"])[line]+=amount;
                            w.Column<double>(fiscal["spendMonth"])[n]+=amount;
                        }
                    }
                    D("sunk")[n]+=D("prog")[n*nt+t]; D("prog")[n*nt+t]=0;
                    Learn(n,t,"licence");
                    licences.Add(new JObject { ["tech"]=t, ["buyer"]=n, ["seller"]=m, ["mode"]=mode, ["week"]=Week,
                        ["until"]=Scalar.Integer(decision["until"]) });
                    Reason(n,t,"licence",amount,new JArray(new JObject { ["factor"]="seller",
                        ["value"]=m },new JObject { ["factor"]="mode", ["value"]=mode }));
                }
            }
            Array.Clear(D("royaltyMonth"),0,nn);
            if (!tables.Has("methods") || !licences.Any(l=>Scalar.Text(l["mode"])=="royalty" && Scalar.Integer(l["until"])>Week)) return;
            var payments=new List<(int building,int buyer,int seller,double amount)>();
            var active=new List<(int buyer,int tech,int seller)>();
            foreach(var l in licences)
                if((string)l["mode"]=="royalty" && Week<(int)l["until"])
                    active.Add(((int)l["buyer"],(int)l["tech"],(int)l["seller"]));
            int weeks=date.Month%3==2 ? 5 : 4;
            var buildings=(JArray)state["buildings"];
            // A single licence needs neither a lookup nor a history of prior deductions.
            var matches=active.Count>1?new Dictionary<(int buyer,int tech),List<int>>():null;
            if(matches!=null)
                foreach(var l in active)matches[(l.buyer,l.tech)]=new List<int>();
            var ledger=matches==null?null:new (double due,double cash)[buildings.Count];
            for(int b=0;b<buildings.Count;b++)
            {
                var bd=buildings[b];
                int buyer=owners[BuildingMetrics.StateOf(bd)];
                if(matches==null && buyer!=active[0].buyer)continue;
                int index=Method(Scalar.Text(bd["method"]));
                if(index<0 || !(tables["methods"][index]["needs"] is JArray needs))continue;
                bool matched=false;
                foreach(var id in needs)
                {
                    int tech=tables["techs"].IndexOf(Scalar.Text(id));
                    if(tech<0)continue;
                    if(matches==null)
                    {
                        if(tech!=active[0].tech)continue;
                        matched=true;
                        break;
                    }
                    if(!matches.TryGetValue((buyer,tech),out var rows))continue;
                    if(rows.Count==0 || rows[rows.Count-1]!=b)rows.Add(b);
                    matched=true;
                }
                if(!matched)continue;
                double due=.01*WeeklyAccount.Read(bd["acct"],WeeklyAccount.Field.Revenue)*weeks;
                double cash=(double)bd["cash"];
                if(ledger!=null)ledger[b]=(due,cash);
                else
                {
                    double amount=Math.Min(due,Math.Max(0,cash));
                    if(amount>0)payments.Add((b,buyer,active[0].seller,amount));
                }
            }
            // Overlapping contracts consume one shared balance in licence order.
            if(matches!=null)
                foreach(var l in active)
                    foreach(int b in matches[(l.buyer,l.tech)])
                    {
                        ref var row=ref ledger[b];
                        double amount=Math.Min(row.due,Math.Max(0,row.cash));
                        if(!(amount>0))continue;
                        row.cash-=amount;
                        payments.Add((b,l.buyer,l.seller,amount));
                    }
            foreach(var payment in payments)
            {
                NativeTrade.PayAcross(w,reasons,scratch,1,payment.building,4,payment.seller,payment.amount);
                D("royaltyMonth")[payment.buyer]+=payment.amount;
            }
        }
        void Month()
        {
            var old = (byte[])known.Clone();
            int credit = Scalar.Integer(ResearchPoints.Begin(new JObject { ["week"]=Week, ["statWeek"]=r["statWeek"],
                ["weekOfMonth"]=date.WeekOfMonth })["credit"]);
            ResetPoints();
            resolvedMethods=new Dictionary<string,int>(StringComparer.Ordinal);
            SettleLicences();
            ExperienceAndSources();
            ReviewCosts(credit);
            if (!tables.Has("methods")) return;
            List<int>[] byNation=null;
            for (int n=0; n<nn; n++)
            {
                var learned = Enumerable.Range(0,nt).Where(t=>old[n*nt+t]==0 && known[n*nt+t]==1).Select(Tech).ToArray();
                if(learned.Length==0)continue;
                if(byNation==null)
                {
                    // SwitchNow changes methods and staffing, never ownership or building indices.
                    byNation=new List<int>[nn];
                    int index=0;
                    foreach(var building in state["buildings"])
                    {
                        int owner=owners[Scalar.Integer(building["state"])];
                        if((uint)owner<(uint)nn)(byNation[owner]??=new List<int>()).Add(index);
                        index++;
                    }
                }
                if(byNation[n]!=null)Upgrade(n,learned,byNation[n]);
            }
        }
    }
}
