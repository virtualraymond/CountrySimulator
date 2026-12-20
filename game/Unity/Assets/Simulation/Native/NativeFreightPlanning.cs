using System;
using System.IO;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFreight
    {
        sealed partial class Planner
        {
            static string Encode(MemoryStream s) => Convert.ToBase64String(s.GetBuffer(),0,(int)s.Length);
            static BinaryReader Decode(string s) => new BinaryReader(new MemoryStream(Convert.FromBase64String(s)));
            // The existing native planning kernels accept compact, first-touch
            // cell indices. Keep insertion order explicit across runtimes.
            sealed class Cells
            {
                readonly Dictionary<int,int> ids=new Dictionary<int,int>();
                public readonly List<int> Keys=new List<int>();
                public int Index(int key)
                {
                    if (ids.TryGetValue(key,out int i)) return i;
                    ids.Add(key,Keys.Count);
                    Keys.Add(key);
                    return Keys.Count-1;
                }
            }

            void Needs()
            {
                Array.Copy(basis,anchor,basis.Length);
                using var bytes=new MemoryStream();
                using var b=new BinaryWriter(bytes);
                var cells=new Cells();
                var destinationCells=new HashSet<int>();
                foreach (int k in order) b.Write(k);
                foreach (int k in plan.Concat(solo))
                {
                    var r=rows[k];
                    int src=sources[k], dst=destinations[k], g=goods[k];
                    b.Write(k);
                    b.Write(src<0 ? -1 : cells.Index(src*G+g));
                    b.Write(dst<0 ? -1 : cells.Index(dst*G+g));
                    double previous=D(r,"anchor");
                    b.Write((byte)((basis[k]!=0 ? 1 : 0)|(previous!=0 ? 2 : 0)));
                    if (basis[k]!=0) b.Write(basis[k]);
                    if (previous!=0) b.Write(previous);
                    if (dst<0) continue;
                    destinationCells.Add(dst*G+g);
                    b.Write(landed[k]); b.Write(graph.LagOf(paths[k]));
                }
                var spare=A(inventory["spare"]);
                var local=markets["localWanted"]??markets["buyLocal"];
                var own=A(inventory["own"]); var gap=A(inventory["gap"]);
                var makers=B(inventory["makers"]); var average=A(markets["flowAvg"]);
                var wanted=local is JObject ? A(local) : null;
                foreach (int c in cells.Keys)
                {
                    bool dst=destinationCells.Contains(c);
                    b.Write(c);
                    b.Write((byte)((dst ? 1 : 0)|(makers[c]!=0 ? 2 : 0)));
                    b.Write(spare[c]);
                    if (!dst) continue;
                    b.Write(gap[c]);
                    b.Write(average[c]);
                    b.Write(shelf[c]);
                    b.Write(wanted?[c]??0);
                    b.Write(own[c]);
                    b.Write(pipe[c]);
                }
                var result=ImportNeeds.Plan(new JObject { ["count"]=rows.Length,["plan"]=plan.Count,
                    ["solo"]=solo.Count,["cells"]=cells.Keys.Count,["data"]=Encode(bytes) },tables);
                using var input=Decode((string)result["data"]);
                for (int i=0;i<I(result,"spare");i++) spare[input.ReadInt32()]=input.ReadDouble();
                while (input.BaseStream.Position<input.BaseStream.Length)
                {
                    int k=input.ReadInt32(), flags=input.ReadByte();
                    if ((flags&1)!=0) anchor[k]=input.ReadDouble();
                    if ((flags&2)!=0) extra[k]=input.ReadDouble();
                    if ((flags&4)!=0) NativeWorld.Put(rows[k],"firstOrder",input.ReadDouble());
                }
            }

            void Targets()
            {
                using var bytes=new MemoryStream();
                using var b=new BinaryWriter(bytes);
                var cells=new Cells();
                foreach (int k in solo.Concat(order)) b.Write(k);
                for (int k=0;k<rows.Length;k++)
                {
                    var r=rows[k];
                    int src=sources[k], dst=destinations[k], g=goods[k];
                    b.Write(cells.Index(src*G+g)); b.Write(cells.Index(dst*G+g));
                    bool guaranteed=guarantees[k]>=0;
                    int flags=(Kept(r)?1:0)|(Blocked(r)?2:0)|(guaranteed?4:0)|
                        (D(r,"age")==0?8:0)|(D(r,"margin")>0?16:0)|
                        (flows[k]!=0?32:0)|(waitingQty[k]!=0?64:0)|
                        (anchor[k]!=0?128:0)|(extra[k]!=0?256:0)|(D(r,"seedAnchor")!=0?512:0)|
                        (D(r,"firstOrder")!=0?1024:0)|(dst<0 && (double?)r["avg52"]!=null?2048:0);
                    b.Write((ushort)flags);
                    if (Kept(r)) { b.Write(margin[k]); b.Write(D(r,"conv")); }
                    if ((flags&32)!=0) b.Write(flows[k]);
                    if ((flags&64)!=0) b.Write(waitingQty[k]);
                    if ((flags&128)!=0) b.Write(anchor[k]);
                    if ((flags&256)!=0) b.Write(extra[k]);
                    if ((flags&512)!=0) b.Write(D(r,"seedAnchor"));
                    if ((flags&1024)!=0) b.Write(D(r,"firstOrder"));
                    if ((flags&2048)!=0) b.Write(D(r,"avg52"));
                    if (src<0 || dst<0) b.Write(D(r,"costUnit"));
                    if (!guaranteed) continue;
                    int i=dst*G+g;
                    b.Write(basis[k]);
                    b.Write(markets["localWait"] is JObject wait ? A(wait)[i] :
                        A(markets["demand"])[i]*(1-A(markets["fill"])[i]));
                }
                int offset=(int)bytes.Length;
                var o=w.State["continent"]?["overseas"];
                foreach (int key in cells.Keys)
                {
                    int end=(int)Math.Floor((double)key/G), g=key-end*G;
                    b.Write(g);
                    if (end>=0)
                    {
                        b.Write((byte)0); b.Write(A(markets["base"])[key]); b.Write(A(markets["flowAvg"])[key]);
                        b.Write(shelf[key]); b.Write(A(markets["pe"])[key]);
                        continue;
                    }
                    int region=~end, i=region*G+g;
                    bool buys=w.Column<sbyte>(o["side"])[i]==1;
                    b.Write((byte)(buys?1:2)); b.Write(A(o["normal"])[i]); b.Write(A(o["price"])[i]);
                    if (!buys) continue;
                    b.Write(A(o["purse"])[region]); b.Write(A(o["normalPurse"])[region]);
                    b.Write(A(o["ref"])[i]); b.Write(A(o["cycle"])[i]); b.Write(A(o["inbound"])[i]);
                    for (int j=0;j<52;j++) b.Write(A(o["shipped"])[i*52+j]);
                }
                var bullion=w.State["continent"]?["bullion"] as JObject;
                var result=FlowPlanning.Plan(new JObject { ["routes"]=rows.Length,["cells"]=cells.Keys.Count,
                    ["offset"]=offset,["order"]=order.Length,["solo"]=solo.Count,["data"]=Encode(bytes),
                    ["gold"]=(double?)bullion?["goldStock"]??0,["startGold"]=(double?)bullion?["goldStock0"]??0 },tables);
                using var input=Decode((string)result["data"]);
                for(int k=0;k<rows.Length;k++)
                {
                    var r=rows[k];
                    int f=input.ReadByte();
                    NativeWorld.Put(r,"seedAnchor",(f&1)!=0 ? input.ReadDouble() : 0);
                    NativeWorld.Put(r,"anchor",(f&2)!=0 ? input.ReadDouble() : 0);
                    NativeWorld.Put(r,"target",(f&4)!=0 ? input.ReadDouble() : 0);
                    NativeWorld.Put(r,"flow",flows[k]=(f&8)!=0 ? input.ReadDouble() : 0);
                    if (destinations[k]<0) NativeWorld.Put(r,"avg52",input.ReadDouble());
                    r["age"]=I(r,"age")+1;
                    if ((f&16)!=0)
                    {
                        int i=(nations[k]*S+sources[k])*G+goods[k];
                        A(trade["held"])[i]+=waitingQty[k];
                        Reason(k,"unship",waitingQty[k],(string)r["blocked"]);
                        waitingQty[k]=0;
                        r["waiting"]=0; NativeWorld.Put(r,"unpaid",0);
                    }
                    NativeWorld.Put(r,"order",orders[k]=(f&32)!=0 ? input.ReadDouble() : flows[k]);
                }
            }
        }
    }
}
