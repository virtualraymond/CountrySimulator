using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using Point = Ledger.RealEarth.EarthCamera.Point;

namespace Ledger.RealEarth
{
    // Store rings separately: a single state can include islands on both
    // sides of the antimeridian. No dependency on the simulation's memory layout.
    public sealed class EarthGeography
    {
        public sealed class Ring
        {
            public readonly Point[] Vertices;
            public readonly int State;
            public readonly double Left, Right, Top, Bottom;

            internal Ring(int state, JToken path)
            {
                State = state;
                if(path.Annotation<double[]>() is double[] coordinates)
                {
                    Vertices=new Point[coordinates.Length/2];
                    for(int i=0;i<Vertices.Length;i++)
                        Vertices[i]=new Point(coordinates[2*i],coordinates[2*i+1]);
                }
                else Vertices = path.Select(p => new Point((double)p[0], (double)p[1])).ToArray();
                Left = Vertices.Min(p => p.X);
                Right = Vertices.Max(p => p.X);
                Top = Vertices.Min(p => p.Y);
                Bottom = Vertices.Max(p => p.Y);
            }

            internal bool Contains(double x, double south)
            {
                if (x<Left || x>Right || south<Top || south>Bottom) return false;
                bool inside = false;
                var a = Vertices[Vertices.Length-1];
                foreach(var b in Vertices)
                {
                    if ((a.Y > south) != (b.Y > south) && x < a.X+(b.X-a.X)*(south-a.Y)/(b.Y-a.Y))
                        inside = !inside;
                    a = b;
                }
                return inside;
            }
        }

        public readonly List<Ring> Rings = new List<Ring>();
        public readonly List<string> Ids = new List<string>();
        public readonly List<string> Owners = new List<string>();
        internal readonly List<Point> LabelCenters=new();
        public readonly List<Point> Centers = new List<Point>();
        public readonly List<double> OpeningPopulation = new List<double>();
        public readonly Dictionary<string,string> NationNames=new();
        internal readonly Dictionary<string,Point> Seats=new();
        public readonly List<string> Names=new();
        public readonly List<string> Towns = new List<string>();
        readonly Dictionary<int,List<Ring>> cells = new Dictionary<int,List<Ring>>();
        static int Cell(double x,double y) => (int)Math.Floor(x)*200+(int)Math.Floor(y);

        public EarthGeography(IEnumerable<JObject> rows,IEnumerable<JObject> nations=null)
        {
            if(nations!=null)foreach(var n in nations)NationNames[(string)n["id"]]=(string)n["name"];
            foreach(var row in rows)
            {
                int state = Ids.Count;
                Ids.Add((string)row["id"]);
                Names.Add((string)row["name"]);
                Owners.Add((string)row["nation"]);
                Centers.Add(new Point((double)row["x"],(double)row["y"]));
                LabelCenters.Add(Centers[state]);
                if((bool?)row["capital"]==true)Seats[Owners[state]]=Centers[state];
                OpeningPopulation.Add((double?)row["pop"] ?? 0);
                Towns.Add((string)row["town"] ?? (string)row["name"]);
                foreach(var path in row["rings"])
                {
                    var ring = new Ring(state,path);
                    Rings.Add(ring);
                    for(int x=(int)Math.Floor(ring.Left);x<=ring.Right;x++)
                    for(int y=(int)Math.Floor(ring.Top);y<=ring.Bottom;y++)
                    {
                        int key=Cell(x,y);
                        if(!cells.TryGetValue(key,out var list))cells[key]=list=new List<Ring>();
                        list.Add(ring);
                    }
                }
            }
        }

        public int Pick(Point point)
        {
            double x=EarthCamera.Wrap(point.X);
            if(Math.Abs(point.Y)>85 || !cells.TryGetValue(Cell(x,point.Y),out var list))return -1;
            int state=-1;
            bool inside=false;
            foreach(var ring in list)
            {
                if(state!=ring.State && inside)return state;
                state=ring.State;
                if(ring.Contains(x,point.Y))inside=!inside;
            }
            return inside?state:-1;
        }
    }
}
