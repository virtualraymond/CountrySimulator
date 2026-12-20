using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        static int[] LeagueJobs(NativeWorld w) =>
            new[] { "hands", "operatives", "mechanics" }
                .Select(id => Scalar.OptionalInteger(w.Data["professions"]?["index"]?[id]) ?? -1).Where(i => i >= 0).ToArray();

        // The annual sample precedes December's monthly insertion. The leader
        // and policy tests consume the updated year history immediately.
        public static void Yearly(NativeWorld w, JArray reasons, JObject scratch) =>
            RecordHistory(w, scratch, true);

        public static void History(NativeWorld w, JArray reasons, JObject scratch) =>
            RecordHistory(w, scratch, false);

        static void RecordHistory(NativeWorld w, JObject scratch, bool annual)
        {
            var state = w.State;
            var p = state["politics"];
            var pin = scratch["politicsPin"];
            var owner = w.Column<int>(state["states"]["nation"]);
            int countries = Scalar.Integer(state["dims"]["nNations"]), pos = Scalar.Integer(p["grainPos"]);
            var grain = w.Column<double>(p["grainRing"]);
            int jobs=Scalar.Integer(pin["nP"]);
            var heads=NativeMovements.Numbers(w,pin["heads"]);
            var realWages=NativeMovements.Numbers(w,pin["rw"]);
            if(annual)
            {
                var year=PoliticalHistory.Year(owner,countries,jobs,heads,realWages,grain,pos);
                void Prepend(string key,double[] sample)
                {
                    var values=w.Column<double>(p[key]);
                    if(values.Length!=sample.Length*4) throw new InvalidDataException("Political history length mismatch");
                    for(int i=0;i<values.Length;i+=4)
                    {
                        Array.Copy(values,i,values,i+1,3);
                        values[i]=sample[i/4];
                    }
                }
                Prepend("grainYear",year.Grain);
                Prepend("rwYear",year.Earnings);
                foreach (var key in new[] { "grainN", "rwN" }) p[key] = Math.Min(4, Scalar.Integer(p[key]) + 1);
            }
            else
            {
                int months = Scalar.Integer(p["months"]), goods = Scalar.Integer(state["dims"]["nGoods"]);
                int? index = Scalar.OptionalInteger(w.Data["goods"]["index"]["grain"]);
                var prices = w.Column<double>(state["markets"]["price"]);
                var wages = w.Column<double>(p["rwHist"]);
                PoliticalHistory.Month(owner.Length,jobs,LeagueJobs(w),heads,realWages,wages,4,months%4);
                if(index.HasValue)
                    for(int s=0;s<owner.Length;s++) grain[s*60+pos]=prices[s*goods+index.Value];
                p["grainPos"]=(pos+1)%60;
                int weeks=new GameDate(Scalar.Integer(state["week"])).Month%3==2?5:4;
                var profit=w.Column<double>(p["profRing"]);
                var works=w.Column<double>(p["worksRing"]);
                int ps=months%24, ws=months%12;
                for(int n=0;n<countries;n++) profit[n*24+ps]=works[n*12+ws]=0;
                var classes=p["typeCls"];
                foreach(var b in state["buildings"])
                {
                    int n=owner[Scalar.Integer(b["state"])];
                    if(n<0 || !(b["acct"] is JObject acct)) continue;
                    double net=PoliticalHistory.Profit(WeeklyAccount.Read(acct,WeeklyAccount.Field.Revenue),
                        WeeklyAccount.Read(acct,WeeklyAccount.Field.Inputs),WeeklyAccount.Read(acct,WeeklyAccount.Field.Wages),weeks);
                    profit[n*24+ps]+=net;
                    if(Scalar.OptionalInteger(classes[Scalar.Text(b["type"])])==2) works[n*12+ws]+=net;
                }
                p["months"]=months+1;
            }
        }

        public static void Windows(NativeWorld w, JArray reasons, JObject scratch)
        {
            var state = w.State;
            var p = state["politics"];
            int count = Scalar.Integer(state["dims"]["nNations"]), week = Scalar.Integer(state["week"]);
            var groups = new[] { "banking", "monetary_standard", "poor_relief", "land_reform" }
                .Select(name => Array.IndexOf(LawKeys, name)).ToArray();
            int combination = Array.IndexOf(LawKeys, "combination");
            var window = w.Column<int>(p["window"]);
            var law = w.Column<byte>(p["law"]);
            var prevPanic = w.Column<byte>(p["prevPanic"]);
            var prevPhase = w.Column<sbyte>(p["prevPhase"]);
            var prevCard = w.Column<sbyte>(p["prevCard"]);
            T[] Optional<T>(JToken value) => value is JObject marker ? w.Column<T>(marker) : null;
            var banks = state["banks"] as JObject;
            var panic = Optional<byte>(banks?["panic"]);
            var phase = Optional<sbyte>(banks?["phase"]);
            var card = Optional<sbyte>((state["central"] as JObject)?["card"]);
            var crisis = ((state["continent"] as JObject)?["crisis"] as JObject)?["lastWeek"];
            var owner=w.Column<int>(state["states"]["nation"]);
            var famine=scratch["politicsPin"]["famine"];
            var affected=new bool[count];
            for(int s=0;s<owner.Length;s++)
                if(owner[s]>=0 && owner[s]<count && Scalar.Flag(famine[s])) affected[owner[s]]=true;
            bool changed=crisis!=null && !JToken.DeepEquals(crisis,p["prevCrisisWeek"]);
            if(changed) p["prevCrisisWeek"]=crisis;
            int width=LawKeys.Length;
            PoliticalWindows.Row Read(int n) => new PoliticalWindows.Row(prevPanic[n],prevPhase[n],
                unchecked((byte)prevCard[n]),panic?[n]??0,phase?[n]??0,unchecked((byte)(card?[n]??0)),law[n*width+combination]);
            void End(int n,int past)
            {
                w.Column<sbyte>(p["endedPhase"])[n]=(sbyte)past;
                w.Column<int>(p["phaseEnd"])[n]=week;
            }
            PoliticalWindows.Apply(count,week,week+52,changed,panic!=null,phase!=null,card!=null,
                LeagueJobs(w),affected,Read,(n,i)=>window[n*width+groups[i]],
                (n,i,to)=>window[n*width+groups[i]]=to,End,
                mod=>((JArray)p["orgMods"]).Add(mod),entry=>((JArray)p["memory"]).Add(entry));
            panic?.CopyTo(prevPanic,0);
            phase?.CopyTo(prevPhase,0);
            card?.CopyTo(prevCard,0);
        }
    }
}
