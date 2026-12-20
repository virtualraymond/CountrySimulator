using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class MethodGates
    {
        const int Open=1, Forbidden=2, Held=4;

        sealed class Row
        {
            public string Id;
            public int Group, Rank, Replaces;
            public bool River, Principle;
            public int[][] Gates;
        }

        sealed class Catalog
        {
            public readonly Row[] Rows;
            public readonly int[][] Groups;
            public readonly int[] Laws, Principles;

            public Catalog(JToken source)
            {
                Groups=source["groups"].ToObject<int[][]>();
                Laws=source["law"].ToObject<int[]>();
                Principles=source["principle"].ToObject<int[]>();
                Rows=source["rows"].Select(x=>new Row {
                    Id=(string)x[0], Group=(int)x[1], Rank=(int)x[2], River=(bool)x[3],
                    Gates=x[4].ToObject<int[][]>(), Replaces=(int)x[5], Principle=(bool)x[6]
                }).ToArray();
            }

            string Id(int[] parts)
            {
                string id=Rows[parts[0]].Id;
                for (int g=1;g<parts.Length;g++)
                    if (parts[g]>=0 && Rows[parts[g]].Rank>0) id+="+"+Rows[parts[g]].Id;
                return id;
            }

            bool Gates(int[] parts)
            {
                foreach (int i in parts)
                {
                    if (i<0) continue;
                    foreach (var gate in Rows[i].Gates)
                    {
                        int slot=gate[0], have=slot<0 || parts[slot]<0 ? 0 : Rows[parts[slot]].Rank;
                        if (have<gate[1]) return false;
                    }
                }
                return true;
            }

            // The shared mix lock checks the canonical ID. An omitted group
            // therefore resolves to its first step, even after a fallback.
            bool Legal(int[] parts,int[] flags,bool river)
            {
                if (parts[0]<0) return false;
                for (int g=0;g<parts.Length;g++)
                {
                    int i=parts[g];
                    if (g>0 && (i<0 || Rows[i].Rank<=0)) i=parts[g]=Groups[g][0];
                    if ((flags[i]&Open)==0 || (g>0 && (flags[i]&Forbidden)!=0) || (!river && Rows[i].River))
                        return false;
                }
                return Gates(parts);
            }

            public bool Law(int n,int b,int[] parts,int[] flags,bool river,bool reserved,JArray actions)
            {
                // Compulsory changes test law and inter-group dependencies
                // only. Voluntary offers must pass all method locks.
                bool forced=false;
                for (int g=1;g<parts.Length;g++)
                {
                    int before=parts[g];
                    if ((flags[before]&Forbidden)==0) continue;
                    foreach (int i in Groups[g])
                    {
                        if ((flags[i]&Forbidden)!=0) continue;
                        parts[g]=i;
                        if (Gates(parts)) { forced=true; break; }
                        parts[g]=before;
                    }
                }
                if (forced)
                {
                    actions.Add(new JObject { ["n"]=n, ["b"]=b, ["id"]=Id(parts) });
                    return true;
                }
                if (reserved) return false;
                var ids=new JArray();
                foreach (int i in Laws)
                {
                    int g=Rows[i].Group;
                    if (parts[g]==i) continue;
                    var proposal=(int[])parts.Clone();
                    proposal[g]=i;
                    string id=Id(proposal);
                    if (Legal(proposal,flags,river)) ids.Add(id);
                }
                if (ids.Count>0) actions.Add(new JObject { ["n"]=n, ["b"]=b, ["ids"]=ids });
                return false;
            }

            public void Principle(int n,int b,int[] parts,int[] flags,bool river,JArray actions)
            {
                string before=Id(parts);
                foreach (int i in Principles)
                {
                    var r=Rows[i];
                    int g=r.Group;
                    if (parts[g]==i && (flags[i]&Held)==0)
                    {
                        int replacement=r.Replaces;
                        if (replacement<0 && g>0)
                        {
                            int zero=-1;
                            foreach (int j in Groups[g])
                            {
                                var alt=Rows[j];
                                if (alt.Rank==0 && zero<0) zero=j;
                                if (alt.Principle || alt.Rank>=r.Rank || (flags[j]&Open)==0) continue;
                                if (replacement<0 || alt.Rank>Rows[replacement].Rank) replacement=j;
                            }
                            if (replacement<0) replacement=zero;
                        }
                        parts[g]=replacement;
                    }
                    else if (r.Replaces>=0 && parts[g]==r.Replaces && (flags[i]&Open)!=0) parts[g]=i;
                }
                if (parts[0]<0) return;
                string id=Id(parts);
                if (before!=id && Gates(parts) && Legal(parts,flags,river))
                    actions.Add(new JObject { ["n"]=n, ["b"]=b, ["id"]=id });
            }
        }

        public static JObject Run(JObject packet)
        {
            var actions=new JArray();
            bool law=(bool)packet["law"];
            var catalogs=packet["catalog"].Select(t=>new Catalog(t)).ToArray();
            var policies=packet["policies"].Select(t=>new {
                Nation=(int)t[0], Data=catalogs[(int)t[1]], Flags=t[2].ToObject<int[]>()
            }).ToArray();
            var buildings=packet["buildings"].AsEnumerable();
            // A law pass visits nations in order, retaining building order
            // inside each. The subsequent principle pass uses world order.
            if (law) buildings=buildings.OrderBy(x=>policies[(int)x[1]].Nation);
            int previous=-1, count=0;
            void Alert()
            {
                if (count>0) actions.Add(new JObject { ["n"]=previous, ["count"]=count });
                count=0;
            }
            foreach (var x in buildings)
            {
                var p=policies[(int)x[1]];
                int b=(int)x[0], n=p.Nation;
                var parts=x[4].ToObject<int[]>();
                if (law)
                {
                    if (previous!=n) Alert();
                    previous=n;
                    if (p.Data.Law(n,b,parts,p.Flags,(bool)x[2],(bool)x[3],actions)) count++;
                }
                else p.Data.Principle(n,b,parts,p.Flags,(bool)x[2],actions);
            }
            Alert();
            return new JObject { ["actions"]=actions };
        }
    }
}
