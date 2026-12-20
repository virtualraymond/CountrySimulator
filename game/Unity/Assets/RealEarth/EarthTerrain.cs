using System;
using System.Collections.Generic;
using System.IO;
using UnityEngine;
using static System.Math;
using Point = Ledger.RealEarth.EarthCamera.Point;

namespace Ledger.RealEarth
{
    // Reuse one grid and one material across the entire atlas-to-ground trip.
    public sealed class EarthTerrain : IDisposable
    {
        const int Columns=288, Rows=184;
        readonly Mesh mesh = new Mesh { name="Earth surface" };
        readonly GameObject root;
        readonly Material material;
        readonly List<Texture2D> maps = new List<Texture2D>();
        readonly Vector3[] points=new Vector3[(Columns+1)*(Rows+1)];
        readonly Vector2[] uv=new Vector2[(Columns+1)*(Rows+1)];
        readonly EarthHeight relief;
        readonly EarthElevation elevation;
        public int DetailTiles=>elevation?.Count??0;
        public bool DetailPending=>elevation?.Pending??false;
        public int FailedRows=>elevation?.Failures??0;
        public int FineTiles=>elevation?.FineCount??0;
        public int ParentTiles=>elevation?.ParentCount??0;
        public int EvictedTiles=>elevation?.Evictions??0;
        public bool GpuElevation=>elevation?.GpuEnabled??false;
        readonly EarthRivers rivers;
        readonly EarthLabels labels;
        int chosen=-1,hovered=-1;
        public int LabelCount=>labels?.Count??0;
        double amplitude;
        readonly string source;
        readonly Light sun;
        Indianapolis block;
        readonly bool hasStreet;
        readonly double openingPopulation;
        public Point Street {get;}
        public bool StreetLoaded => block!=null;
        Point? cursor;
        readonly EarthView view;
        readonly Texture2D palette;
        readonly Color32[] political;
        public EarthCamera Camera => view.State;
        public readonly EarthGeography Geography;

