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
        public static Texture2D Index(EarthGeography geo,JArray water)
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
            var texture=new Texture2D(Width,Height,TextureFormat.R16,false,true);
            texture.filterMode=FilterMode.Point;
            texture.wrapModeV=TextureWrapMode.Clamp;
            texture.SetPixelData(pixels,0);
            texture.Apply(false,true);
            return texture;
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
