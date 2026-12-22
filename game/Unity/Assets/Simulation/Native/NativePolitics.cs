using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        static void ApplyLawEffects(NativeWorld w)
        {
            var state=w.State;var p=state["politics"];int count=Scalar.Integer(state["dims"]["nNations"]);
            if(!(state["lawFx"] is JObject))state["lawFx"]=new JObject();
            var fx=state["lawFx"];var laws=w.Column<byte>(p["law"]);
            void Apply(string key,int lg,params double[] factors)
            {
                if(!(fx[key] is JObject)||w.Column(fx[key]).Length!=count)fx[key]=w.AddColumn(new double[count]);
                var values=w.Column<double>(fx[key]);
                for(int n=0;n<count;n++)values[n]=lg<0?1:factors[laws[n*21+lg]];
            }
            Apply("privateInvest",0,1,1,1,0);
            Apply("stateBuild",0,.75,.25,.5,.9);
            Apply("privatize",0,0,1,0,0);
            Apply("smokeWorks",12,1.03,1,.96);
            Apply("confSpeed",10,.75,.75,1,1.25);
            Apply("loanRate",0,1,.75,1,1);
            Apply("emigMult",-1);
            foreach(var m in p["mods"])
                if(Scalar.Text(m["field"])=="emigMult"&&Scalar.Integer(m["until"])>Scalar.Integer(state["week"]))
                    w.Column<double>(fx["emigMult"])[Scalar.Integer(m["nation"])]*=Scalar.Real(m["mult"]);
        }

        public static void Run(NativeWorld w,JArray reasons,JObject scratch)
        {
            if(!(w.State["politics"] is JObject p))return;
            int week=Scalar.Integer(w.State["week"]),count=Scalar.Integer(w.State["dims"]["nNations"]);
            int month=new GameDate(week).Month,weeks=month%3==2?5:4;
            var pin=w.LiveAccounts?new GroupContext(w).Inputs(true):Gather(w);
            scratch["politicsPin"]=pin;
            var output=w.Column<double>(p["weekOutput"]);
            for(int n=0;n<count;n++)output[n]=Scalar.Real(pin["weekOutput"][n]);
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.PoliticalNations, count);
            NativeDiplomacy.Run(w,reasons,scratch,weeks);
            NativeDiplomacy.BlocMonth(w,reasons,scratch,weeks);
            NativeDiplomacy.UpdateRanks(w);
            int[] defaults={1,0,2,2};
            var laws=w.Column<byte>(p["law"]);
            for(int lg=0;lg<4;lg++)
            {
                var marker=w.State["nations"][MirrorFields[lg]];
                var values=marker is JObject?w.Column(marker):null;
                for(int n=0;n<count;n++)
                {
                    int value=values==null?-1:NativeWorld.IntegerAt(values, n);
                    laws[21*n+lg]=(byte)(value<0?defaults[lg]:value);
                }
            }
            p["syncWeek"]=week;
            Clout(w,reasons,scratch);
            if((Scalar.OptionalInteger(p["lawPM"])??0)==0)
            {
                ApplyMethods(w,reasons,scratch,0,count);
                p["lawPM"]=1;
            }
            NativeBlocs.PrincipleMethods(w,reasons,scratch);
            if(month==11)
            {
                global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.AnnualPoliticalNations, count);
                Yearly(w,reasons,scratch);
                Leaders(w,reasons,scratch,false);
                RefreshGovernment(w);
            }
            NativeMovements.Bread(w,reasons,scratch);
            scratch["politicsBread"]=scratch["bread"];
            Windows(w,reasons,scratch);
            Groups(w,reasons,scratch);
            NativeMovements.Run(w,reasons,scratch);
            ApplyLawEffects(w);
            NativeMovements.Unrest(w,reasons,scratch);
            Events(w,reasons,scratch);
            if((Scalar.OptionalInteger(p["eventsOff"])??1)!=1)NativeMovements.Revolutions(w,reasons,scratch);
            Campaigns(w,reasons,scratch);
            ApplyLawEffects(w);
            NativeMovements.ComposeOut(w);
            foreach(string key in new[]{"memory","stanceMods","orgMods","orgMult","mods","unrestAdds","priceCap","cool","strikes"})
                p[key]=new JArray((p[key] as JArray??new JArray()).Where(x=>Scalar.OptionalInteger(x["until"])>week));
            History(w,reasons,scratch);
        }
    }
}
