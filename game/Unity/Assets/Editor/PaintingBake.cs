using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Ledger.Player;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;

namespace Ledger.Editor
{
    // Turns interface.json pictures into one GPU-ready pack. Batch mode:
    // -executeMethod Ledger.Editor.PaintingBake.Bake or .Check
    public static class PaintingBake
    {
        const bool UseBC7=true;
        const double MinPsnr=45;
        const int MaxAlphaError=2,LargeArea=512*512,Alignment=16;
        const string Content="Assets/StreamingAssets/Ledger";
        const string Report="Logs/paintings-report.txt";

        struct Variant
        {
            internal string key,path;
            internal int width,height;
            internal bool native,method,gilded;
        }

        // Pack order: the loading-screen warmup, then everything else by key.
        static List<Variant> Variants(JObject catalog)
        {
            var all=new Dictionary<string,Variant>(StringComparer.Ordinal);
            var rest=new List<string>();
            void Add(Variant v)
            {
                if(!all.TryGetValue(v.key,out var old))
                {
                    all.Add(v.key,v);
                    rest.Add(v.key);
                }
                else if(old.native!=v.native || old.method!=v.method || old.width!=v.width || old.height!=v.height)
                    throw new InvalidDataException("One picture file needs two processings: "+v.key);
            }
            foreach(var entry in catalog.Properties().OrderBy(p=>p.Name.Split('-')[0],StringComparer.Ordinal)
                .ThenBy(p=>p.Name,StringComparer.Ordinal))
            {
                var choices=(JArray)entry.Value;
                bool method=entry.Name.StartsWith("pm-",StringComparison.Ordinal);
                for(int i=0;i<choices.Count;i++)
                {
                    var file=choices[i];
                    var v=new Variant{path=(string)file[0],width=(int)file[1],height=(int)file[2],
                        native=i>0 && i<choices.Count-1,method=method};
                    v.key=v.path;
                    Add(v);
                }
                if(!CampaignScreen.GildedPainting(entry.Name) || choices.Count==0)continue;
                var small=choices[0];
                Add(new Variant{key="gilded/"+(string)small[0],path=(string)small[0],width=(int)small[1],
                    height=(int)small[2],method=method,gilded=true});
            }
            var order=CampaignScreen.WarmupPaintings(catalog);
            var front=new HashSet<string>(order,StringComparer.Ordinal);
            order.AddRange(rest.Where(key=>!front.Contains(key)));
            return order.Select(key=>all[key]).ToList();
        }

        // Exactly the texture the player built from a source file before packing.
        static Texture2D Reference(string folder,in Variant v,out byte[] level0)
        {
            int w=v.width,h=v.height;
            level0=CampaignScreen.PaintingPixels(Path.Combine(folder,v.path),v.method,v.gilded,ref w,ref h);
            var texture=new Texture2D(w,h,TextureFormat.RGBA32,!v.native);
            texture.SetPixelData(level0,0);
            texture.Apply(!v.native,false);
            return texture;
        }

        // The editor compressor rejects mipmapped non-power-of-two pictures, so each
        // level is compressed alone, padded out to whole 4x4 blocks.
        static byte[] CompressLevels(Texture2D source)
        {
            var blocks=new MemoryStream();
            for(int mip=0;mip<source.mipmapCount;mip++)
            {
                int w=Math.Max(1,source.width>>mip),h=Math.Max(1,source.height>>mip);
                int wide=(w+3)&~3,high=(h+3)&~3;
                var level=new Texture2D(wide,high,TextureFormat.RGBA32,false);
                try
                {
                    var from=source.GetPixelData<Color32>(mip);
                    var to=level.GetPixelData<Color32>(0);
                    for(int y=0;y<high;y++)
                    for(int x=0;x<wide;x++)
                        to[y*wide+x]=from[Math.Min(y,h-1)*w+Math.Min(x,w-1)];
                    EditorUtility.CompressTexture(level,TextureFormat.BC7,TextureCompressionQuality.Best);
                    if(level.format!=TextureFormat.BC7)throw new InvalidOperationException("BC7 compression failed");
                    blocks.Write(level.GetRawTextureData());
                }
                finally { UnityEngine.Object.DestroyImmediate(level); }
            }
            return blocks.ToArray();
        }

