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
        readonly EarthRivers rivers;
        double amplitude;
        readonly EarthView view;
        readonly Texture2D palette;
        readonly Color32[] political;
        public EarthCamera Camera => view.State;
        public readonly EarthGeography Geography;

        public EarthTerrain(EarthView view, Camera target, EarthGeography geography, IReadOnlyList<string> nations,
            string folder,int width,int height)
        {
            this.view=view;
            Geography=geography;
            root=new GameObject("Real Earth",typeof(MeshFilter),typeof(MeshRenderer));
            try
            {
                material=new Material(Resources.Load<Shader>("EarthTerrain"));
                root.GetComponent<MeshRenderer>().sharedMaterial=material;
                root.GetComponent<MeshFilter>().sharedMesh=mesh;
                relief=new EarthHeight(folder);
                Set("_Height",relief.Upload());
                Set("_Land",EarthImages.WebP(Path.Combine(folder,"land.webp")));
                Set("_Wash",EarthImages.WebP(Path.Combine(folder,"wash.webp")));
                var water=Newtonsoft.Json.Linq.JArray.Parse(File.ReadAllText(Path.Combine(folder,"water.json")));
                Set("_Index",RegionMap.Index(geography,water));
                rivers=new EarthRivers(water);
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
                view.Bind(target,new EarthCamera(width,height,Height));
                var triangles=new int[Columns*Rows*6];
                for(int j=0,t=0;j<Rows;j++)
                for(int i=0;i<Columns;i++)
                {
                    int a=j*(Columns+1)+i, b=a+Columns+1;
                    triangles[t++]=a;triangles[t++]=a+1;triangles[t++]=b;
                    triangles[t++]=b;triangles[t++]=a+1;triangles[t++]=b+1;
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

        public void Select(int state) => material.SetFloat("_Selected",state<0?-1:state+1);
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

        double Blend => Min(1,Max(0,Log(Camera.Zoom/3,2)/2));
        double Height(double x,double south)
        {
            return amplitude==0 || Abs(south)>85 ? 0 : relief.HeightAt(x,south)*amplitude;
        }

        public void Draw()
        {
            view.Apply();
            double k=Camera.Scale;
            amplitude=Blend*Min(.55,110/k);
            double pitch=Camera.Pitch*PI/180;
            double far=1/(1-Tan(pitch)*Tan(EarthCamera.FieldOfView*PI/360));
            double halfX=Camera.Width*.52*far/k,halfY=(Camera.Height*.52*far/Cos(pitch)+120)/k;
            for(int j=0,p=0;j<=Rows;j++)
            {
                double dy=halfY*(2.0*j/Rows-1),south=Camera.South+dy;
                for(int i=0;i<=Columns;i++,p++)
                {
                    double dx=halfX*(2.0*i/Columns-1),x=Camera.X+dx;
                    points[p]=new Vector3((float)(dx*k),(float)(Height(x,south)*k),(float)(-dy*k));
                    uv[p]=new Vector2((float)(x/360+.5),(float)(south/170+.5));
                }
            }
            rivers.Update(Camera,halfX,halfY,Height);
            mesh.vertices=points;
            mesh.uv=uv;
            mesh.RecalculateBounds();
            material.SetFloat("_PaperCenter",(float)Camera.PaperCenter);
            material.SetFloat("_Scale",(float)k);
            material.SetFloat("_Blend",(float)Blend);
            material.SetFloat("_Frame",Camera.Zoom<=1.001 && Abs(Camera.X)<.001 ? 1 : 0);
        }

        static void Release(UnityEngine.Object obj)
        {
            if(!obj)return;
            if(Application.isPlaying)UnityEngine.Object.Destroy(obj);
            else UnityEngine.Object.DestroyImmediate(obj);
        }
        public void Dispose()
        {
            Release(root);
            Release(mesh);
            if(rivers!=null)Release(rivers.Mesh);
            Release(material);
            foreach(var tex in maps)Release(tex);
            maps.Clear();
        }
    }
}
