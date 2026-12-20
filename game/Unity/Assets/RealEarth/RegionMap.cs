using System;
using System.Collections.Generic;
using UnityEngine;
using Newtonsoft.Json.Linq;
using static System.Math;

namespace Ledger.RealEarth
{
    // Runtime state lookup for the GPU. Zero is ocean. Ring intersections are
    // paired across each state, so lakes and islands follow the picker parity.
    internal static class RegionMap
    {
        const int Width=8192, Height=3868;
        public static Texture2D Index(EarthGeography geo,JArray water,out List<EarthTypePaths.Path> paths)
        {
            var pixels=new ushort[Height*Width];
            var hits=new List<double>[Height];
            int first=Height,last=0;
            void Flush(int state)
            {
                for(int y=first;y<=last;y++)
                {
                    var row=hits[y];
                    if(row==null)continue;
                    row.Sort();
                    for(int i=1;i<row.Count;i+=2)
                    {
                        int a=Max(0,(int)Ceiling(row[i-1]-.5));
                        int b=Min(Width,(int)Ceiling(row[i]-.5));
                        for(int x=a;x<b;x++)pixels[y*Width+x]=(ushort)(state+1);
                    }
                    row.Clear();
                }
                first=Height;last=0;
            }
            int current=-1;
            IEnumerable<EarthGeography.Ring> Shapes()
            {
                foreach(var ring in geo.Rings)yield return ring;
                foreach(var row in water)
                    if ((int)row[0]==1)yield return new EarthGeography.Ring(-1,row[2]);
            }
            foreach(var ring in Shapes())
            {
                if(current!=ring.State || current==-1)Flush(current);
                current=ring.State;
                var prev=ring.Vertices[ring.Vertices.Length-1];
                foreach(var v in ring.Vertices)
                {
                    double y0=(prev.Y+85)*Height/170,y1=(v.Y+85)*Height/170;
                    int lo=Max(0,(int)Ceiling(Min(y0,y1)-.5)), hi=Min(Height,(int)Ceiling(Max(y0,y1)-.5));
                    for(int y=lo;y<hi;y++)
                    {
                        double x=prev.X+(v.X-prev.X)*(y+.5-y0)/(y1-y0);
                        (hits[y]??=new List<double>()).Add((x+180)*Width/360);
                        first=Min(first,y);last=Max(last,y);
                    }
                    prev=v;
                }
            }
            Flush(current);
            paths=EarthTypePaths.Build(pixels,geo);
            var texture=new Texture2D(Width,Height,TextureFormat.R16,false,true);
            texture.filterMode=FilterMode.Point;
            texture.wrapModeV=TextureWrapMode.Clamp;
            texture.SetPixelData(pixels,0);
            texture.Apply(false,true);
            return texture;
        }