        public EarthTerrain(EarthView view, Camera target, EarthGeography geography, IReadOnlyList<string> nations,
            string folder,int width,int height,string detailFolder=null,Newtonsoft.Json.Linq.JArray waterOverride=null)
        {
            this.view=view;
            Geography=geography;
            source=folder;
            int indy=geography.Towns.IndexOf("Indianapolis");
            hasStreet=indy>=0;
            if(hasStreet)
            {
                openingPopulation=geography.OpeningPopulation[indy];
                var town=geography.Centers[indy];
                Street=new Point(town.X-.01888,town.Y+.02117);
            }
            root=new GameObject("Real Earth",typeof(MeshFilter),typeof(MeshRenderer));
            try
            {
                root.transform.localScale=Vector3.one*EarthView.UnitsPerPixel;
                var lightObject=new GameObject("Afternoon",typeof(Light));
                lightObject.transform.SetParent(root.transform,false);
                sun=lightObject.GetComponent<Light>();
                sun.type=LightType.Directional;
                sun.transform.rotation=Quaternion.LookRotation(new Vector3(1,-1.25f,-.65f));
                sun.shadows=LightShadows.Soft;
                sun.shadowStrength=.82f;
                sun.shadowCustomResolution=4096;
                sun.shadowBias=.025f;
                sun.shadowNormalBias=.12f;
                sun.intensity=.88f;
                sun.enabled=false;
                material=new Material(Resources.Load<Shader>("EarthTerrain"));
                root.GetComponent<MeshRenderer>().sharedMaterial=material;
                root.GetComponent<MeshRenderer>().shadowCastingMode=UnityEngine.Rendering.ShadowCastingMode.Off;
                root.GetComponent<MeshFilter>().sharedMesh=mesh;
                var clock=System.Diagnostics.Stopwatch.StartNew();
                bool high=SystemInfo.maxTextureSize>=16384;
                var climate=System.Threading.Tasks.Task.Run(ReadClimate);
                var heights=System.Threading.Tasks.Task.Run(()=>new EarthHeight(folder,high));
                var land=System.Threading.Tasks.Task.Run(()=>EarthImages.Decode(Path.Combine(folder,"land.webp")));
                var wash=System.Threading.Tasks.Task.Run(()=>EarthImages.Decode(Path.Combine(folder,"wash.webp")));
                elevation=EarthElevation.Open(detailFolder);
                if(elevation!=null){elevation.Bind(material);view.Refresh=Refresh;}
                var water=waterOverride??Newtonsoft.Json.Linq.JArray.Parse(File.ReadAllText(Path.Combine(folder,"water.json")));
                Set("_Index",RegionMap.Index(geography,water,out var paths));
                RegionMap.Outlines(geography,water,Set);
                BindCoast(folder);
                BindClimate(climate.GetAwaiter().GetResult());
                bool waterPreview=Environment.GetEnvironmentVariable("LEDGER_WATER_PREVIEW")=="1";
                material.SetFloat("_WaterPreview",waterPreview?1:0);
                rivers=new EarthRivers(water,waterPreview);
                long shapeMs=clock.ElapsedMilliseconds;
                relief=heights.GetAwaiter().GetResult();
                if(relief.Fallback!=null)Debug.LogWarning("Using compact Earth relief. "+relief.Fallback);
                Set("_Height",relief.Upload());
                Set("_Land",EarthImages.Surface(land.GetAwaiter().GetResult()));
                Set("_Wash",EarthImages.Surface(wash.GetAwaiter().GetResult()));
                Debug.Log($"Earth initialisation ms: vectors {shapeMs}, remaining decode and upload {clock.ElapsedMilliseconds-shapeMs}");
                var streams=new GameObject("Watercourses",typeof(MeshFilter),typeof(MeshRenderer));
                streams.transform.SetParent(root.transform,false);
                streams.GetComponent<MeshFilter>().sharedMesh=rivers.Mesh;
                streams.GetComponent<MeshRenderer>().sharedMaterial=material;
                palette=new Texture2D(1024,1,TextureFormat.RGBA32,false,true);
                palette.filterMode=FilterMode.Point;
                Set("_Palette",palette);
                political=RegionMap.Colors(geography,nations);
                SetOverlay(null);
                Select(-1);
                view.Bind(target,new EarthCamera(width,height,(east,south) =>
                    Abs(south)>85 ? 0 : Sample(east,south)*Blend*Min(.55,110/Camera.Scale)));
                labels=new EarthLabels(target,geography,paths);
                Camera.PointerMoved=Hover;
                Camera.SurfaceChanged=mix=>material.SetFloat("_Blend",(float)mix);
                var triangles=new int[Columns*Rows*6];
                for(int j=0,t=0;j<Rows;j++)
                for(int i=0;i<Columns;i++)
                {
                    int a=j*(Columns+1)+i, b=a+Columns+1;
                    triangles[t++]=a;triangles[t++]=a+1;triangles[t++]=b;
                    triangles[t++]=b;triangles[t++]=a+1;triangles[t++]=b+1;
                }
                // Prepare the approved prototype while the map opens, before accepting input.
                if(hasStreet)
                {
                    var prep=System.Diagnostics.Stopwatch.StartNew();
                    try
                    {
                        block=new Indianapolis(source,root.transform,openingPopulation);
                        block.Hide();
                        Debug.Log($"Real Earth street preparation {prep.ElapsedMilliseconds} ms");
                        material.SetTexture("_Ground",block.Ground);
                    }
                    catch(Exception error){Debug.LogWarning("Indianapolis unavailable: "+error.Message);}
                }
                mesh.MarkDynamic();
                Draw();
                // Unity may substitute UV0 for a missing UV1. Explicitly mark the
                // surface as non-river even when no river draw is scheduled.
                mesh.uv2=new Vector2[points.Length];
                mesh.triangles=triangles;
                if(block!=null && Application.isPlaying && Environment.GetEnvironmentVariable("LEDGER_SKIP_LIGHTING_PREP")!="1")
                    PrepareLighting(target);
            }
            catch { Dispose();throw; }
        }

