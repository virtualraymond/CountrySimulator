using System;
using System.Linq;
using System.IO;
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
            if(blocs.Any(b=>Organized(Scalar.Integer(b["leader"]))))
            {
                using var buffer=new MemoryStream();
                using var writer=new BinaryWriter(buffer);
                var border=Borders(w);
                var dep=NativeBlocs.Dependency(w);
                void Column(JToken marker)
                {
                    foreach(double number in NativeWorld.Numbers(w.Column(marker))) writer.Write(number);
                }
                Column(state["states"]["nation"]);Column(state["households"]["pop"]);Column(state["flows"]["made"]);
                for(int n=0;n<N;n++)
                {
                    writer.Write(GdpGold(w,n));writer.Write((double)NativeBlocs.ResistanceLaws(w,n));writer.Write((double)RankOf(w,n));
                }
                foreach(JObject bloc in blocs)
                {
                    int leader=Scalar.Integer(bloc["leader"]);
                    if(!Organized(leader)) continue;
                    int cap=Capital(leader);
                    writer.Write(Scalar.Real(bloc["cohesion"]));writer.Write(Scalar.Real(bloc["mandates"]));
                    writer.Write(Scalar.Real(bloc["mandateProgress"]));writer.Write((double)NativeBlocs.DepMult(bloc));
                    for(int g=0;g<G;g++) writer.Write(cap<0?0:Read(state["markets"]["band"],cap*G+g));
                    for(int t=0;t<N;t++)
                    {
                        int i=t*N+leader;
                        writer.Write(D("leverage",leader*N+t));writer.Write(D("rel",i));writer.Write((double)dep[i]);
                        writer.Write((double)border[i]);writer.Write(D("agree",i));
                    }
                }
                packet["data"]=buffer.ToArray();
            }
            var result=Ledger.Simulation.BlocMonth.Run(packet);
            for(int i=0;i<N;i++) Set("union",i,Scalar.Integer(result["union"][i]));
            Array.Clear(w.Column(d["leverage"]),0,N*N);
            using var stream=new MemoryStream((byte[])result["data"]);
            using var input=new BinaryReader(stream);
            var kept=new JArray();
            foreach(var row in result["blocs"])
            {
                var bloc=blocs[Scalar.Integer(row["index"])];
                bloc["members"]=row["members"];bloc["cohesion"]=input.ReadDouble();
                if(Scalar.Flag(row["advance"])){bloc["mandates"]=input.ReadDouble();bloc["mandateProgress"]=input.ReadDouble();}
                for(int t=0;t<N;t++) Set("leverage",Scalar.Integer(bloc["leader"])*N+t,input.ReadDouble());
                kept.Add(bloc);
            }
            d["blocs"]=kept;
            if(stream.Position!=stream.Length) throw new InvalidDataException("Unexpected bloc month result size");
        }
    }
}
