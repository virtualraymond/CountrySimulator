using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativePopulation
    {
        int CityType(int j)
        {
            var row=w.Data["populationMeta"]["prof"][j];
            return Scalar.Text(row["city"])=="sv" ? 2 : Scalar.Integer(row["city"]);
        }

        void Epidemics(JObject city,int weeks)
        {
            int week=Scalar.Integer(world["week"]), goods=Scalar.Integer(world["dims"]["nGoods"]);
            var chol=w.Column<short>(p["cholera"]);
            var immune=w.Column<int>(p["immune"]);
            var region=Values(p["regionChol"]);
            var pressure=Values(p["pressure"]);
            var portUse=Values(p["portAcc"]);
            var quarantine=Values(world["nations"]["quarantine"]);
            var overseas=world["continent"]?["overseas"];
            var shipped=Values(overseas?["shipped"]);
            var bought=Values(overseas?["bought"]);
            var ports=new bool[S];
            if (t.Has("methods") || (Scalar.OptionalReal(t.Find("buildings","port")?["outPerJobWeek"])??40)>0)
                foreach (var bd in world["buildings"])
                    if (Scalar.Text(bd["type"])=="port" && !IsOn(bd["closed"]) && !IsOn(bd["mothballed"]) &&
                        Scalar.Real(bd["capacity"])>Math.Max(0,Scalar.OptionalReal(bd["moth"])??0)) ports[Scalar.Integer(bd["state"])]=true;
            using var stream=new MemoryStream();
            using var b=new BinaryWriter(stream);
            for (int i=0;i<R;i++)
            {
                b.Write(region[i]);
                var profile=w.Data["populationMeta"]["regions"][i]["prof"] as JObject;
                b.Write(Scalar.OptionalReal(profile?["chol"])??0);
                if (shipped!=null)
                    for (int g=0;g<goods;g++) for (int k=0;k<4;k++)
                    {
                        int j=(i*goods+g)*52+((week-k)%52+52)%52;
                        b.Write(shipped[j]+bought[j]);
                    }
            }
            var ages=Values(p["n"]);
            for (int s=0;s<S;s++)
            {
                b.Write(pressure[s]); b.Write(portUse[s]); b.Write(nation[s]>=0 ? quarantine[nation[s]] : 0);
                b.Write(Values(city["Pr"])[s]); b.Write(Values(city["Ps"])[s]);
                b.Write((int)chol[s]); b.Write(immune[s]);
                var zone=t["states"][s]["seaZone"];
                b.Write(ports[s] && (zone?.Type==JTokenType.String ? !string.IsNullOrEmpty(Scalar.Text(zone)) : Scalar.OptionalInteger(zone)>=0));
                if (chol[s]<=0) continue;
                b.Write(Values(city["svCity"])[s]);
                for (int j=s*P*3;j<(s+1)*P*3;j++) b.Write(ages[j]);
                var adjacent=t.Rows("legs").SelectMany(row=>{
                    int a=t["states"].IndexOf(Scalar.Text(row["from"])), to=t["states"].IndexOf(Scalar.Text(row["to"]));
                    return new[]{a==s?to:-1,to==s?a:-1};
                }).Where(j=>j>=0).ToArray();
                b.Write(adjacent.Length);
                foreach (int j in adjacent) b.Write(j);
            }
            foreach (var route in TradeRows.Get(w))
            {
                if (route.Path.Sea is not RouteUnits.Voyage sea || sea.Region.HasValue || !(route.Flow>0)) continue;
                int a=route.Src, dest=route.Dst;
                if (a!=dest && (chol[a]>0 || chol[dest]>0)) { b.Write(a); b.Write(dest); }
            }
            var output=Disease.Run(new JObject { ["data"]=stream.ToArray(),["states"]=S,["regions"]=R,
                ["week"]=week,["weeks"]=weeks,["lots"]=shipped!=null?goods*4:0,["city"]=new JArray(Enumerable.Range(0,P).Select(CityType)) },w.Random["population"]);
            using var r=Read(output);
            Copy(r,p["regionChol"]);
            double mean=r.ReadDouble();
            var high=w.Column<byte>(p["pressHigh"]);
            for (int s=0;s<S;s++)
            {
                byte flag=r.ReadByte();
                if (flag!=0 && high[s]==0) Alert(new JObject { ["kind"]="disease-pressure",["state"]=Id(s),["pressure"]=pressure[s],["abar"]=mean });
                high[s]=flag;
            }
            var deaths=Values(p["cholDead"]);
            var source=w.Column<sbyte>(p["cholSrc"]);
            for (int i=0;i<Scalar.Integer(output["active"]);i++)
            {
                int s=r.ReadInt32();
                immune[s]=r.ReadInt32();
                int count=r.ReadInt32();
                for (int j=0;j<count;j++) NativeMigration.TakeOut(w,r.ReadInt32(),new[]{r.ReadDouble(),r.ReadDouble(),r.ReadDouble()});
                double dead=r.ReadDouble();
                Values(world["flows"]["pop"])[8*s+2]+=dead;
                deaths[s]+=dead;
                chol[s]=(short)r.ReadInt32();
                if (chol[s]!=0) continue;
                Reason(new JObject { ["kind"]="disease",["actor"]=Actor(s),["act"]="cholera_end",["amount"]=deaths[s],
                    ["because"]=new JArray(Factor("source",(int)source[s]),Factor("pressure",pressure[s])) });
                deaths[s]=0;
            }
            while (r.BaseStream.Position<r.BaseStream.Length)
            {
                int s=r.ReadInt32(), src=r.ReadInt32(), from=r.ReadInt32();
                chol[s]=(short)r.ReadInt32(); immune[s]=r.ReadInt32(); source[s]=(sbyte)src; deaths[s]=0;
                double share=r.ReadDouble();
                Reason(new JObject { ["kind"]="disease",["actor"]=Actor(s),["act"]="cholera",
                    ["because"]=new JArray(Factor("source",src),Factor(src==3?"from":"region",from),Factor("pressure",pressure[s]),
                        Factor("slum_share",share),new JObject { ["factor"]="cover" }) });
                Alert(new JObject { ["kind"]="cholera",["state"]=Id(s),["source"]=src,["from"]=from,["pressure"]=pressure[s],["slum_share"]=share });
            }
        }
    }
}