        static Color32[] Level0(byte[] data,int w,int h,TextureFormat format,int mips)
        {
            var texture=new Texture2D(w,h,format,mips,false);
            try
            {
                texture.LoadRawTextureData(data);
                return texture.GetPixels32(0);
            }
            finally { UnityEngine.Object.DestroyImmediate(texture); }
        }

        static string SourceHash(string content,List<Variant> variants)
        {
            using var hash=IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            hash.AppendData(Encoding.UTF8.GetBytes(PaintingPack.Version+" "+UseBC7+" "+Application.unityVersion));
            hash.AppendData(File.ReadAllBytes(Path.Combine(content,"interface.json")));
            foreach(string path in variants.Select(v=>v.path).Distinct())
                hash.AppendData(File.ReadAllBytes(Path.Combine(content,"Paintings",path)));
            return BitConverter.ToString(hash.GetHashAndReset()).Replace("-","").ToLowerInvariant();
        }

        static (double psnr,int alpha) Compare(byte[] rgba,Color32[] other)
        {
            double error=0,weight=0;
            int alpha=0;
            for(int p=0,i=0;p<other.Length;p++,i+=4)
            {
                var c=other[p];
                int a=rgba[i+3],r=rgba[i]-c.r,g=rgba[i+1]-c.g,b=rgba[i+2]-c.b;
                error+=(double)a*(r*r+g*g+b*b);
                weight+=3.0*a;
                alpha=Math.Max(alpha,Math.Abs(a-c.a));
            }
            return (error==0?999:10*Math.Log10(255.0*255*weight/error),alpha);
        }

        static bool Passes((double psnr,int alpha) score) => score.psnr>=MinPsnr && score.alpha<=MaxAlphaError;

        [MenuItem("Ledger/Bake paintings")]
        public static void Bake()
        {
            var catalog=JObject.Parse(File.ReadAllText(Path.Combine(Content,"interface.json")));
            var variants=Variants(catalog);
            string folder=Path.Combine(Content,"Paintings");
            string data=Path.Combine(folder,PaintingPack.DataFile),index=Path.Combine(folder,PaintingPack.IndexFile);
            string hash=SourceHash(Content,variants);
            if(File.Exists(index) && File.Exists(data))
            {
                var old=JObject.Parse(File.ReadAllText(index));
                if((string)old["hash"]==hash && (long)old["bytes"]==new FileInfo(data).Length)
                {
                    Debug.Log("Paintings pack is current: "+variants.Count+" entries");
                    return;
                }
            }
            // No index means no pack, so an interrupted bake is never read.
            File.Delete(index);
            var entries=new JObject();
            var report=new StringBuilder();
            var padding=new byte[Alignment];
            long rgbaBytes=0,bytes;
            int large=0,compressed=0;
            double lowest=double.MaxValue;
            using(var stream=File.Create(data))
                foreach(var v in variants)
                {
                    var texture=Reference(folder,v,out var level0);
                    try
                    {
                        int w=texture.width,h=texture.height,mips=texture.mipmapCount;
                        var raw=texture.GetRawTextureData();
                        rgbaBytes+=raw.Length;
                        var format=TextureFormat.RGBA32;
                        if(w>=256 && h>=256 && w*h>=LargeArea)
                        {
                            large++;
                            string outcome="RGBA32";
                            if(UseBC7 && w%4==0 && h%4==0)
                            {
                                var blocks=CompressLevels(texture);
                                var score=Compare(level0,Level0(blocks,w,h,TextureFormat.BC7,mips));
                                if(Passes(score))
                                {
                                    raw=blocks;
                                    format=TextureFormat.BC7;
                                    compressed++;
                                    lowest=Math.Min(lowest,score.psnr);
                                }
                                outcome=$"PSNR {score.psnr:F2} dB, alpha error {score.alpha}, {format}";
                            }
                            report.AppendLine($"{v.key} {w}x{h} {outcome}");
                        }
                        stream.Write(padding,0,(int)((Alignment-stream.Position%Alignment)%Alignment));
                        entries.Add(v.key,new JArray(stream.Position,raw.Length,w,h,mips,(int)format));
                        stream.Write(raw,0,raw.Length);
                    }
                    finally { UnityEngine.Object.DestroyImmediate(texture); }
                }
            bytes=new FileInfo(data).Length;
            File.WriteAllText(index,new JObject{["version"]=PaintingPack.Version,["hash"]=hash,["bytes"]=bytes,
                ["entries"]=entries}.ToString(Formatting.None));
            string summary=$"Paintings pack: {variants.Count} entries, {large} large, {compressed} BC7"+
                (compressed>0?$" (lowest accepted PSNR {lowest:F2} dB)":"")+
                $", {bytes} bytes ({rgbaBytes} as RGBA32 only)";
            Directory.CreateDirectory(Path.GetDirectoryName(Report));
            File.WriteAllText(Report,summary+"\n"+report);
            Debug.Log(summary);
        }

