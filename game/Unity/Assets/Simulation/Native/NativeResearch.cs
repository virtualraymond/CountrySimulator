using System;
using System.Collections.Generic;
using System.IO;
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
        void Apply(JObject result, string key)
        {
            if (Scalar.Text(result[key]) == null) return;
            var bytes = (byte[])result[key];
            if (bytes.Length != Buffer.ByteLength(D(key))) throw new InvalidDataException(key);
            Buffer.BlockCopy(bytes, 0, D(key), 0, bytes.Length);
        }
        int Method(string id)
        {
            if (id == null || !tables.Has("methods")) return -1;
            var alias = tables.Find("methodsteps", id);
            return tables["methods"].IndexOf(Scalar.Text(alias?["group"]) == "alias" ? Scalar.Text(alias["parts"][0]) : id.Split('+')[0]);
        }
        IEnumerable<double> Fill(JToken token)
        {
            if (token is JObject) return NativeWorld.Numbers(w.Column(token));
            return (token as JArray ?? new JArray()).Where(x => x.Type == JTokenType.Float || x.Type == JTokenType.Integer).Select(x => Scalar.Real(x));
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
        void Sources(bool monthly)
        {
            using var stream = new MemoryStream();
            using var write = new BinaryWriter(stream);
            for (int n = 0; n < nn; n++)
            {
                int t = queue[n*4], i = n*nt+t;
                write.Write(D("fund")[n]); write.Write(D("extraUni")[n]); write.Write(Value("nations","patents",n,1));
                write.Write(advanced[n] == 3 ? 5d : 0d); write.Write(Value("schools","size",n));
                write.Write(t); write.Write(D("pool")[n]); write.Write(t >= 0 ? D("cost")[i] : 0); write.Write(t >= 0 ? D("prog")[i] : 0);
            }
            for (int s = 0; s < ns; s++)
            {
                write.Write(owners[s]); write.Write(Value("households","pop",s)); write.Write(D("lit")[s]);
            }
            foreach (var bd in state["buildings"])
            {
                string type = Scalar.Text(bd["type"]);
                if ((type != "university" && type != "research_laboratory") || tables.Find("buildings",type) == null) continue;
                write.Write(owners[Scalar.Integer(bd["state"])]); write.Write(type == "university" ? Method(Scalar.Text(bd["method"])) : -2);
                write.Write(Scalar.Real(bd["capacity"])); write.Write(Scalar.OptionalReal(bd["staffFill"]) ?? 1);
                var fills = Fill(bd["inFill"]).Concat(Fill(bd["runFill"])).ToArray();
                write.Write(fills.Length);
                foreach (double value in fills) write.Write(value);
            }
            var packet = new JObject { ["data"]=stream.ToArray(), ["tech"]=Encode(known),
                ["week"]=Week, ["statWeek"]=Scalar.OptionalInteger(r["statWeek"]) ?? -1, ["weekOfMonth"]=date.WeekOfMonth, ["sourcesOnly"]=monthly };
            using var read = new BinaryReader(new MemoryStream((byte[])Innovation.Run(packet,tables)["data"]));
            if (!monthly) ResetPoints();
            for (int n = 0; n < nn; n++)
            {
                D("rate")[n] = read.ReadDouble();
                for (int j = 0; j < 5; j++) D("src")[n*5+j] = read.ReadDouble();
                if (monthly) continue;
                D("added")[n] = read.ReadDouble(); D("pool")[n] = read.ReadDouble();
                double progress = read.ReadDouble();
                if (queue[n*4] >= 0) D("prog")[n*nt+queue[n*4]] = progress;
            }
        }
        void ResetPoints()
        {
            r["statWeek"] = Week;
            foreach (string key in new[]{"added","paid","sunk"}) Array.Clear(D(key),0,nn);
        }
        void ExperienceAndSources()
        {
            var packet = new JObject { ["states"]=ns, ["nations"]=nn, ["owners"]=new JArray(owners),
                ["exp"]=Encode(D("exp")), ["tech"]=Encode(known), ["principles"]=new JArray(principles) };
            if (state["fin"] is JObject && state["banks"]?["loans"] is JObject loans) packet["loans"]=Encode(w.Column(loans));
            if (state["pop"] is JObject pop && Scalar.OptionalFlag(pop["on"]) == true)
            {
                var h = state["households"];
                var heads = w.Column(h["heads"]);
                packet["lit"]=Encode(D("lit")); packet["heads"]=Encode(heads);
                packet["stride"]=w.Column(h["cash"]).Length/ns;
                if (pop["lit"] is JObject lit && w.Column(lit).Length == heads.Length) packet["groupLit"]=Encode(w.Column(lit));
                else if (h["lit0"] is JObject lit0) packet["lit0"]=Encode(w.Column(lit0));
            }
            using var stream = new MemoryStream();
            using var write = new BinaryWriter(stream);
            foreach (var bd in state["buildings"])
            {
                int type = tables["buildings"].IndexOf(Scalar.Text(bd["type"]));
                if (type < 0) continue;
                string method = Scalar.Text(bd["method"]);
                write.Write(Scalar.Integer(bd["state"])); write.Write(type); write.Write(Method(method));
                write.Write(Scalar.Real(bd["capacity"])); write.Write(method?.Contains("steam") == true);
            }
            packet["buildings"]=stream.ToArray();
            var result = Experience.Run(packet,tables);
            Apply(result,"lit"); Sources(true); Apply(result,"exp");
        }
        void Costs()
        {
            var trade = new double[nn*(nn-1)/2];
            if (state["trade"] is JObject tr && tr["book"] is JObject book)
            {
                var year = w.Column<double>(book["year"]);
                int ng = Scalar.Integer(state["dims"]["nGoods"]);
                for (int n=0; n<nn; n++) for (int m=0; m<n; m++) for (int g=0; g<ng; g++)
                    trade[n*(n-1)/2+m] += year[(n*nn+m)*ng+g] + year[(m*nn+n)*ng+g];
            }
            var policy = new JArray();
            for (int n=0; n<nn; n++) policy.Add(new JArray(Value("nations","patents",n,1),Value("politics","law",n*21+10,-1),
                Value("schools","size",n), advanced[n]>0 ? .05 : 0, advanced[n]>=2 ? -.05 : 0, D("src")[n*5+4]));
            var packet = new JObject { ["week"]=Week, ["trade"]=Encode(trade), ["known"]=Encode(known), ["exp"]=Encode(D("exp")),
                ["first"]=Encode(w.Column(r["first"])), ["firstWeek"]=Encode(w.Column(r["firstWeek"])), ["policy"]=policy,
                ["owners"]=Encode(owners), ["pop"]=Encode(w.Column(state["households"]["pop"])), ["lit"]=Encode(D("lit")) };
            if (state["diplo"] is JObject d && d["pact"] is JObject pact)
            {
                var source=w.Column(pact);
                var codes=new byte[source.Length];
                for(int i=0;i<codes.Length;i++)codes[i]=unchecked((byte)NativeWorld.IntegerAt(source,i));
                packet["pact"]=Encode(codes);
            }
            var result = ResearchCosts.Run(packet,tables);
            Apply(result,"cost"); Apply(result,"spread");
        }

        string Nation(int n) => Scalar.Text(tables["nations"][n]["id"]);
        string Tech(int t) => Scalar.Text(tables["techs"][t]["id"]);
        void Alert(object a)
        {
            var row = new JObject { ["week"]=Week }; row.Merge(JObject.FromObject(a));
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
            Alert(new { kind="tech", nation=Nation(n), tech=Tech(t), how });
        }
        void Reason(int n, int t, string act, double? amount = null, JArray because = null)
        {
            var row = JObject.FromObject(new { week=Week, kind="research", actor=new { type="nation", id=Nation(n) }, act,
                target=new { type="tech", id=Tech(t) } });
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
        void Spend(int credit)
        {
            var packet = new JObject { ["credit"]=credit, ["width"]=4, ["known"]=Encode(known) };
            foreach (var key in new[]{"auto","queue","cost","prog","pool","rate","added","paid"}) packet[key]=Encode(w.Column(r[key]));
            var result = ResearchPoints.Spend(packet,tables);
            using var read = new BinaryReader(new MemoryStream((byte[])result["edits"]));
            var idle = w.Column<byte>(r["idle"]);
            for (int n=0; n<nn; n++)
            {
                int head = n*4;
                D("added")[n] = read.ReadDouble(); D("pool")[n] = 0;
                while (true)
                {
                    byte op = read.ReadByte();
                    if (op == 5 || op == 6)
                    {
                        D("pool")[n] = read.ReadDouble();
                        if (op == 5 && idle[n] == 0) { idle[n]=1; Alert(new { kind="research-idle",nation=Nation(n) }); }
                        break;
                    }
                    if (op == 0) queue[head]=(short)read.ReadInt32();
                    else idle[n]=0;
                    int t = queue[head], i = n*nt+t;
                    if (op == 4) { D("prog")[i]=read.ReadDouble(); break; }
                    if (op == 0) { Reason(n,t,"pick",D("cost")[i]); continue; }
                    if (op == 3)
                    {
                        D("prog")[i]=0; D("paid")[n]=read.ReadDouble();
                        Learn(n,t,"research");
                        var factors = new[] { new { factor="experience", value=.35*D("exp")[i] },
                            new { factor="spread", value=D("spread")[i] }, new { factor="ahead of time", value=Ahead(n,t) } };
                        Reason(n,t,"learn",D("cost")[i],JArray.FromObject(factors.OrderByDescending(f=>f.value)));
                    }
                    else if (op == 1 || op == 2)
                        Reason(n,t,"drop",null,new JArray(JObject.FromObject(new { factor=op==1?"known":"needs",value=1 })));
                    else throw new InvalidDataException("Research spending edit");
                    Array.Copy(queue,head+1,queue,head,3); queue[head+3]=-1;
                }
            }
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
                        Alert(new { kind="command-rejected",command="buyLicence",nation=Nation(n),code=Scalar.Text(decision["error"]) });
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
                    licences.Add(JObject.FromObject(new {tech=t,buyer=n,seller=m,mode,week=Week,until=Scalar.Integer(decision["until"])}));
                    Reason(n,t,"licence",amount,new JArray(JObject.FromObject(new {factor="seller",value=m}),JObject.FromObject(new {factor="mode",value=mode})));
                }
            }
            Array.Clear(D("royaltyMonth"),0,nn);
            if (!tables.Has("methods") || !licences.Any(l=>Scalar.Text(l["mode"])=="royalty" && Scalar.Integer(l["until"])>Week)) return;
            var buildings = new JArray();
            int b = -1;
            foreach (var bd in state["buildings"])
            {
                b++;
                int index = Method(Scalar.Text(bd["method"]));
                if (index < 0 || !(tables["methods"][index]["needs"] is JArray needs)) continue;
                var ids = new JArray(needs.Select(id=>tables["techs"].IndexOf(Scalar.Text(id))).Where(t=>t>=0));
                if (ids.Count > 0) buildings.Add(new JArray(b,owners[Scalar.Integer(bd["state"])],WeeklyAccount.Read(bd["acct"],WeeklyAccount.Field.Revenue),bd["cash"],ids));
            }
            var royalties = Licences.Royalties(new JObject { ["weeks"]=date.Month%3==2 ? 5 : 4,
                ["week"]=Week, ["licences"]=licences, ["buildings"]=buildings });
            foreach (var p in royalties["payments"])
            {
                NativeTrade.PayAcross(w,reasons,scratch,1,Scalar.Integer(p[0]),4,Scalar.Integer(p[2]),Scalar.Real(p[3]));
                D("royaltyMonth")[Scalar.Integer(p[1])]+=Scalar.Real(p[3]);
            }
        }
        void Month()
        {
            var old = (byte[])known.Clone();
            int credit = Scalar.Integer(ResearchPoints.Begin(new JObject { ["week"]=Week, ["statWeek"]=r["statWeek"], ["weekOfMonth"]=date.WeekOfMonth })["credit"]);
            ResetPoints();
            SettleLicences();
            ExperienceAndSources();
            Costs();
            Spend(credit);
            Costs();
            if (!tables.Has("methods")) return;
            for (int n=0; n<nn; n++)
            {
                var learned = Enumerable.Range(0,nt).Where(t=>old[n*nt+t]==0 && known[n*nt+t]==1).Select(Tech).ToArray();
                if (learned.Length>0) Upgrade(n,learned);
            }
        }
    }
}