        // Exercise the real shadow caster, terrain receiver and foliage passes
        // before the map accepts input. No camera movement, tile requests or
        // screen presentation. Keep the graphics context and shaders in use.
        void PrepareLighting(Camera sourceCamera)
        {
            var clock=System.Diagnostics.Stopwatch.StartNew();
            var previous=RenderTexture.active;
            var warm=new GameObject("Earth lighting preparation",typeof(Camera));
            var probe=warm.GetComponent<Camera>();
            probe.enabled=false;
            var texture=RenderTexture.GetTemporary(128,72,24);
            try
            {
                probe.CopyFrom(sourceCamera);
                probe.enabled=false;
                probe.targetTexture=texture;
                probe.aspect=128f/72;
                probe.clearFlags=CameraClearFlags.SolidColor;
                var rotation=Quaternion.Euler(50,0,0);
                probe.transform.SetPositionAndRotation(rotation*Vector3.back*10,rotation);
                probe.nearClipPlane=.05f;
                probe.farClipPlane=40;
                block.Position(new Vector3(0,4,0),2,1);
                sun.enabled=true;
                probe.Render();
            }
            finally
            {
                sun.enabled=false;
                block.Hide();
                RenderTexture.active=previous;
                probe.targetTexture=null;
                RenderTexture.ReleaseTemporary(texture);
                Release(warm);
            }
            Debug.Log($"Real Earth lighting submission {clock.ElapsedMilliseconds} ms");
        }

        public bool StreetVisible=>sun.enabled;

        void Hover(Point? pixel)
        {
            cursor=pixel;
            int index=pixel.HasValue?Geography.Pick(Camera.Ground(pixel.Value)):-1;
            hovered=index;
            material.SetFloat("_Hover",index<0?-1:index+1);
        }

        public void Select(int state)
        {
            chosen=state;
            material.SetFloat("_Selected",state<0?-1:state+1);
            labels?.Draw(Camera,chosen,hovered);
        }
        public void SetOverlay(Color32[] stateColors)
        {
            if(stateColors!=null && stateColors.Length!=Geography.Ids.Count)throw new ArgumentException("State count");
            var colors=(Color32[])political.Clone();
            if(stateColors!=null)for(int i=0;i<stateColors.Length;i++)
            {
                var c=stateColors[i];c.a=political[i+1].a;colors[i+1]=c;
            }
            palette.SetPixels32(colors);
            palette.Apply(false);
            material.SetFloat("_Overlay",stateColors==null?0:1);
        }

        // Private development overlay. Only the physical view reads it.
        // A stale, missing or corrupt package leaves the normal vectors intact.
        public bool ClimateReady { get; private set; }

