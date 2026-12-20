using System;
using System.Collections.Generic;
using System.Buffers;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using static System.Math;
using UnityEngine;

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
        // The fine grid occupies rows 0..127. Its parent occupies rows 128..191.
        (int left,int right,int top,int bottom) coarse,fine;
        double fineWeight;
        public double Strength {get; private set;}
        public int FineCount {get; private set;}
        public int ParentCount {get; private set;}
        public int Evictions {get; private set;}
        public bool GpuEnabled=>pages!=null;
        Texture2D pages,stage;
        Texture2DArray layers;
        readonly Color32[] table=new Color32[Columns*192];
        readonly ushort[] upload=new ushort[Side*Side];
        bool dirty;

        public int Count=>loaded.Count;
        public int Failures=>failedRows.Count;
        public bool Pending=>jobs.Count>0 || missing;
        bool missing;

        sealed class Tile
        {
            public readonly short[] Samples=new short[Side*Side];
            public int Used;
            public double Fade;
            public int Slot;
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

        static int Key(int x,int y,int shift)
        {
            if(y<0 || y>=(Rows>>shift))return -1;
            return (y+shift*Rows)*Columns+(x&((Columns>>shift)-1));
        }

        public void Bind(Material material)
        {
            if(!SystemInfo.supports2DArrayTextures || SystemInfo.maxTextureArraySlices<Capacity ||
               !SystemInfo.SupportsTextureFormat(TextureFormat.R16) ||
               (SystemInfo.copyTextureSupport & UnityEngine.Rendering.CopyTextureSupport.DifferentTypes)==0)return;
            layers=new Texture2DArray(Side,Side,Capacity,TextureFormat.R16,false,true)
                {filterMode=FilterMode.Bilinear,wrapMode=TextureWrapMode.Clamp};
            layers.Apply(false,true);
            stage=new Texture2D(Side,Side,TextureFormat.R16,false,true);
            pages=new Texture2D(Columns,192,TextureFormat.RGBA32,false,true)
                {filterMode=FilterMode.Point,wrapMode=TextureWrapMode.Clamp};
            material.SetTexture("_Elevation",layers);
            material.SetTexture("_Pages",pages);
            dirty=true;
        }

        public void Release(Action<UnityEngine.Object> release)
        {
            release(layers);release(pages);release(stage);
        }

        void Upload(Tile tile)
        {
            if(!pages)return;
            for(int i=0;i<upload.Length;i++)upload[i]=(ushort)(tile.Samples[i]+32768);
            stage.SetPixelData(upload,0);
            stage.Apply(false);
            Graphics.CopyTexture(stage,0,0,layers,tile.Slot,0);
            dirty=true;
        }

        public void Publish(Material material)
        {
            if(!pages)return;
            if(dirty)
            {
                pages.SetPixelData(table,0);
                pages.Apply(false);
                dirty=false;
            }
            material.SetVector("_ElevationMix",new Vector4((float)Strength,(float)fineWeight,0,0));
        }

        public void Request(double x,double south,double halfX,double halfY,double scale)
        {
            (int left,int right,int top,int bottom) Bounds(int shift)
            {
                int w=Columns>>shift,h=Rows>>shift;
                return ((int)Floor((x-halfX+180)*w/360)-1,(int)Floor((x+halfX+180)*w/360)+1,
                        Max(0,(int)Floor((south-halfY+85)*h/170)-1),Min(h-1,(int)Floor((south+halfY+85)*h/170)+1));
            }
            var parent=Bounds(1);
            var child=Bounds(0);
            int count=(parent.right-parent.left+1)*(parent.bottom-parent.top+1);
            int total=count+(child.right-child.left+1)*(child.bottom-child.top+1);
            bool active=scale>=115 && count<=Capacity;
            bool high=active && scale>=265 && total<=Capacity;
            Strength=active?Ramp(Max(0,(scale-135)/110)):0;
            fineWeight=high?Ramp(Max(0,(scale-310)/160)):0;
            if(!active)parent=default;
            if(!high)child=default;
            if(parent==coarse && child==fine)return;
            coarse=parent;fine=child;
            revision++;
            desired.Clear();
            for(int shift=1;shift>=0;shift--)
            {
                var bounds=shift==0?child:parent;
                if(bounds==default)continue;
                for(int j=bounds.top;j<=bounds.bottom;j++)
                for(int i=bounds.left;i<=bounds.right;i++)
                {
                    int key=Key(i,j,shift);
                    desired.Add(key);
                    if(loaded.TryGetValue(key,out var tile))tile.Used=revision;
                }
            }
            double Rank(int key)
            {
                int shift=key/Columns/Rows;
                int w=Columns>>shift,h=Rows>>shift;
                double dx=Abs(key%Columns+.5-(x+180)*w/360);
                return (Min(dx,w-dx)+Abs(key/Columns%Rows+.5-(south+85)*h/170))*(1<<shift)-shift;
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
                int shift=row/Rows;
                string name=$"terrain/{7-shift}-{row%Rows}.bin";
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
                var bytes=ArrayPool<byte>.Shared.Rent(Side*Side*2);
                try
                {
                    foreach(int key in keys)
                    {
                        file.Position=(key%Columns)*4;
                        long a=reader.ReadUInt32(),b=reader.ReadUInt32();
                        if(local && (a==0 || b==0)){result.Tiles[key]=null;continue;}
                        if(a<4*((Columns>>(key/Columns/Rows))+1)||b<=a||b>file.Length||b-a>200000)
                            throw new InvalidDataException("Tile offset "+key);
                        file.Position=a;
                        using var packed=new MemoryStream(reader.ReadBytes((int)(b-a)));
                        using var inflate=new DeflateStream(packed,CompressionMode.Decompress);
                        const int length=Side*Side*2;
                        for(int i=0;i<length;)
                        {
                            int n=inflate.Read(bytes,i,length-i);
                            if(n==0)throw new InvalidDataException("Short tile "+key);
                            i+=n;
                        }
                        if(inflate.ReadByte()!=-1)throw new InvalidDataException("Oversized tile "+key);
                        var tile=new Tile();
                        Buffer.BlockCopy(bytes,0,tile.Samples,0,length);
                        result.Tiles.Add(key,tile);
                    }
                }
                finally{ArrayPool<byte>.Shared.Return(bytes);}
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
                        pair.Value.Slot=loaded.Count;
                        if(loaded.Count==Capacity)
                        {
                            int victim=-1,oldest=int.MaxValue;
                            foreach(var item in loaded)
                                if(item.Value.Used<oldest){oldest=item.Value.Used;victim=item.Key;}
                            pair.Value.Slot=loaded[victim].Slot;
                            table[victim]=default;
                            if(victim/Columns>=Rows)ParentCount--;else FineCount--;
                            Evictions++;
                            loaded.Remove(victim);
                        }
                        pair.Value.Used=revision;
                        loaded[pair.Key]=pair.Value;
                        if(pair.Key/Columns>=Rows)ParentCount++;else FineCount++;
                        Upload(pair.Value);
                    }
                }
                Schedule();
            }
            bool changed=false;
            foreach(var key in desired)
            {
                if(!loaded.TryGetValue(key,out var tile)||tile.Fade>=1)continue;
                tile.Fade=Min(1,tile.Fade+dt*5);
                table[key]=new Color32((byte)(tile.Slot&255),(byte)(tile.Slot>>8),(byte)Round(255*tile.Fade),255);
                dirty=true;
                changed=true;
            }
            return changed;
        }

        double Fade(int x,int y,int shift)=>loaded.TryGetValue(Key(x,y,shift),out var tile)?tile.Fade:0;
        static double Ramp(double t)=>t>=1?1:t*t*(3-2*t);
        public double Sample(double east,double south,double fallback)
        {
            if(Strength<=0 || Abs(south)>=85)return fallback;
            // A fully resident fine tile needs no second set of lookups.
            double weight=0;
            double child=fineWeight>0?Level(east,south,0,out weight):0;
            weight*=fineWeight;
            if(weight>=1)return child;
            double parent=Level(east,south,1,out double ready);
            double coarseHeight=fallback+(parent-fallback)*(Strength*ready);
            return coarseHeight+(child-coarseHeight)*weight;
        }

        double Level(double east,double south,int shift,out double ready)
        {
            double u=(east+180)*(Columns>>shift)/360,v=(south+85)*(Rows>>shift)/170;
            int x=(int)Floor(u),y=(int)v;
            if(!loaded.TryGetValue(Key(x,y,shift),out var tile)){ready=0;return 0;}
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
            if(rx<1)f=Min(f,Fade(x+dx,y,shift)+Ramp(rx));
            if(ry<1)f=Min(f,Fade(x,y+dy,shift)+Ramp(ry));
            if(rx<1 && ry<1)f=Min(f,Fade(x+dx,y+dy,shift)+Ramp(Max(rx,ry)));
            double detail=Min(1,Max(0,m)*2.8*2.8/(255*255));
            ready=Ramp(f);
            return detail;
        }
    }
}
