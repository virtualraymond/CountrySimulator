using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using UnityEngine;
using Debug = UnityEngine.Debug;

#if UNITY_EDITOR
[assembly: System.Runtime.CompilerServices.InternalsVisibleTo("Assembly-CSharp-Editor")]
#endif

namespace Ledger.RealEarth
{
    internal sealed class EarthPackage : IDisposable
    {
        internal EarthGeography Geography { get; private set; }
        internal EarthHeight Relief { get; private set; }
        internal EarthRivers Rivers { get; private set; }
        internal bool WaterPreview { get; private set; }
        internal List<EarthTypePaths.Path> Paths;
        internal int[] Triangles;
        internal List<Indianapolis.Piece> Pieces;
        internal Indianapolis.Batch[] Town;
        internal int Lots;
        internal string StreetError;
        internal EarthImages.StreetImage Masonry, Ground;

        ushort[] index;
        float[] cells;
        Vector4[] edges;
        byte[] land, wash;
        readonly Dictionary<string,Texture2D> textures=new();
        long vectorMs, readMs;
        bool started, disposed;

        EarthPackage() {}

        internal static EarthPackage Read(IEnumerable<JObject> rows,IEnumerable<JObject> nationRows,
            string folder,bool highResolution,JArray waterOverride,CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            return Read(new EarthGeography(rows,nationRows),folder,highResolution,waterOverride,token);
        }

        internal static EarthPackage Read(EarthGeography geography,string folder,bool highResolution,
            JArray waterOverride,CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            var clock=Stopwatch.StartNew();
            var package=new EarthPackage {
                Geography=geography,
                WaterPreview=Environment.GetEnvironmentVariable("LEDGER_WATER_PREVIEW")=="1"
            };
            var heights=Task.Run(()=>
            {
                token.ThrowIfCancellationRequested();
                package.Relief=new EarthHeight(folder,highResolution,token);
            },token);
            var surfaces=Task.Run(()=>
            {
                token.ThrowIfCancellationRequested();
                package.land=EarthImages.Decode(Path.Combine(folder,"land.webp"));
                token.ThrowIfCancellationRequested();
                package.wash=EarthImages.Decode(Path.Combine(folder,"wash.webp"));
            },token);
            var street=Task.Run(()=>
            {
                if(!geography.Towns.Contains("Indianapolis"))return;
                try
                {
                    token.ThrowIfCancellationRequested();
                    package.Pieces=Indianapolis.Read(folder);
                    token.ThrowIfCancellationRequested();
                    package.Masonry=EarthImages.ReadStreet(Path.Combine(folder,"indy-block.png"));
                    token.ThrowIfCancellationRequested();
                    package.Ground=EarthImages.ReadStreet(Path.Combine(folder,"indy-surfaces.png"));
                }
                catch(OperationCanceledException){throw;}
                catch(Exception error)
                {
                    package.StreetError=error.Message;
                    package.Pieces=null;
                    package.Masonry=package.Ground=null;
                }
            },token);
            try
            {
                var water=waterOverride??JArray.Parse(File.ReadAllText(Path.Combine(folder,"water.json")));
                token.ThrowIfCancellationRequested();
                package.index=RegionMap.Index(geography,water,out package.Paths);
                token.ThrowIfCancellationRequested();
                RegionMap.Outlines(geography,water,out package.cells,out package.edges);
                token.ThrowIfCancellationRequested();
                package.Rivers=new EarthRivers(water,package.WaterPreview);
                package.Triangles=EarthTerrain.BuildTriangles();
                package.vectorMs=clock.ElapsedMilliseconds;
            }
            finally
            {
                Task.WhenAll(heights,surfaces,street).GetAwaiter().GetResult();
            }
            token.ThrowIfCancellationRequested();
            package.readMs=clock.ElapsedMilliseconds;
            return package;
        }

        internal void PrepareTown(double population)
        {
            if(Pieces==null)return;
            int count=EarthActivity.IndianapolisLots(population);
            var batches=Indianapolis.BuildTown(count,false);
            Lots=count;
            Town=batches;
        }

        internal IEnumerable<string> Upload()
        {
            if(started || disposed)throw new InvalidOperationException("Earth package already used");
            started=true;
            var timings=new List<string>();
            long total=0;
            var clock=new Stopwatch();
            string Step(string name,Action upload)
            {
                if(disposed)throw new ObjectDisposedException(nameof(EarthPackage));
                clock.Restart();
                upload();
                clock.Stop();
                total+=clock.ElapsedMilliseconds;
                timings.Add($"{name} {clock.Elapsed.TotalMilliseconds:F1}");
                return name;
            }

            yield return Step("index",()=>
            {
                textures.Add("_Index",RegionMap.UploadIndex(index));
                index=null;
            });
            yield return Step("outlines",()=>
            {
                textures.Add("_Cells",RegionMap.UploadCells(cells));
                cells=null;
                textures.Add("_Edges",RegionMap.UploadEdges(edges));
                edges=null;
            });
            yield return Step("height",()=>
            {
                textures.Add("_Height",Relief.Upload());
            });
            yield return Step("land",()=>
            {
                textures.Add("_Land",EarthImages.Surface(land));
                land=null;
            });
            yield return Step("wash",()=>
            {
                textures.Add("_Wash",EarthImages.Surface(wash));
                wash=null;
            });
            if(Pieces!=null)
            {
                yield return Step("masonry",()=>
                {
                    textures.Add("masonry",Masonry.Upload());
                    Masonry=null;
                });
                yield return Step("ground",()=>
                {
                    textures.Add("ground",Ground.Upload());
                    Ground=null;
                });
            }
            Debug.Log("Earth upload ms: "+string.Join(", ",timings));
            Debug.Log($"Earth initialisation ms: vectors {vectorMs}, remaining decode and upload {readMs-vectorMs+total}");
        }

        internal Texture2D Take(string name)
        {
            var texture=textures[name];
            textures.Remove(name);
            return texture;
        }

        public void Dispose()
        {
            if(disposed)return;
            disposed=true;
            foreach(var texture in textures.Values)EarthImages.Release(texture);
            textures.Clear();
            index=null;
            cells=null;
            edges=null;
            land=wash=null;
            Masonry=Ground=null;
            Triangles=null;
            Paths=null;
            Pieces=null;
            Town=null;
            Rivers=null;
            Relief=null;
            Geography=null;
        }
    }
}
