using System;
using System.Linq;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeDiplomacy
    {
        readonly NativeWorld w;
        readonly GameTables tables;
        readonly JObject state, d, nations, politics, scratch;
        readonly JArray reasons;
        readonly int N,G,week,player;
        readonly double[] year;

        internal NativeDiplomacy(NativeWorld world, JArray log=null, JObject context=null, GameTables data=null)
        {
            w=world; state=w.State; reasons=log; scratch=context;
            tables=data ?? Tables(w);
            d=(JObject)state["diplo"]; nations=(JObject)state["nations"]; politics=state["politics"] as JObject;
            N=Scalar.Integer(state["dims"]["nNations"]); G=Scalar.Integer(state["dims"]["nGoods"]);
            week=Scalar.Integer(state["week"]); player=Scalar.OptionalInteger(state["setup"]?["player"]) ?? -1;
            if(state["trade"]?["book"]?["year"] is JObject y) year=w.Column<double>(y);
        }

        static GameTables Tables(NativeWorld w) => NativeData.Tables(w.Data);

        double Read(JToken marker,int i,double fallback=0) => marker is JObject ?
            NativeWorld.NumberAt(w.Column(marker), i) : marker is JArray a ? Scalar.Real(a[i]) : fallback;
        double D(string key,int i) => Read(d[key],i);
        void Set(string key,int i,double value)
        {
            var a=w.Column(d[key]);
            NativeWorld.SetNumber(a, i, value);
        }
        string Id(int n) => Scalar.Text(tables["nations"][n]["id"]);
        JObject Nation(int n) => new JObject{["type"]="nation",["id"]=Id(n)};
        static JObject Factor(string key,JToken value) => new JObject{["factor"]=key,["value"]=value};
        void Alert(JObject alert)
        {
            var row=new JObject{["week"]=week};
            row.Merge(alert);
            ((JArray)state["alerts"]).Add(row);
        }
        void Reason(int a,string act,int b,double amount,params JObject[] why)
        {
            var r=new JObject{["week"]=week,["kind"]="diplo",["actor"]=Nation(a),["act"]=act,
                ["target"]=Nation(b),["amount"]=amount};
            if(why.Length>0) r["because"]=new JArray(why);
            reasons.Add(r);
        }
        void Memory(int a,int b,double value,int fade,string code) =>
            ((JArray)d["memory"]).Add(new JObject{["a"]=a,["b"]=b,["value"]=value,["start"]=week,["fade"]=fade,["code"]=code});

        static bool Pair(JToken x,int a,int b,string left="a",string right="b") =>
            (Scalar.Integer(x[left])==a && Scalar.Integer(x[right])==b) || (Scalar.Integer(x[left])==b && Scalar.Integer(x[right])==a);
        bool Embargo(int a,int b) => (state["trade"]?["overrides"] as JArray ?? new JArray()).Any(o=>
            Scalar.Text(o["kind"])=="embargo" && Scalar.Integer(o["until"])>week &&
            (Scalar.Text(o["nation"])==Id(a) && Scalar.Text(o["target"])==Id(b) ||
             Scalar.Text(o["nation"])==Id(b) && Scalar.Text(o["target"])==Id(a)));
        double Book(int a,int b,int g) => year?[(a*N+b)*G+g] ?? 0;
        double Mutual(int a,int b)
        {
            double t=0;
            for(int g=0;g<G;g++) t+=Book(a,b,g)+Book(b,a,g);
            return t;
        }
        double Share(int a,int b)
        {
            double total=0,ab=0;
            for(int m=0;m<N;m++) if(m!=a)
            {
                double t=Mutual(a,m);
                total+=t;
                if(m==b) ab=t;
            }
            return total>0?ab/total:0;
        }

        public static double GoodwillOf(NativeWorld w,int a,int b)
        {
            int n=Scalar.Integer(w.State["dims"]["nNations"]);
            if(!(w.State["diplo"]?["goodwill"] is JObject col)) return 0;
            var v=w.Column<double>(col);
            return v[a*n+b]+v[b*n+a];
        }
        public static double EmbassyCost(NativeWorld w,int n) =>
            w.State["politics"]?["weekOutput"] is JObject m ? .0015*w.Column<double>(m)[n] : 0;
        public static double GdpGold(NativeWorld w,int n) =>
            (w.State["nations"]["outputYear"] is JObject y ? w.Column<double>(y)[n] : 0) *
            (w.State["nations"]["par"] is JObject p ? w.Column<double>(p)[n] : 1);

        static readonly JObject Thresholds=new JObject{["treaty"]=20,["pact"]=40,["guarantee"]=40,["alliance"]=60};
        bool AtLimit(int n)
        {
            var agreements=new NativeWorld.NumericColumn(w,d["agree"]);
            int used=0;
            for(int m=0;m<N;m++)if(m!=n && agreements.At(n*N+m)>0)used++;
            if(used<3)return false;
            int techs=tables.Has("techs")?tables["techs"].Count:0,admin=0;
            var known=new NativeWorld.NumericColumn(w,nations["tech"]);
            for(int k=0;k<techs;k++)
                if(known.At(n*techs+k)==1 && Scalar.Text(tables["techs"][k]["id"]).StartsWith("S-AD",StringComparison.Ordinal))admin++;
            return DiplomaticOrders.AtLimit(used,admin,3);
        }

        internal string ProposalError(int a,int b,string kind)
        {
            if(a<0)return "unknown_nation";
            if(politics==null)return "politics";
            if(b<0 || a==b || kind==null || Thresholds[kind]==null)return "bad_args";
            int i=a*N+b;
            string code=DiplomaticOrders.Proposal(kind,(int)D("agree",i),(int)D("ally",i),D("rel",i),
                Scalar.Real(Thresholds[kind]),out bool needsSlot);
            return needsSlot && (AtLimit(a)||AtLimit(b))?"limit":code;
        }

        internal string EmbassyError(int a,int b)
        {
            if(a<0)return "unknown_nation";
            if(politics==null)return "politics";
            if(b<0)return "bad_args";
            int i=a*N+b;
            return DiplomaticOrders.Embassy(tables,a,b,D("embassy",i)!=0,D("rel",i),50,
                GoodwillOf(w,a,b),50,d["wars"].Any(x=>Pair(x,a,b)),Embargo(a,b));
        }

        JObject Validate(string kind,int a,int b,JToken agreement=null,JToken good=null)
        {
            if(kind=="proposeAgreement" || kind=="improveRelations")
            {
                bool propose=kind=="proposeAgreement";
                string code=propose?ProposalError(a,b,agreement?.Type==JTokenType.String?Scalar.Text(agreement):null):EmbassyError(a,b);
                if(code!=null)return new JObject { ["alert"]=new JObject { ["kind"]="command-rejected",["command"]=kind,["code"]=code } };
                return new JObject { ["act"]=propose?"propose":"open",["a"]=a,["b"]=b };
            }
            var p=new JObject{["kind"]=kind,["nation"]=a>=0?Id(a):null,["partner"]=b>=0?Id(b):null,
                ["politics"]=politics!=null,["agreement"]=agreement};
            if(a>=0 && b>=0 && politics!=null)
            {
                int i=a*N+b;
                p["relation"]=D("rel",i);
                p["war"]=d["wars"].Any(x=>Pair(x,a,b));
                p["good"]=good;
                if(kind=="retaliate") p["imports"]=new JArray(Enumerable.Range(0,G).Select(g=>Book(a,b,g)));
                p["human"]=player==b; p["truce"]=-40;
                p["embassy"]=D("embassy",i)!=0; p["end"]=50; p["maximum"]=50;
                p["goodwill"]=GoodwillOf(w,a,b); p["embargo"]=Embargo(a,b);
                p["agreed"]=D("agree",i); p["ally"]=D("ally",i); p["reverse"]=D("ally",b*N+a);
            }
            return DiplomaticOrders.Run(p,tables);
        }
        public static string CheckPropose(NativeWorld w,int a,int b,string kind) =>
            new NativeDiplomacy(w).ProposalError(a,b,kind);
        public static string CheckEmbassy(NativeWorld w,int a,int b) =>
            new NativeDiplomacy(w).EmbassyError(a,b);

        internal void Order(JObject cmd)
        {
            string kind=Scalar.Text(cmd["kind"]);
            var args=cmd["args"] as JObject ?? new JObject();
            int Index(JToken v)=>v?.Type==JTokenType.String?tables["nations"].IndexOf(Scalar.Text(v)):-1;
            int a=Index(cmd["nation"]),b=Index(args[kind=="truce"||kind=="retaliate"?"with":"to"]);
            var r=Validate(kind,a,b,args["kind"],args["good"]);
            if(r["alert"] is JObject alert){Alert(alert);return;}
            a=Scalar.Integer(r["a"]); b=Scalar.Integer(r["b"]);
            int i=a*N+b;
            switch(Scalar.Text(r["act"]))
            {
                case "open":
                    Set("embassy",i,1); Set("embassyFrom",i,week);
                    Reason(a,"embassy",b,EmbassyCost(w,a),Factor("relations",D("rel",i)),Factor("goodwill",GoodwillOf(w,a,b)));
                    break;
                case "recall": EndEmbassy(a,b,"recalled"); break;
                case "propose": Propose(a,b,Scalar.Text(args["kind"])); break;
                case "cancel": Agreement(a,b,Scalar.Text(args["kind"]),"cancel"); break;
                case "retaliate": Retaliate(a,b,Scalar.Integer(r["good"])); break;
                case "truce":
                    d["warPts"]=new JArray(d["warPts"].Where(x=>!Pair(x,a,b,"importer","exporter")));
                    d["wars"]=new JArray(d["wars"].Where(x=>!Pair(x,a,b)));
                    Reason(a,"truce",b,0); break;
            }
        }
        void EndEmbassy(int a,int b,string why)
        {
            int i=a*N+b;
            if(D("embassy",i)==0) return;
            Set("embassy",i,0);
            Reason(a,"embassy_end",b,GoodwillOf(w,a,b),Factor(why,1),Factor("relations",D("rel",i)));
            if(player==a) Alert(new JObject{["kind"]="embassy-ended",["nation"]=Id(a),["with"]=Id(b),["why"]=why});
        }
        void Agreement(int a,int b,string kind,string act)
        {
            bool sign=act=="sign";
            int i=a*N+b,j=b*N+a;
            int level=kind=="treaty"?1:kind=="pact"?2:kind=="guarantee"?4:5;
            if(level<=2)
            {
                Set("agree",i,sign?level:0); Set("agree",j,sign?level:0);
                Set("pact",i,sign?1:0); Set("pact",j,sign?1:0);
            }
            else if(level==4) Set("ally",i,sign?Math.Max(1,D("ally",i)):0);
            else {Set("ally",i,sign?2:0); Set("ally",j,sign?2:0);}
            if(sign) Alert(new JObject{["kind"]="agreement",["nation"]=Id(a),["with"]=Id(b),["agreement"]=kind});
            else Memory(a,b,-10,104,act);
            Reason(a,act,b,sign?level:0,Factor("relations",D("rel",i)),Factor("trade_share",Share(a,b)));
        }
        void Retaliate(int b,int a,int g=-1)
        {
            if(g<0)
            {
                double best=-1;
                for(int k=0;k<G;k++) if(Book(b,a,k)>best){best=Book(b,a,k);g=k;}
            }
            if(g<0) return;
            var hits=(JArray)d["warPts"];
            if(!hits.Any(x=>Scalar.Integer(x["importer"])==b && Scalar.Integer(x["exporter"])==a && Scalar.Integer(x["good"])==g))
                hits.Add(new JObject{["importer"]=b,["exporter"]=a,["good"]=g});
            int i=b*G+g;
            if(Read(nations["tariffLevel"],b)>0 && Read(nations["tariffImp"],i)<2)
            {
                var weeks=w.Column<int>(nations["tariffImpWk"]);
                bool fresh=weeks[i]<=-1000000 || week-weeks[i]>=13;
                if(fresh || week-weeks[i]<=1)
                {
                    if(fresh) weeks[i]=week;
                    w.Column<sbyte>(nations["tariffImp"])[i]=2;
                }
            }
            Memory(a,b,-10,104,"war_round");
            var war=d["wars"].FirstOrDefault(x=>Pair(x,a,b));
            if(war!=null){war["rounds"]=Scalar.Integer(war["rounds"])+1;war[Scalar.Integer(war["a"])==b?"lastA":"lastB"]=week;}
            Reason(b,"war_round",a,g,Factor("good",tables["goods"][g]["id"]));
        }
    }
}
