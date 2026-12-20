using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeDiplomacy
    {
        public static void BlocMonth(NativeWorld w,JArray reasons,JObject scratch,int weeks)
            => new NativeDiplomacy(w,reasons,scratch).Blocs(weeks);

        void Blocs(int weeks)
        {
            if(!(d["blocs"] is JArray blocs)) return;
            int S=Scalar.Integer(state["dims"]["nStates"]);
            var packet=new JObject{["N"]=N,["S"]=S,["G"]=G,["weeks"]=weeks,["blocs"]=blocs,
                ["organized"]=new JArray(Enumerable.Range(0,N).Select(Organized))};
            var live=new Ledger.Simulation.BlocMonth.Inputs();
            if(blocs.Any(b=>Organized(Scalar.Integer(b["leader"]))))
            {
                var border=Borders(w);
                var dep=NativeBlocs.Dependency(w);
                live.Owner=NativeWorld.Integers(w.Column(state["states"]["nation"]));
                live.Population=NativeWorld.Numbers(w.Column(state["households"]["pop"]));
                live.Made=NativeWorld.Numbers(w.Column(state["flows"]["made"]));
                live.Country=n=>(GdpGold(w,n),NativeBlocs.ResistanceLaws(w,n),RankOf(w,n));
                live.Details=index=>{
                    var bloc=blocs[index];
                    return (Scalar.Real(bloc["cohesion"]),Scalar.Real(bloc["mandates"]),
                        Scalar.Real(bloc["mandateProgress"]),NativeBlocs.DepMult((JObject)bloc),Capital(Scalar.Integer(bloc["leader"])));
                };
                live.Band=(cap,g)=>cap<0?0:Read(state["markets"]["band"],cap*G+g);
                live.Ties=(leader,t)=>{
                    int i=t*N+leader;
                    return (D("leverage",leader*N+t),D("rel",i),dep[i],border[i]!=0,D("agree",i)>=1);
                };
            }
            var result=Ledger.Simulation.BlocMonth.Run(packet,live);
            for(int i=0;i<N;i++) Set("union",i,Scalar.Integer(result["union"][i]));
            Array.Clear(w.Column(d["leverage"]),0,N*N);
            var kept=new JArray();
            int index=0;
            foreach(var row in result["blocs"])
            {
                var value=live.Results[index++];
                var bloc=blocs[value.Index];
                bloc["members"]=row["members"];bloc["cohesion"]=value.Cohesion;
                if(Scalar.Flag(row["advance"])){bloc["mandates"]=value.Mandates;bloc["mandateProgress"]=value.Progress;}
                for(int t=0;t<N;t++) Set("leverage",value.Leader*N+t,value.Leverage[t]);
                kept.Add(bloc);
            }
            d["blocs"]=kept;
        }
    }
}
