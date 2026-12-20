using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using static System.Math;

namespace Ledger.RealEarth
{
    // Optional 15-second data. Only the main thread touches visible tiles.
    // Workers verify and decode immutable row files without calling Unity.
    internal sealed class EarthElevation
    {
        const string Version="etopo2022-v1";
        const int Side=265, Columns=256, Rows=128, Capacity=384;
        readonly string root;
        readonly JObject hashes;
        readonly bool local;
        readonly Dictionary<int,Tile> loaded=new();
        readonly HashSet<int> absent=new();
        readonly HashSet<int> failedRows=new();
        readonly Dictionary<int,Task<Batch>> jobs=new();
        readonly HashSet<int> verified=new();
        readonly List<int> desired=new();
        int revision;
        int left=int.MaxValue,right,top,bottom;
        public int Count=>loaded.Count;
        public int Failures=>failedRows.Count;
        public bool Pending=>jobs.Count>0 || missing;
        bool missing;

        sealed class Tile
        {
            public readonly short[] Samples=new short[Side*Side];
            public int Used;
            public double Fade;
        }
        sealed class Batch
        {
            public readonly Dictionary<int,Tile> Tiles=new();
            public string Error;
        }

        static string Digest(Stream stream)
        {
            using var sha=SHA256.Create();
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
        }

        public static EarthElevation Open(string directory=null)
        {
            directory??=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Ledger of Nations","Graphics","Earth",Version);
            if(!Directory.Exists(directory))return null;
            try { return new EarthElevation(directory); }
            catch(Exception error) when(!(error is OutOfMemoryException))
            {
                UnityEngine.Debug.LogWarning("Using bundled relief. "+error.Message);
                return null;
            }
        }

        EarthElevation(string directory)
        {
            root=directory;
            var info=JObject.Parse(File.ReadAllText(Path.Combine(directory,"manifest.json")));
            local=(string)info["area"]=="indiana";
            if((string)info["version"]!=Version || (!local && (string)info["area"]!="world") ||
               (int)info["samples"]!=257 || (int)info["border"]!=4 ||
               (int)info["levels"]!=8 || (int)info["offset"]!=0 || (int)info["metresPerUnit"]!=1 ||
               (string)info["encoding"]!="int16-le-deflate" ||
               !JToken.DeepEquals(info["extent"],new JArray(-180,-85,180,85)))
                throw new InvalidDataException("Unknown Earth elevation grid");
            string checks=Path.Combine(directory,"checksums.json");
            using var stream=File.OpenRead(checks);
            if(Digest(stream)!=(string)info["sha256"])throw new InvalidDataException("Elevation directory checksum");
            hashes=JObject.Parse(File.ReadAllText(checks));
        }

        static int Key(int x,int y)=>y*Columns+(x&(Columns-1));

        public void Request(double x,double south,double halfX,double halfY,double scale)
        {
            int x0=(int)Floor((x-halfX+180)*Columns/360)-1;
            int x1=(int)Floor((x+halfX+180)*Columns/360)+1;
            int y0=Max(0,(int)Floor((south-halfY+85)*Rows/170)-1);
            int y1=Min(Rows-1,(int)Floor((south+halfY+85)*Rows/170)+1);
            if(scale<240 || (x1-x0+1)*(y1-y0+1)>Capacity)
            {
                desired.Clear();
                left=int.MaxValue;
                missing=false;
                return;
            }
            if(left==x0 && right==x1 && top==y0 && bottom==y1)return;
            (left,right,top,bottom)=(x0,x1,y0,y1);
            revision++;
            desired.Clear();
            for(int j=y0;j<=y1;j++)
            for(int i=x0;i<=x1;i++)
            {
                int key=Key(i,j);
                desired.Add(key);
                if(loaded.TryGetValue(key,out var tile))tile.Used=revision;
            }
            double cx=(x+180)*Columns/360,cy=(south+85)*Rows/170;
            double Rank(int key)
            {
                double dx=Abs(key%Columns+.5-cx);
                return Min(dx,Columns-dx)+Abs(key/Columns+.5-cy);
            }
            desired.Sort((a,b)=>Rank(a).CompareTo(Rank(b)));
            Schedule();
        }

        void Schedule()
        {
            missing=false;
            int active=0;
            foreach(var key in desired)
            {
                int row=key/Columns;
                if(loaded.ContainsKey(key)||absent.Contains(key)||failedRows.Contains(row))continue;
                if(jobs.ContainsKey(row))continue;
                if(jobs.Count>=2){missing=true;break;}
                var keys=new List<int>(4);
                foreach(int candidate in desired)
                    if(candidate/Columns==row && !loaded.ContainsKey(candidate) && !absent.Contains(candidate))
                    {
                        keys.Add(candidate);
                        if(keys.Count==4)break;
                    }
                string name=$"terrain/7-{row}.bin";
                string expected=verified.Contains(row)?null:(string)hashes[name];
                if(expected==null && !verified.Contains(row))
                {
                    if(local){foreach(int k in keys)absent.Add(k);}
                    else failedRows.Add(row);
                    continue;
                }
                jobs.Add(row,Task.Run(()=>Read(name,expected,keys)));
                active+=keys.Count;
                if(active>=8){missing=true;break;}
            }
        }