        // Compact vector lookup for close views. A quarter-degree cell stores
        // either a uniform state ID or clipped polygon outlines. Clip in double
        // precision and store vertices relative to the cell for the shader.
        public static void Outlines(EarthGeography geo,JArray water,Action<string,Texture2D> set)
        {
            const int w=1440,h=680,stride=2048;
            var grid=new float[w*h];
            var paths=new Dictionary<int,List<Vector4>>();
            var a=new List<EarthCamera.Point>();
            var b=new List<EarthCamera.Point>();
            var c=new List<EarthCamera.Point>();
            var d=new List<EarthCamera.Point>();
            static void Clip(IReadOnlyList<EarthCamera.Point> input,List<EarthCamera.Point> output,
                bool vertical,double split,bool higher)
            {
                output.Clear();
                if(input.Count==0)return;
                var p=input[input.Count-1];
                double u=(vertical?p.X:p.Y)-split;
                for(int i=0;i<input.Count;i++)
                {
                    var q=input[i];
                    double v=(vertical?q.X:q.Y)-split;
                    if((u>=0)!=(v>=0))
                    {
                        double t=u/(u-v);
                        output.Add(new EarthCamera.Point(vertical?split:p.X+(q.X-p.X)*t,
                            vertical?p.Y+(q.Y-p.Y)*t:split));
                    }
                    if((v>=0)==higher)output.Add(q);
                    p=q;u=v;
                }
            }
            void Add(EarthGeography.Ring ring)
            {
                int id=ring.State+1;
                int top=Max(0,(int)Floor((ring.Top+85)*4));
                int bottom=Min(h-1,(int)Floor((ring.Bottom+85)*4));
                for(int y=top;y<=bottom;y++)
                {
                    double north=y*.25-85;
                    Clip(ring.Vertices,a,false,north,true);
                    Clip(a,b,false,north+.25,false);
                    if(b.Count<3)continue;
                    double lo=180,hi=-180;
                    foreach(var p in b){lo=Min(lo,p.X);hi=Max(hi,p.X);}
                    for(int x=Max(0,(int)Floor((lo+180)*4));x<=Min(w-1,Floor((hi+180)*4));x++)
                    {
                        double west=x*.25-180;
                        Clip(b,c,true,west,true);
                        Clip(c,d,true,west+.25,false);
                        if(d.Count<3)continue;
                        int key=y*w+x;
                        bool full=d.Count==4;
                        int corners=0;
                        foreach(var p in d)
                        {
                            if(!full)break;
                            if((p.X!=west && p.X!=west+.25)||(p.Y!=north && p.Y!=north+.25))full=false;
                            corners|=1<<((p.X>west?1:0)+(p.Y>north?2:0));
                        }
                        if(full && corners==15 && !paths.ContainsKey(key))
                        {
                            grid[key]=grid[key]==id?0:id;
                            continue;
                        }
                        if(!paths.TryGetValue(key,out var list))paths[key]=list=new List<Vector4>();
                        list.Add(new Vector4(id,d.Count,0,0));
                        var prev=d[d.Count-1];
                        foreach(var p in d)
                        {
                            list.Add(new Vector4((float)((prev.X-west)*4),(float)((prev.Y-north)*4),
                                (float)((p.X-west)*4),(float)((p.Y-north)*4)));
                            prev=p;
                        }
                    }
                }
            }
            foreach(var ring in geo.Rings)Add(ring);
            foreach(var row in water)if((int)row[0]==1)Add(new EarthGeography.Ring(-1,row[2]));
            var records=new List<Vector4>();
            foreach(var pair in paths)
            {
                int offset=records.Count;
                records.Add(new Vector4(grid[pair.Key],offset+1+pair.Value.Count,0,0));
                records.AddRange(pair.Value);
                grid[pair.Key]=-1-offset;
            }
            var index=new Texture2D(w,h,TextureFormat.RFloat,false,true){filterMode=FilterMode.Point};
            index.wrapModeV=TextureWrapMode.Clamp;
            index.SetPixelData(grid,0);
            index.Apply(false,true);
            set("_Cells",index);
            int rows=Max(1,(records.Count+stride-1)/stride);
            while(records.Count<rows*stride)records.Add(Vector4.zero);
            var edges=new Texture2D(stride,rows,TextureFormat.RGBAFloat,false,true){filterMode=FilterMode.Point};
            edges.SetPixelData(records.ToArray(),0);
            edges.Apply(false,true);
            set("_Edges",edges);
        }

        // Reuse the browser's named pigments and stable golden-angle sequence.
        static Dictionary<string,string> Pigments() => new Dictionary<string,string>{
            {"usa","#8caede"},{"gbr","#ec8783"},{"fra","#61adcf"},{"rus","#a7be75"},
            {"chn","#f2d37a"},{"mex","#77bb87"},{"bra","#7bbd9d"},{"esp","#ecc75d"},
            {"deu","#698ca7"},{"aut","#ede2ca"},{"jpn","#e9cec1"},{"tur","#a2bd9e"},{"ind","#ddb388"}
        };

        public static Color32[] Colors(EarthGeography geo,IReadOnlyList<string> nations)
        {
            var colors=new Dictionary<string,Color32>();
            var named=Pigments();
            for(int i=0;i<nations.Count;i++)
            {
                if(!named.TryGetValue(nations[i],out var hex)||!ColorUtility.TryParseHtmlString(hex,out var c))
                    c=Color.HSVToRGB((float)((i*137.508)%360/360),.2646f,.8623f);
                Color32 value=c;
                value.a=(byte)(i+1);
                colors[nations[i]]=value;
            }
            var palette=new Color32[1024];
            for(int i=0;i<geo.Ids.Count;i++)palette[i+1]=colors[geo.Owners[i]];
            return palette;
        }
    }
}