        static byte[] ReadClimate()
        {
            string path=Environment.GetEnvironmentVariable("LEDGER_CLIMATE");
            if(string.IsNullOrEmpty(path))return null;
            try
            {
                var info=Newtonsoft.Json.Linq.JObject.Parse(File.ReadAllText(Path.Combine(path,"manifest.json")));
                var file=new FileInfo(Path.Combine(path,"climate.bin"));
                if((int)info["version"]!=1 || (int)info["width"]!=7200 || (int)info["height"]!=3600 ||
                   file.Length!=7200*3600*4)throw new InvalidDataException("Incompatible climate grid");
                var bytes=File.ReadAllBytes(file.FullName);
                using var hash=System.Security.Cryptography.SHA256.Create();
                if(BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-","").ToLowerInvariant()!=(string)info["sha256"])
                    throw new InvalidDataException("Climate checksum");
                return bytes;
            }
            catch(Exception ex) when(!(ex is OutOfMemoryException))
            {
                Debug.LogWarning("Using bundled pigments. "+ex.Message);
                return null;
            }
        }

        void BindClimate(byte[] bytes)
        {
            if(bytes==null || SystemInfo.maxTextureSize<7200)return;
            var tex=new Texture2D(7200,3600,TextureFormat.RGBA32,true,true)
            {
                wrapModeU=TextureWrapMode.Repeat,wrapModeV=TextureWrapMode.Clamp,
                filterMode=FilterMode.Trilinear
            };
            Set("_Climate",tex);
            tex.SetPixelData(bytes,0);
            tex.Apply(true,true);
            material.SetFloat("_ClimateActive",1);
            ClimateReady=true;
        }

        public bool CoastReady { get; private set; }
        void BindCoast(string folder)
        {
            string path=Environment.GetEnvironmentVariable("LEDGER_COAST");
            if(string.IsNullOrEmpty(path))return;
            try
            {
                const int grid=2880*1360*4;
                string Digest(byte[] b)
                {
                    using var hash=System.Security.Cryptography.SHA256.Create();
                    return BitConverter.ToString(hash.ComputeHash(b)).Replace("-","").ToLowerInvariant();
                }
                var info=Newtonsoft.Json.Linq.JObject.Parse(File.ReadAllText(Path.Combine(path,"manifest.json")));
                var file=new FileInfo(Path.Combine(path,"coast.bin"));
                if((int)info["version"]!=1 || file.Length!=(long)info["bytes"] ||
                   file.Length<=grid || (file.Length-grid)%(4096*8)!=0 || file.Length>grid+4096*4096*8 ||
                   Digest(File.ReadAllBytes(Path.Combine(folder,"water.json")))!=(string)info["water"] ||
                   !SystemInfo.SupportsTextureFormat(TextureFormat.RGBA64))
                    throw new InvalidDataException("Incompatible shoreline package");
                var bytes=File.ReadAllBytes(file.FullName);
                if(Digest(bytes)!=(string)info["sha256"])throw new InvalidDataException("Shoreline checksum");
                void Upload(string property,int w,int h,TextureFormat format,int offset)
                {
                    var tex=new Texture2D(w,h,format,false,true){filterMode=FilterMode.Point};
                    tex.SetPixelData(bytes,0,offset);
                    tex.Apply(false,true);
                    Set(property,tex);
                }
                Upload("_CoastGrid",2880,1360,TextureFormat.RFloat,0);
                Upload("_CoastEdges",4096,(bytes.Length-grid)/(4096*8),TextureFormat.RGBA64,grid);
                material.SetFloat("_CoastActive",1);
                CoastReady=true;
            }
            catch(Exception ex) when(!(ex is OutOfMemoryException))
            {
                Debug.LogWarning("Using bundled shorelines. "+ex.Message);
            }
        }
        void Set(string key,Texture2D tex)
        {
            maps.Add(tex);
            material.SetTexture(key,tex);
        }

        double Blend
        {
            get
            {
                double t=Min(1,Max(0,Log(Camera.Zoom/2.7,2)/1.9));
                return t*t*(3-2*t);
            }
        }
        int pumpedFrame=-1;
        bool Pump(double dt)
        {
            if(elevation==null)return false;
            if(Application.isPlaying)
            {
                if(pumpedFrame==Time.frameCount)return false;
                pumpedFrame=Time.frameCount;
            }
            return elevation.Pump(Camera.ReducedMotion?1:dt);
        }

        public void Refresh(double dt)
        {
            if(Pump(dt))Draw();
        }

        double Sample(double x,double south)
        {
            double bundled=relief.HeightAt(x,south);
            return elevation==null ? bundled : elevation.Sample(x,south,bundled);
        }

        double Height(double x,double south)
        {
            return amplitude==0 || Abs(south)>85 ? 0 : Sample(x,south)*amplitude;
        }

        // The camera projection separates across axes. Reuse one longitude
        // per column and one inverse projection per row across the entire grid.
        readonly double[] longitude=new double[Columns+1],latitude=new double[Rows+1];
        readonly float[] localX=new float[Columns+1],localZ=new float[Rows+1],mapU=new float[Columns+1];
        void FillGrid(double halfX,double halfY,double k)
        {
            var camera=Camera;
            double center=camera.Ordinate(camera.South);
            for(int i=0;i<=Columns;i++)
            {
                double dx=halfX*(2.0*i/Columns-1);
                longitude[i]=camera.X+dx;
                localX[i]=(float)(dx*k);
                mapU[i]=(float)(longitude[i]/360+.5);
            }
            for(int j=0;j<=Rows;j++)
            {
                double dy=halfY*(2.0*j/Rows-1);
                latitude[j]=camera.LatitudeAt(center+dy);
                localZ[j]=(float)(-dy*k);
            }
            for(int j=0,p=0;j<=Rows;j++)
            {
                double south=latitude[j];
                float v=(float)(south/170+.5);
                for(int i=0;i<=Columns;i++,p++)
                {
                    points[p]=new Vector3(localX[i],(float)(Height(longitude[i],south)*k),localZ[j]);
                    uv[p]=new Vector2(mapU[i],v);
                }
            }
        }

        // Optional standalone replay markers. No timer or allocation in normal play.
        public Action<int> DrawMarker { get; set; }
        public void Draw()
        {
            view.Apply();
            Hover(cursor);
            double k=Camera.Scale;
            amplitude=Blend*Min(.55,110/k);
            double pitch=Camera.Pitch*PI/180;
            double far=1/(1-Tan(pitch)*Tan(EarthCamera.FieldOfView*PI/360));
            double halfX=Camera.Width*.52*far/k,halfY=(Camera.Height*.52*far/Cos(pitch)+120)/k;
            elevation?.Request(Camera.X,Camera.South,halfX,halfY,k);
            // Moving frames incorporate new samples before rebuilding the grid.
            // LateUpdate only needs to repaint while the camera is idle.
            if(Application.isPlaying)Pump(Time.unscaledDeltaTime);
            elevation?.Publish(material);
            DrawMarker?.Invoke(0);
            FillGrid(halfX,halfY,k);
            DrawMarker?.Invoke(1);
            double east=Abs(EarthCamera.Wrap(Street.X-Camera.X)),southDistance=Abs(Street.Y-Camera.South);
            bool near=hasStreet && k>78 && east<halfX+9 && southDistance<halfY+9;
            bool visible=near && k>370 && east<halfX+.56 && southDistance<halfY+.56;
            sun.enabled=visible && block!=null;
            material.SetFloat("_Close",near && block!=null ? Mathf.SmoothStep(0,1,Mathf.InverseLerp(6.2f,8.3f,Mathf.Log((float)k,2))):0);
            if(near && block!=null)
            {
                var position=view.Local(Street.X,Street.Y,Height(Street.X,Street.Y)+.00003);
                float metres=(float)(k*.00048);
                material.SetVector("_Block",new Vector4(position.x,position.z,1/(metres*EarthView.UnitsPerPixel),0));
                if(visible)block.Position(position/EarthView.UnitsPerPixel,metres,Mathf.SmoothStep(0,1,Mathf.InverseLerp(370,1690,(float)k)));
                else block.Hide();
            }
            else block?.Hide();
            DrawMarker?.Invoke(2);
            rivers.Update(Camera,halfX,halfY,Height);
            DrawMarker?.Invoke(3);
            mesh.vertices=points;
            mesh.uv=uv;
            mesh.RecalculateBounds();
            DrawMarker?.Invoke(4);
            labels.Draw(Camera,chosen,hovered);
            material.SetFloat("_North",(float)Camera.LatitudeAt(Camera.PaperCenter-Camera.PaperRadius));
            material.SetFloat("_South",(float)Camera.LatitudeAt(Camera.PaperCenter+Camera.PaperRadius));
            material.SetFloat("_Scale",(float)k);
            material.SetFloat("_Blend",(float)Camera.TerrainMix);
            material.SetFloat("_Frame",Mathf.Clamp01(1-(float)(Camera.Zoom-1)*5-(float)Abs(Camera.X)*.2f));
        }

        static void Release(UnityEngine.Object obj)
        {
            if(!obj)return;
            if(Application.isPlaying)UnityEngine.Object.Destroy(obj);
            else UnityEngine.Object.DestroyImmediate(obj);
        }
        public void Dispose()
        {
            if(view)view.Refresh=null;
            if(view && Camera!=null){Camera.PointerMoved=null;Camera.SurfaceChanged=null;}
            labels?.Dispose();
            block?.Dispose();
            Release(root);
            Release(mesh);
            if(rivers!=null)Release(rivers.Mesh);
            elevation?.Release(Release);
            Release(material);
            foreach(var tex in maps)Release(tex);
            maps.Clear();
        }
    }
}