        // Compare every catalog entry with today's decode path. With a graphics
        // device, also load it all through the player's loader and read it back.
        public static void Check()
        {
            var catalog=JObject.Parse(File.ReadAllText(Path.Combine(Content,"interface.json")));
            var variants=Variants(catalog);
            string folder=Path.Combine(Content,"Paintings");
            var entries=(JObject)JObject.Parse(File.ReadAllText(Path.Combine(folder,PaintingPack.IndexFile)))["entries"];
            if(entries.Count!=variants.Count)throw new InvalidDataException("Entry count differs");
            var stored=new Dictionary<string,byte[]>(StringComparer.Ordinal);
            using(var stream=File.OpenRead(Path.Combine(folder,PaintingPack.DataFile)))
                foreach(var item in entries.Properties())
                {
                    var bytes=new byte[(int)item.Value[1]];
                    stream.Position=(long)item.Value[0];
                    for(int at=0,read;at<bytes.Length;at+=read)
                        if((read=stream.Read(bytes,at,bytes.Length-at))==0)throw new EndOfStreamException(item.Name);
                    stored.Add(item.Name,bytes);
                }
            int identical=0,gated=0,mipped=0;
            double lowest=double.MaxValue;
            foreach(var v in variants)
            {
                var texture=Reference(folder,v,out var level0);
                try
                {
                    var e=(JArray)entries[v.key];
                    var format=(TextureFormat)(int)e[5];
                    if((int)e[2]!=texture.width || (int)e[3]!=texture.height || (int)e[4]!=texture.mipmapCount)
                        throw new InvalidDataException("Shape differs: "+v.key);
                    if(texture.mipmapCount>1)mipped++;
                    if(format==TextureFormat.RGBA32)
                    {
                        if(!texture.GetRawTextureData().SequenceEqual(stored[v.key]))
                            throw new InvalidDataException("Bytes differ: "+v.key);
                        identical++;
                        continue;
                    }
                    var score=Compare(level0,Level0(stored[v.key],texture.width,texture.height,format,texture.mipmapCount));
                    if(!Passes(score))throw new InvalidDataException("Below the gate: "+v.key);
                    lowest=Math.Min(lowest,score.psnr);
                    gated++;
                }
                finally { UnityEngine.Object.DestroyImmediate(texture); }
            }
            Debug.Log($"Paintings check: {variants.Count} entries, {identical} byte-identical over all mips, "+
                $"{gated} BC7 within the gate"+(gated>0?$" (lowest PSNR {lowest:F2} dB)":"")+$", {mipped} mipped");
            if(SystemInfo.graphicsDeviceType==GraphicsDeviceType.Null)
                Debug.Log("Paintings loader check skipped: no graphics device");
            else CheckLoader(folder,variants,stored,CampaignScreen.WarmupPaintings(catalog));
        }

