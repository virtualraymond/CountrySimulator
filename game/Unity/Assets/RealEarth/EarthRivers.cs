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
        readonly List<(EarthGeography.Ring path,int rank,Point[] bends)> paths=new();
        readonly List<Vector3> vertices=new List<Vector3>();
        readonly List<Vector2> coordinates=new();
        readonly List<Vector2> bands=new List<Vector2>();
        readonly List<int> indices=new List<int>();
        public readonly Mesh Mesh=new Mesh { name="Earth rivers",indexFormat=IndexFormat.UInt32 };

        readonly bool preview;
        public EarthRivers(JArray water,bool preview=false)
        {
            this.preview=preview;
            foreach(var row in water)
                if((int)row[0]==0)
                {
                    int rank=(int)row[1];
                    var ring=new EarthGeography.Ring(-1,row[2]);
                    paths.Add((ring,rank,preview && rank<=4?Bends(ring.Vertices):null));
                }
            Mesh.MarkDynamic();
        }

        // Interpolate between survey points without moving confluences.
        // Limit tangents on uneven samples and leave dateline crossings linear.
        static Point[] Bends(Point[] points)
        {
            for(int i=1;i<points.Length;i++)
                if(Abs(points[i].X-points[i-1].X)>180)return null;
            var result=new Point[(points.Length-1)*4+1];
            result[0]=points[0];
            for(int i=1;i<points.Length;i++)
            {
                Point a=points[i-1],b=points[i];
                double dx=b.X-a.X,dy=b.Y-a.Y;
                double length=Sqrt(dx*dx+dy*dy);
                Point Tangent(Point left,Point right)
                {
                    double x=right.X-left.X,y=right.Y-left.Y;
                    if(Abs(x)>180)return new Point(dx,dy);
                    double s=Min(1,length/Max(.000001,Sqrt(x*x+y*y)));
                    return new Point(x*s,y*s);
                }
                var u=Tangent(points[Max(0,i-2)],b);
                var v=Tangent(a,points[Min(points.Length-1,i+1)]);
                for(int j=1;j<4;j++)
                {
                    double t=j*.25,l=t*(1-t)*(1-t),r=-t*t*(1-t);
                    result[(i-1)*4+j]=new Point(a.X+t*dx+l*(u.X-dx)+r*(v.X-dx),
                                                  a.Y+t*dy+l*(u.Y-dy)+r*(v.Y-dy));
                }
                result[i*4]=b;
            }
            return result;
        }

        public void Update(EarthCamera camera,double halfX,double halfY,Func<double,double,double> elevation)
        {
            double k=camera.Scale;
            vertices.Clear();coordinates.Clear();bands.Clear();indices.Clear();
            Mesh.Clear();
            if(camera.Zoom<2)return;
            double visible=Log(k,2)+.5;
            foreach(var (path,rank,bends) in paths)
            {
                if(rank>visible || path.Bottom<camera.South-halfY || path.Top>camera.South+halfY)continue;
                double center=(path.Left+path.Right)*.5;
                if(Abs(EarthCamera.Wrap(center-camera.X))>halfX+(path.Right-path.Left)*.5)continue;
                double radius=Min(4.5,Max(.65,k*.0015))*(1.28-.057*rank);
                // Rank expresses cartographic importance, not surveyed width.
                // Keep the atlas stroke and blend toward a bounded regional ribbon.
                double mix=preview?camera.TerrainMix:0;
                double importance=Max(0,Min(1,(6-rank)/5.0));
                radius+=mix*importance*importance*Min(5,k*.0037);
                bool curve=mix>0 && bends!=null;
                int count=curve?bends.Length:path.Vertices.Length;
                Point Sample(int index)
                {
                    if(!curve)return path.Vertices[index];
                    if(mix==1 || index%4==0)return bends[index];
                    var a=path.Vertices[index/4];
                    var b=path.Vertices[index/4+1];
                    double t=index%4*.25;
                    return new Point((a.X+(b.X-a.X)*t)*(1-mix)+bends[index].X*mix,
                                     (a.Y+(b.Y-a.Y)*t)*(1-mix)+bends[index].Y*mix);
                }
                var prev=Sample(0);
                for(int i=1;i<count;i++)
                {
                    Point p=Sample(i);
                    double dx=EarthCamera.Wrap(p.X-prev.X),dy=p.Y-prev.Y;
                    double x=EarthCamera.Wrap(prev.X-camera.X),y=prev.Y-camera.South;
                    prev=p;
                    if(Abs(x)>halfX+Abs(dx)||Abs(y)>halfY+Abs(dy))continue;
                    double length=Sqrt(dx*dx+dy*dy);
                    if(length<1e-8)continue;
                    int steps=Min(512,(int)Ceiling(k*length/9));
                    var line=new Vector3((float)(dy/length),0,(float)(dx/length));
                    // Both segments at a bend must use the same cross section.
                    // Bound the miter at hairpins to avoid long spikes.
                    Vector3 Join(int first)
                    {
                        if(mix==0 || first<0 || first+1>=count)return line;
                        var left=Sample(first);
                        var right=Sample(first+1);
                        var other=new Vector3((float)(right.Y-left.Y),0,(float)EarthCamera.Wrap(right.X-left.X)).normalized;
                        var sum=line+other;
                        return Vector3.Lerp(line,sum/Mathf.Max(.55f,1+Vector3.Dot(line,other)),(float)mix);
                    }
                    var start=Join(i-2)*(float)radius;
                    var end=Join(i)*(float)radius;
                    for(int j=0;j<=steps;j++)
                    {
                        double t=(double)j/steps,u=x+dx*t,v=y+dy*t;
                        double h=elevation(camera.X+u,camera.South+v);
                        var normal=Vector3.Lerp(start,end,(float)t);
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
