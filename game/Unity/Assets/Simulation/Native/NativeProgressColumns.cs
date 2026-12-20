using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeProgress
    {
        Array Values(JToken token) => token is JObject ? w.Column(token) : null;
        double At(JToken token, int i, double fallback=0) => Values(token) is Array a ? Convert.ToDouble(a.GetValue(i)) : fallback;
        static void Append(List<double> buffer, Array values)
        {
            if (values is double[] row) buffer.AddRange(row);
            else if (values != null) foreach (var value in values) buffer.Add(Convert.ToDouble(value));
        }

        // The weekly kernel reads uniform doubles, even when the native column is narrower.
        string WithAccounts(List<double> buffer)
        {
            var buildings = w.Data["buildings"];
            foreach (var b in state["buildings"])
            {
                int n = owners[(int)b["state"]];
                if (n < 0 || !(b["acct"] is JObject a)) continue;
                int? type = (int?)buildings["index"][(string)b["type"]];
                bool pub = type.HasValue && (bool?)buildings["rows"][type.Value]["public"] == true;
                buffer.Add(pub ? ~n : n);
                foreach (string k in new[]{"wages","revenue","inputs"}) buffer.Add((double?)a[k] ?? double.NaN);
            }
            var bytes = new byte[buffer.Count*8];
            Buffer.BlockCopy(buffer.ToArray(),0,bytes,0,bytes.Length);
            return Convert.ToBase64String(bytes);
        }
        void Install(JObject result, IEnumerable<JToken> targets)
        {
            var bytes = Convert.FromBase64String((string)result["data"]);
            int offset=0;
            foreach (var target in targets)
            {
                var column = w.Column<double>(target);
                Buffer.BlockCopy(bytes,offset,column,0,column.Length*8);
                offset += column.Length*8;
            }
            if (offset != bytes.Length) throw new InvalidOperationException("Invalid weekly progress result");
        }

        void UpdateFeeds()
        {
            var h = state["households"];
            var pop = state["pop"] as JObject;
            bool enabled = On(pop?["on"]);
            var lit = enabled ? Values(pop["lit"]) : null;
            var famine = enabled ? Values(pop["famState"]) : null;
            var unrest = Values((state["politics"] as JObject)?["unrest"]);
            var spending = Values(state["flows"]["treasuryOut"]);
            var works = Values((state["fiscal"] as JObject)?["greatWorks"]);
            var defaults = (state["credit"] as JObject)?["defaults"] as JArray;
            var setup = state["setup"] as JObject;
            var f = p["feed"];
            var data = new List<double>();
            Append(data,owners);
            Append(data,Values(p["lastOwner"]));
            Append(data,heads);
            Append(data,Values(h["labour"]));
            Append(data,Values(h["jobless"]));
            for (int s=0; s<S; s++)
            {
                double sum=0;
                if (famine != null && Convert.ToDouble(famine.GetValue(s)) > 0)
                    for (int j=0; j<P; j++) sum += Math.Max(0,heads[s*P+j]);
                data.Add(sum);
            }
            bool hasLit = lit?.Length == heads.Length;
            if (hasLit) Append(data,lit);
            else for (int s=0; s<S; s++) data.Add(At(h["lit0"],s,.30));
            if (unrest?.Length != N && unrest?.Length != S) unrest = null;
            Append(data,unrest);
            Append(data,spending);
            Append(data,works);
            Append(data,Values(p["spendRing"]));
            Append(data,Values(state["nations"]["treasury"]));
            foreach (var field in new[]{"feed","pin"})
                foreach (var k in Feeds) Append(data,Values(p[field][k]));
            var result = WeeklyProgress.Run(new JObject {
                ["N"]=N, ["S"]=S, ["P"]=P, ["U"]=unrest?.Length ?? 0, ["week"]=date.Week,
                ["weeks"]=p["spendWeeks"], ["hasLit"]=hasLit, ["out"]=spending!=null, ["works"]=works!=null,
                ["defaults"]=defaults?.Count > (int)p["defSeen"] ? defaults : null, ["seen"]=p["defSeen"],
                ["player"]=(int?)setup?["player"] ?? -1, ["difficulty"]=(int?)setup?["difficulty"] ?? 0,
                ["data"]=WithAccounts(data)
            });
            Install(result,Feeds.Select(k => f[k]).Concat(new[]{p["spendRing"],p["spend13"]}));
            p["spendWeeks"]=result["weeks"];
            foreach (var d in result["defaults"])
            {
                int n=(int)d["n"];
                Mark(n,(string)d["kind"]);
                if (d["count"] == null) continue;
                int count=(int)d["count"];
                if (count == 1)
                {
                    w.Column<int>(p["restlessUntil"])[n]=(int)d["until"];
                    Alert(n,"creditors-restless","weeksLeft",520);
                    continue;
                }
                Loss(n,"receivership",count,Factor("defaults_10y",count));
                if ((bool)d["end"]) End(n,"receivership");
                else
                {
                    StartCommission(w,n,(int)d["until"]);
                    Alert(n,"receivership","until",w.Column<int>(p["commissionUntil"])[n]);
                }
            }
            if (defaults != null) p["defSeen"]=defaults.Count;
            var danger=w.Column<byte>(p["danger"]);
            var fallen=w.Column<byte>(f["regimeFell"]);
            for (int n=0; n<N; n++)
            {
                if (fallen[n] != 0)
                {
                    fallen[n]=0;
                    Fall(n,At(f["regimeHow"],n));
                }
                byte current=(byte)result["danger"][n];
                if (current!=0 && danger[n]==0) Alert(n,"regime-danger","unrest",At(f["unrest"],n));
                danger[n]=current;
            }
            var previous=w.Column<int>(p["lastOwner"]);
            foreach (int s in result["changed"].Values<int>())
            {
                Mark(previous[s],"state_lost");
                previous[s]=owners[s];
            }
        }

        void Accumulate()
        {
            var v=state["verdict"];
            var acc=v["acc"];
            var year=p["yearAcc"];
            var data=new List<double>();
            Append(data,owners);
            Append(data,Values(state["nations"]["par"]) ?? Enumerable.Repeat(1.0,N).ToArray());
            foreach (var row in w.Data["goods"]["rows"])
            {
                string kind=(string)row["kind"];
                data.Add(kind=="freight" || kind=="service" ? 0 : 1);
            }
            Append(data,Values(state["markets"]["price"]));
            Append(data,Values(state["flows"]["made"]));
            Append(data,Values(state["services"]["sold"]));
            foreach (string k in new[]{"inc","wkInc","workers","pop","unemp","unrest","famineShare"})
                Append(data,Values(p["feed"][k]));
            var columns=Financial.Select(k=>acc[k]).Concat(Annual.Select(k=>year[k])).ToArray();
            foreach (var column in columns) Append(data,Values(column));
            var result=WeeklyProgress.Run(new JObject {
                ["score"]=true, ["N"]=N, ["S"]=S, ["G"]=state["dims"]["nGoods"], ["K"]=v["nSv"],
                ["weeks"]=acc["weeks"], ["yearWeeks"]=year["weeks"], ["close"]=date.WeekOfYear==51,
                ["data"]=WithAccounts(data)
            });
            Install(result,columns);
            acc["weeks"]=result["weeks"];
            year["weeks"]=result["yearWeeks"];
            foreach (var mark in result["marks"]) Mark((int)mark[0],(string)mark[1]);
        }
    }
}