        static void CompareGpu(string key,Texture2D texture,byte[] stored)
        {
            int offset=0;
            for(int mip=0;mip<texture.mipmapCount;mip++)
            {
                var request=AsyncGPUReadback.Request(texture,mip);
                request.WaitForCompletion();
                if(request.hasError)throw new InvalidDataException("Readback failed: "+key);
                var data=request.GetData<byte>();
                for(int i=0;i<data.Length;i++)
                    if(data[i]!=stored[offset+i])throw new InvalidDataException("Loaded bytes differ: "+key+" mip "+mip);
                offset+=data.Length;
            }
            if(offset!=stored.Length)throw new InvalidDataException("Loaded size differs: "+key);
        }

        // Compressed textures cannot be read back. Copy each level's 16-byte blocks
        // to a 128-bit target of the same block count and read that instead.
        static void CompareGpuBlocks(string key,Texture2D texture,byte[] stored)
        {
            int offset=0;
            for(int mip=0;mip<texture.mipmapCount;mip++)
            {
                int wide=(Math.Max(1,texture.width>>mip)+3)/4,high=(Math.Max(1,texture.height>>mip)+3)/4;
                var blocks=new RenderTexture(wide,high,0,UnityEngine.Experimental.Rendering.GraphicsFormat.R32G32B32A32_SFloat);
                try
                {
                    blocks.Create();
                    Graphics.CopyTexture(texture,0,mip,blocks,0,0);
                    var request=AsyncGPUReadback.Request(blocks,0);
                    request.WaitForCompletion();
                    if(request.hasError)throw new InvalidDataException("Readback failed: "+key);
                    var data=request.GetData<byte>();
                    for(int i=0;i<data.Length;i++)
                        if(data[i]!=stored[offset+i])throw new InvalidDataException("Loaded blocks differ: "+key+" mip "+mip);
                    offset+=data.Length;
                }
                finally { UnityEngine.Object.DestroyImmediate(blocks); }
            }
            if(offset!=stored.Length)throw new InvalidDataException("Loaded size differs: "+key);
        }

        static void CheckLoader(string folder,List<Variant> variants,Dictionary<string,byte[]> stored,List<string> front)
        {
            var cache=new Dictionary<string,Texture2D>(StringComparer.Ordinal);
            var keys=variants.Select(v=>v.key).ToList();
            var pack=PaintingPack.Open(folder,cache)??throw new InvalidDataException("Pack did not open");
            var clock=System.Diagnostics.Stopwatch.StartNew();
            void Run(PaintingPack.Load load)
            {
                while(load.Step())
                    if(clock.Elapsed.TotalMinutes>2)throw new TimeoutException("Painting reads never finished");
            }
            void Drive(PaintingPack.Load load)
            {
                Run(load);
                load.Dispose();
            }
            void Clear()
            {
                foreach(var texture in cache.Values)UnityEngine.Object.DestroyImmediate(texture);
                cache.Clear();
            }
            try
            {
                // Dispose with reads in flight.
                var early=pack.Prepare(keys);
                early.Step();
                early.Dispose();
                Clear();
                // Demand a prepared picture, then one never prepared, then finish the list.
                var load=pack.Prepare(keys.Take(keys.Count/2).ToList(),null,1);
                load.Step();
                foreach(string key in new[]{keys[0],keys[1],keys[keys.Count-1]})
                    if(!pack.Take(key))throw new InvalidDataException("Demand load failed: "+key);
                Drive(load);
                if(!load.Front.IsCompleted)throw new InvalidDataException("Front never completed");
                var all=pack.PrepareAll(front);
                all.Hurry();
                Run(all);
                // Checked before Dispose, which completes both.
                if(!all.Front.IsCompleted || !all.All.IsCompleted)
                    throw new InvalidDataException("Whole-pack load never completed");
                all.Dispose();
                if(cache.Count!=keys.Count)throw new InvalidDataException($"Loader produced {cache.Count} of {keys.Count}");
                int same=0;
                foreach(string key in keys)
                {
                    var texture=cache[key];
                    if(texture.format==TextureFormat.RGBA32)CompareGpu(key,texture,stored[key]);
                    else CompareGpuBlocks(key,texture,stored[key]);
                    same++;
                }
                Debug.Log($"Paintings loader check: {same} textures match the pack on the GPU, all mips");
            }
            finally
            {
                pack.Dispose();
                Clear();
            }
        }
    }
}
