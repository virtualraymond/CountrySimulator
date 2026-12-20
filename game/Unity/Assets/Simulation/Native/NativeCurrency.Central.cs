using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeCurrency
    {
        public static void CentralBank(NativeWorld w,JArray reasons,JObject scratch)
        {
            var s=w.State; var c=s["central"] as JObject;
            if(c==null) return;
            var b=s["banks"] as JObject; var nat=s["nations"];
            int head=(int)c["ringHead"], count=Count(w);
            bool labour=s["labour"] is JObject;
            using var stream=new MemoryStream();
            using var writer=new BinaryWriter(stream);
            writer.Write((double?)s["continent"]["bullion"]?["silverPrice"]??1/15.5);
            for(int i=0;i<count;i++)
            {
                writer.Write(Get(w,nat["banking"],i));
                double par=Get(w,nat["par"],i);
                writer.Write(par==0?1:par);
                foreach(string k in new[]{"rate","rateTarget","rateMovedWeek","limitFactor","gold","silver","lent","manual","card"})
                    writer.Write(Get(w,c[k],i));
                writer.Write(Get(w,c["loansRing"],i*13+head)); writer.Write(Get(w,c["loansRing"],i*13+(head+1)%13));
                writer.Write(Get(w,b?["conf"],i,60));
                foreach(string k in new[]{"panic","gold","silver","cbDebt","deposits","capital","loans"}) writer.Write(Get(w,b?[k],i));
            }
            if(labour) for(int i=0;i<(int)s["dims"]["nStates"];i++)
            {
                writer.Write(Get(w,s["states"]["nation"],i));
                writer.Write(Get(w,s["households"]["jobless"],i)); writer.Write(Get(w,s["households"]["labour"],i));
            }
            var result=Ledger.Simulation.CentralBank.Run(new JObject {
                ["data"]=Convert.ToBase64String(stream.ToArray()),
                ["tech"]=Convert.ToBase64String(nat["tech"] is JObject?w.Column<byte>(nat["tech"]):Array.Empty<byte>()),
                ["week"]=s["week"],["monthEnd"]=Date(w).MonthEnd,["banks"]=b!=null,["labour"]=labour,["ringHead"]=head
            },Tables(w));
            using var input=new BinaryReader(new MemoryStream(Convert.FromBase64String((string)result["data"])));
            int? next=(int?)result["ringHead"];
            for(int i=0;i<count;i++)
            {
                foreach(string k in new[]{"on","rate","rateTarget","rateMovedWeek","limitFactor","gold","silver","lent","card"})
                    Set(w,c[k],i,input.ReadDouble());
                if(b==null) continue;
                Set(w,b["gold"],i,input.ReadDouble());
                double silver=input.ReadDouble();
                if(b["silver"] is JObject) Set(w,b["silver"],i,silver);
                Set(w,b["cbDebt"],i,input.ReadDouble());
                if(next.HasValue) Set(w,c["loansRing"],13*i+next.Value,input.ReadDouble());
            }
            if(next.HasValue) c["ringHead"]=next.Value;
            NativeWorld.Put(s["continent"],"rate",input.ReadDouble());
            if(input.BaseStream.Position!=input.BaseStream.Length) throw new InvalidDataException("Central bank packet dimensions");
            foreach(JObject reason in result["reasons"]) Emit(w,reasons,reason);
        }
    }
}