        Batch Read(string name,string expected,List<int> keys)
        {
            var result=new Batch();
            try
            {
                using var file=File.OpenRead(Path.Combine(root,name));
                if(expected!=null && Digest(file)!=expected)throw new InvalidDataException("Checksum "+name);
                using var reader=new BinaryReader(file);
                foreach(int key in keys)
                {
                    file.Position=(key%Columns)*4;
                    long a=reader.ReadUInt32(),b=reader.ReadUInt32();
                    if(local && (a==0 || b==0)){result.Tiles[key]=null;continue;}
                    if(a<4*(Columns+1)||b<=a||b>file.Length||b-a>200000)
                        throw new InvalidDataException("Tile offset "+key);
                    file.Position=a;
                    using var packed=new MemoryStream(reader.ReadBytes((int)(b-a)));
                    using var inflate=new DeflateStream(packed,CompressionMode.Decompress);
                    var bytes=new byte[Side*Side*2];
                    for(int i=0;i<bytes.Length;)
                    {
                        int n=inflate.Read(bytes,i,bytes.Length-i);
                        if(n==0)throw new InvalidDataException("Short tile "+key);
                        i+=n;
                    }
                    if(inflate.ReadByte()!=-1)throw new InvalidDataException("Oversized tile "+key);
                    var tile=new Tile();
                    Buffer.BlockCopy(bytes,0,tile.Samples,0,bytes.Length);
                    result.Tiles.Add(key,tile);
                }
            }
            catch(Exception error){result.Error=name+" "+error.Message;}
            return result;
        }

        public bool Pump(double dt)
        {
            int done=-1;
            foreach(var pair in jobs)
                if(pair.Value.IsCompleted){done=pair.Key;break;}
            if(done>=0)
            {
                var batch=jobs[done].Result;
                jobs.Remove(done);
                if(batch.Error!=null)
                {
                    failedRows.Add(done);
                    UnityEngine.Debug.LogWarning("Using bundled terrain for "+batch.Error);
                }
                else
                {
                    verified.Add(done);
                    foreach(var pair in batch.Tiles)
                    {
                        if(pair.Value==null){absent.Add(pair.Key);continue;}
                        if(!desired.Contains(pair.Key))continue;
                        if(loaded.Count==Capacity)
                        {
                            int victim=-1,oldest=int.MaxValue;
                            foreach(var item in loaded)
                                if(item.Value.Used<oldest){oldest=item.Value.Used;victim=item.Key;}
                            loaded.Remove(victim);
                        }
                        pair.Value.Used=revision;
                        loaded[pair.Key]=pair.Value;
                    }
                }
                Schedule();
            }
            bool changed=false;
            foreach(var key in desired)
            {
                if(!loaded.TryGetValue(key,out var tile)||tile.Fade>=1)continue;
                tile.Fade=Min(1,tile.Fade+dt*5);
                changed=true;
            }
            return changed;
        }

        double Fade(int x,int y)=>loaded.TryGetValue(Key(x,y),out var tile)?tile.Fade:0;
        static double Ramp(double t)=>t>=1?1:t*t*(3-2*t);
        public double Sample(double east,double south,double fallback,double strength)
        {
            if(strength<=0 || left==int.MaxValue || Abs(south)>=85)return fallback;
            double u=(east+180)*Columns/360,v=(south+85)*Rows/170;
            int x=(int)Floor(u),y=(int)v;
            if(!loaded.TryGetValue(Key(x,y),out var tile))return fallback;
            u=(u-x)*256;v=(v-y)*256;
            int i=(int)u,j=(int)v,k=(j+4)*Side+i+4;
            var h=tile.Samples;
            double m=(h[k]+(h[k+1]-h[k])*(u-i))*(1-(v-j))+
                     (h[k+Side]+(h[k+Side+1]-h[k+Side])*(u-i))*(v-j);
            // Fade toward the less ready neighbour along a shared edge.
            // Include the diagonal so all four samples agree at corners.
            double f=tile.Fade;
            int dx=u<128?-1:1,dy=v<128?-1:1;
            double rx=Min(u,256-u)/12,ry=Min(v,256-v)/12;
            if(rx<1)f=Min(f,Fade(x+dx,y)+Ramp(rx));
            if(ry<1)f=Min(f,Fade(x,y+dy)+Ramp(ry));
            if(rx<1 && ry<1)f=Min(f,Fade(x+dx,y+dy)+Ramp(Max(rx,ry)));
            double detail=Min(1,Max(0,m)*2.8*2.8/(255*255));
            return fallback+(detail-fallback)*(strength*Ramp(f));
        }
    }
}
