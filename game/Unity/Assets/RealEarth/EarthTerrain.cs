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
        double strength;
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
            string folder,int width,int height,string detailFolder=null)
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
                var heights=System.Threading.Tasks.Task.Run(()=>new EarthHeight(folder,high));
                var land=System.Threading.Tasks.Task.Run(()=>EarthImages.Decode(Path.Combine(folder,"land.webp")));
                var wash=System.Threading.Tasks.Task.Run(()=>EarthImages.Decode(Path.Combine(folder,"wash.webp")));
                elevation=EarthElevation.Open(detailFolder);
                if(elevation!=null)view.Refresh=Refresh;
                var water=Newtonsoft.Json.Linq.JArray.Parse(File.ReadAllText(Path.Combine(folder,"water.json")));
                Set("_Index",RegionMap.Index(geography,water,out var paths));
                RegionMap.Outlines(geography,water,Set);
                rivers=new EarthRivers(water);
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
            }
            catch { Dispose();throw; }
        }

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
        public void Refresh(double dt)
        {
            if(elevation!=null && elevation.Pump(Camera.ReducedMotion?1:dt))Draw();
        }

        double Sample(double x,double south)
        {
            double bundled=relief.HeightAt(x,south);
            return elevation==null ? bundled : elevation.Sample(x,south,bundled,strength);
        }

        double Height(double x,double south)
        {
            return amplitude==0 || Abs(south)>85 ? 0 : Sample(x,south)*amplitude;
        }

        public void Draw()
        {
            view.Apply();
            Hover(cursor);
            double k=Camera.Scale;
            amplitude=Blend*Min(.55,110/k);
            double pitch=Camera.Pitch*PI/180;
            double far=1/(1-Tan(pitch)*Tan(EarthCamera.FieldOfView*PI/360));
            double halfX=Camera.Width*.52*far/k,halfY=(Camera.Height*.52*far/Cos(pitch)+120)/k;
            strength=Mathf.SmoothStep(0,1,Mathf.InverseLerp(240,520,(float)k));
            elevation?.Request(Camera.X,Camera.South,halfX,halfY,k);
            for(int j=0,p=0;j<=Rows;j++)
            {
                double dy=halfY*(2.0*j/Rows-1),south=Camera.LatitudeAt(Camera.Ordinate(Camera.South)+dy);
                for(int i=0;i<=Columns;i++,p++)
                {
                    double dx=halfX*(2.0*i/Columns-1),x=Camera.X+dx;
                    points[p]=new Vector3((float)(dx*k),(float)(Height(x,south)*k),(float)(-dy*k));
                    uv[p]=new Vector2((float)(x/360+.5),(float)(south/170+.5));
                }
            }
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
            rivers.Update(Camera,halfX,halfY,Height);
            mesh.vertices=points;
            mesh.uv=uv;
            mesh.RecalculateBounds();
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
            Release(material);
            foreach(var tex in maps)Release(tex);
            maps.Clear();
        }
    }
}
