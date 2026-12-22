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
        readonly Light sun;
        Indianapolis block,riverfront;
        // Display anchor on the interpolated Ohio River. The Ohio state
        // centre and every economic address stay in the scenario tables.
        static readonly Point Landing=new Point(-84.540,-39.100);
        readonly bool hasStreet;
        readonly ManausGrove grove;
        bool streetActive;
        // One private patch, with local coordinates in degrees. Build once
        // and fit the base of every crown to the same relief as the ground.
        sealed class ManausGrove
        {
            readonly GameObject root;
            readonly Mesh mesh;
            readonly Material leaves;
            readonly Point origin;
            readonly List<(Point position,int start,int end)> trees=new();
            readonly Vector3[] original,vertices;
            public ManausGrove(Transform parent,Point town,Texture2D banks,float span)
            {
                origin=new Point(town.X-.055,town.Y-.075);
                root=new GameObject("Manaus canopy study",typeof(MeshFilter),typeof(MeshRenderer));
                root.transform.SetParent(parent,false);
                root.SetActive(false);
                leaves=new Material(Resources.Load<Shader>("EarthBlock"));
                leaves.SetFloat("_Foliage",2);
                leaves.SetFloat("_Cull",2);
                var renderer=root.GetComponent<MeshRenderer>();
                renderer.sharedMaterial=leaves;
                renderer.shadowCastingMode=UnityEngine.Rendering.ShadowCastingMode.Off;
                renderer.receiveShadows=false;
                var points=new List<Vector3>();
                var colors=new List<Color32>();
                var faces=new List<int>();
                var rng=new System.Random(1836);
                float Rand()=>(float)rng.NextDouble();
                var palette=new[]{new Color32(99,133,52,255),new Color32(87,119,43,255),
                    new Color32(57,113,66,255),new Color32(92,135,58,255)};
                // Three uneven rings form each lobe. Shared vertices let the
                // normal vary continuously across its lit and shaded sides.
                void Lobe(Vector3 center,float width,float height,Color tint)
                {
                    const int sides=8;
                    int start=points.Count;
                    float phase=Rand()*6.28f;
                    for(int row=0;row<3;row++)
                    for(int i=0;i<sides;i++)
                    {
                        float angle=phase+i*(2*Mathf.PI/sides)+row*.24f;
                        float r=width*(.69f+.53f*Rand())*(row==0?.28f:row==1?1:.71f);
                        float y=height*((row==0?-.98f:row==1?-.09f:.57f)+.21f*Rand());
                        points.Add(center+new Vector3(Mathf.Cos(angle)*r,y,Mathf.Sin(angle)*r));
                        colors.Add(tint*((.41f+row*.29f)*(.79f+.39f*Rand())));
                        int a=start+row*sides+i,b=start+row*sides+(i+1)%sides;
                        faces.Add(a);faces.Add(row==2?start+3*sides:a+sides);faces.Add(b);
                        if(row!=2){faces.Add(b);faces.Add(a+sides);faces.Add(b+sides);}
                    }
                    points.Add(center+Vector3.up*height);
                    colors.Add(tint*1.13f);
                }
                var pixels=banks.GetRawTextureData<byte>();
                for(int i=0;i<10200;i++)
                {
                    float x=(Rand()-.5f)*.226f,z=(Rand()-.5f)*.187f;
                    float boundary=x*x/.0116f+z*z/.0078f;
                    float gap=Mathf.PerlinNoise(150*x+13,150*z+9);
                    float edge=Mathf.SmoothStep(1,0,Mathf.InverseLerp(.18f,.99f,boundary+.28f*(.5f-gap)));
                    if(Rand()>edge || gap<.22f)continue;
                    var tree=new Point(origin.X+x,origin.Y-z);
                    double dx=tree.X-town.X,dy=tree.Y-town.Y;
                    int col=(int)((dx/span+.5)*banks.width),row=(int)((dy/span+.5)*banks.height);
                    float clearing=Mathf.InverseLerp(.046f,.088f,(float)Sqrt(dx*dx+dy*dy));
                    if(pixels[row*banks.width+col]<76 || Rand()>clearing)continue;
                    int first=points.Count;
                    float r=(.00078f+.00122f*Rand())*Mathf.SmoothStep(1,.3f,Mathf.InverseLerp(.45f,1.2f,boundary));
                    var center=new Vector3(x,.84f*r,z);
                    Color color=Color.Lerp((Color)palette[rng.Next(palette.Length)],(Color)palette[3],.57f).linear;
                    Lobe(center,r,.97f*r,color);
                    for(int j=0;j<3;j++)
                    {
                        float a=j*2.094f+Rand();
                        var offset=new Vector3(Mathf.Cos(a)*.63f,.72f*Rand(),Mathf.Sin(a)*.63f)*r;
                        Lobe(center+offset,r*(.46f+.32f*Rand()),r*.78f,color*(.81f+.45f*Rand()));
                    }
                    trees.Add((tree,first,points.Count));
                }
                // Project the fixed afternoon light into a temporary height grid.
                // Approximate mutual shade in grove space, before relief draping.
                const int side=512;
                var canopy=new float[side*side];
                int Cell(Vector3 p)
                {
                    int u=(int)((p.x+.8f*p.y)*2000)+side/2;
                    int v=(int)((p.z-.52f*p.y)*2000)+side/2;
                    return v*side+u;
                }
                foreach(var p in points)
                {
                    int j=Cell(p);
                    canopy[j]=Mathf.Max(canopy[j],p.y);
                }
                for(int i=0;i<points.Count;i++)
                {
                    var p=points[i];
                    int j=Cell(p);
                    float shade=0;
                    for(int v=-side;v<=side;v+=side)
                    for(int u=-1;u<=1;u++)
                        shade+=Mathf.Clamp01((canopy[j+v+u]-p.y-.0001f)*1350);
                    colors[i]=(Color)colors[i]*(1-.055f*shade);
                }
                original=points.ToArray();
                vertices=new Vector3[original.Length];
                mesh=new Mesh{name="Manaus crowns",indexFormat=UnityEngine.Rendering.IndexFormat.UInt32};
                mesh.MarkDynamic();
                mesh.SetVertices(points);mesh.SetColors(colors);mesh.SetTriangles(faces,0);
                mesh.RecalculateNormals();
                root.GetComponent<MeshFilter>().sharedMesh=mesh;
                Debug.Log($"Manaus preview {trees.Count} crowns");
            }
            public bool Visible=>root.activeSelf;
            public bool Draw(EarthTerrain terrain,double halfX,double halfY)
            {
                var camera=terrain.Camera;
                float k=(float)camera.Scale;
                bool show=k>8600 && Abs(EarthCamera.Wrap(camera.X-origin.X))<halfX+.13 &&
                    Abs(camera.South-origin.Y)<halfY+.11 && terrain.material.GetFloat("_Overlay")<.5f;
                root.SetActive(show);
                if(!show)return false;
                bool changed=false;
                foreach(var (p,start,end) in trees)
                {
                    float y=(float)terrain.Height(p.X,p.Y);
                    if(vertices[start].y==original[start].y+y && vertices[start].x==original[start].x)continue;
                    changed=true;
                    for(int i=start;i<end;i++){vertices[i]=original[i];vertices[i].y+=y;}
                }
                if(changed){mesh.vertices=vertices;mesh.RecalculateBounds();}
                root.transform.localPosition=terrain.view.Local(origin.X,origin.Y,0)/EarthView.UnitsPerPixel;
                root.transform.localScale=Vector3.one*k;
                leaves.SetFloat("_Visibility",Mathf.SmoothStep(0,1,Mathf.InverseLerp(8600,14800,k)));
                return true;
            }
            public void Dispose(){Release(mesh);Release(leaves);}
        }
        readonly double townPopulation;
        public Point Street {get;}
        public bool RiverfrontVisible => riverfront?.Visible??false;
        public bool CanopyVisible => grove?.Visible??false;
        public bool StreetLoaded => block!=null;
        Point? cursor;
        public int HoveredState => hovered;
        public Point? Pointer => cursor;
        readonly EarthView view;
        readonly Texture2D palette;
        readonly Color32[] political;
        public EarthCamera Camera => view.State;
        public readonly EarthGeography Geography;

        internal static int[] BuildTriangles()
        {
            var triangles=new int[Columns*Rows*6];
            for(int j=0,t=0;j<Rows;j++)
            for(int i=0;i<Columns;i++)
            {
                int a=j*(Columns+1)+i, b=a+Columns+1;
                triangles[t++]=a;triangles[t++]=a+1;triangles[t++]=b;
                triangles[t++]=b;triangles[t++]=a+1;triangles[t++]=b+1;
            }
            return triangles;
        }

        public EarthTerrain(EarthView view, Camera target, EarthGeography geography, IReadOnlyList<string> nations,
            string folder,int width,int height,string detailFolder=null,Newtonsoft.Json.Linq.JArray waterOverride=null, EarthActivity activity=null)
            : this(null,view,target,geography,nations,folder,width,height,detailFolder,waterOverride,activity)
        {
        }

        internal EarthTerrain(EarthPackage package,EarthView view, Camera target, EarthGeography geography,
            IReadOnlyList<string> nations,string folder,int width,int height,string detailFolder=null,
            Newtonsoft.Json.Linq.JArray waterOverride=null,EarthActivity activity=null,bool americas=false)
        {
            this.view=view;
            Geography=geography;
            int indy=geography.Towns.IndexOf("Indianapolis");
            hasStreet=indy>=0;
            if(hasStreet)
            {
                townPopulation=activity==null ? geography.OpeningPopulation[indy] : activity[indy].PopulationThousands;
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
                var climate=System.Threading.Tasks.Task.Run(ReadClimate);
                if(package==null)
                {
                    package=EarthPackage.Read(geography,folder,SystemInfo.maxTextureSize>=16384,
                        waterOverride,System.Threading.CancellationToken.None);
                    foreach(var step in package.Upload()){}
                }
                var paths=package.Paths;
                elevation=EarthElevation.Open(detailFolder);
                if(elevation!=null){elevation.Bind(material);view.Refresh=Refresh;}
                Set("_Index",package.Take("_Index"));
                Set("_Cells",package.Take("_Cells"));
                Set("_Edges",package.Take("_Edges"));
                // The global coastline adds unassigned land beyond the scenario polygons.
                if(!americas)BindCoast(folder);
                BindClimate(climate.GetAwaiter().GetResult());
                material.SetFloat("_WaterPreview",package.WaterPreview?1:0);
                rivers=package.Rivers;
                rivers.CreateMesh();
                if(Environment.GetEnvironmentVariable("LEDGER_MANAUS")=="1")
                {
                    int town=geography.Towns.IndexOf("Manaus");
                    if(town>=0)
                    {
                        var anchor=geography.Centers[town];
                        const float span=12;
                        rivers.JoinManaus();
                        var banks=rivers.BankDistance(anchor,span);
                        Set("_BankDistance",banks);
                        grove=new ManausGrove(root.transform,anchor,banks,span);
                        banks.Apply(false,true);
                        material.SetVector("_Forest",new Vector4((float)anchor.X,(float)anchor.Y,1/span,1));
                    }
                }
                relief=package.Relief;
                if(relief.Fallback!=null)Debug.LogWarning("Using compact Earth relief. "+relief.Fallback);
                Set("_Height",package.Take("_Height"));
                Set("_Land",package.Take("_Land"));
                Set("_Wash",package.Take("_Wash"));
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
                    Abs(south)>85 ? 0 : Sample(east,south)*Blend*Min(.55,110/Camera.Scale),americas));
                labels=new EarthLabels(target,geography,paths);
                Camera.PointerMoved=Hover;
                Camera.SurfaceChanged=mix=>material.SetFloat("_Blend",(float)mix);
                var triangles=package.Triangles;
                // Prepare the approved prototype while the map opens, before accepting input.
                if(hasStreet)
                {
                    var prep=System.Diagnostics.Stopwatch.StartNew();
                    try
                    {
                        block=new Indianapolis(package,root.transform,townPopulation);
                        block.Hide();
                        Debug.Log($"Real Earth street preparation {prep.ElapsedMilliseconds} ms");
                        material.SetTexture("_Ground",block.Ground);
                        if(Environment.GetEnvironmentVariable("LEDGER_CINCINNATI")=="1")
                            riverfront=new Indianapolis(root.transform,block.Masonry,Resources.Load<Shader>("EarthBlock"));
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
            finally { package?.Dispose(); }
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

        public bool StreetVisible=>streetActive;

        public void Hover(Point? pixel)
        {
            cursor=pixel;
            int index=pixel.HasValue?Geography.Pick(Camera.Ground(pixel.Value)):-1;
            hovered=index;
            material.SetFloat("_Hover",index<0?-1:index+1);
        }

        public void ApplyActivity(EarthActivity activity)
        {
            if(block==null)return;
            int indy=Geography.Towns.IndexOf("Indianapolis");
            foreach(int state in activity.DirtyStates)
                if(state==indy)block.SetPopulation(activity[state].PopulationThousands);
        }

        public void Select(int state)
        {
            chosen=state;
            material.SetFloat("_Selected",state<0?-1:state+1);
            labels?.Draw(Camera,chosen,hovered);
        }
        // The palette alpha encodes ownership for the shader, not swatch opacity.
        public Color32 PoliticalSwatch(int state)
        {
            var color=political[state+1];
            color.a=255;
            return color;
        }
        public Point LabelCenter(int state)=>Geography.LabelCenters[state];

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
            streetActive=visible && block!=null;
            bool groveActive=grove?.Draw(this,halfX,halfY)??false;
            bool port=riverfront!=null && k>370 && Abs(EarthCamera.Wrap(Camera.X-Landing.X))<halfX+.16 &&
                Abs(Camera.South-Landing.Y)<halfY+.16;
            if(port)
            {
                var landing=view.Local(Landing.X,Landing.Y,Height(Landing.X,Landing.Y)+.00003);
                float metres=(float)(k*.00048);
                riverfront.Position(landing/EarthView.UnitsPerPixel,metres,
                    Mathf.SmoothStep(0,1,Mathf.InverseLerp(370,1690,(float)k)));
                material.SetVector("_Landing",new Vector4(landing.x,landing.z,1/(metres*EarthView.UnitsPerPixel),1));
            }
            else if(riverfront!=null)
            {
                riverfront.Hide();
                material.SetVector("_Landing",Vector4.zero);
            }
            if(grove!=null)
            {
                var shadows=groveActive?LightShadows.None:LightShadows.Soft;
                if(sun.shadows!=shadows)sun.shadows=shadows;
            }
            sun.enabled=streetActive || groveActive || port;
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
            rivers.Update(Camera,halfX,halfY,Height,riverfront!=null && material.GetFloat("_Overlay")<.5f);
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
            grove?.Dispose();
            riverfront?.Dispose();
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
