using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.Rendering;
using static System.Math;
using Point = Ledger.RealEarth.EarthCamera.Point;

namespace Ledger.RealEarth
{
    // A ribbon follows each surveyed river line. Reject off-screen paths before
    // evaluating any heights. Shorten long segments to hug the terrain.
    internal sealed class EarthRivers
    {
        readonly List<(EarthGeography.Ring path,int rank)> paths=new List<(EarthGeography.Ring,int)>();
        readonly List<Vector3> vertices=new List<Vector3>();
        readonly List<Vector2> coordinates=new();
        readonly List<Vector2> bands=new List<Vector2>();
        readonly List<int> indices=new List<int>();
        public readonly Mesh Mesh=new Mesh { name="Earth rivers",indexFormat=IndexFormat.UInt32 };

        public EarthRivers(JArray water)
        {
            foreach(var row in water)
                if((int)row[0]==0)paths.Add((new EarthGeography.Ring(-1,row[2]),(int)row[1]));
            Mesh.MarkDynamic();
        }

        public void Update(EarthCamera camera,double halfX,double halfY,Func<double,double,double> elevation)
        {
            double k=camera.Scale;
            vertices.Clear();coordinates.Clear();bands.Clear();indices.Clear();
            Mesh.Clear();
            if(camera.Zoom<2)return;
            double visible=Log(k,2)+.5;
            foreach(var (path,rank) in paths)
            {
                if(rank>visible || path.Bottom<camera.South-halfY || path.Top>camera.South+halfY)continue;
                double center=(path.Left+path.Right)*.5;
                if(Abs(EarthCamera.Wrap(center-camera.X))>halfX+(path.Right-path.Left)*.5)continue;
                double radius=Min(4.5,Max(.65,k*.0015))*(1.28-.057*rank);
                var prev=path.Vertices[0];
                for(int i=1;i<path.Vertices.Length;i++)
                {
                    Point p=path.Vertices[i];
                    double dx=EarthCamera.Wrap(p.X-prev.X),dy=p.Y-prev.Y;
                    double x=EarthCamera.Wrap(prev.X-camera.X),y=prev.Y-camera.South;
                    prev=p;
                    if(Abs(x)>halfX+Abs(dx)||Abs(y)>halfY+Abs(dy))continue;
                    double length=Sqrt(dx*dx+dy*dy);
                    if(length<1e-8)continue;
                    int steps=Min(512,(int)Ceiling(k*length/9));
                    var normal=new Vector3((float)(dy*radius/length),0,(float)(dx*radius/length));
                    for(int j=0;j<=steps;j++)
                    {
                        double t=(double)j/steps,u=x+dx*t,v=y+dy*t;
                        double h=elevation(camera.X+u,camera.South+v);
                        var pos=new Vector3((float)(u*k),(float)(h*k+1.4),(float)(-camera.VerticalOffset(camera.South+v)*k));
                        int a=vertices.Count;
                        vertices.Add(pos-normal);vertices.Add(pos+normal);
                        // Use the same geographic UVs as the terrain. Keep longitude
                        // unwrapped within a segment so the seam doesn't cross the map.
                        var at=new Vector2((float)((camera.X+u+180)/360),(float)((camera.South+v+85)/170));
                        var offset=new Vector2((float)(normal.x/(360*k)),(float)(-normal.z/(170*k)));
                        coordinates.Add(at-offset);coordinates.Add(at+offset);
                        bands.Add(new Vector2(-1,1));bands.Add(new Vector2(1,1));
                        if(j==0)continue;
                        indices.Add(a-2);indices.Add(a-1);indices.Add(a);
                        indices.Add(a);indices.Add(a-1);indices.Add(a+1);
                    }
                }
            }
            Mesh.SetVertices(vertices);Mesh.SetUVs(0,coordinates);Mesh.SetUVs(1,bands);Mesh.SetTriangles(indices,0);
        }
    }
}
