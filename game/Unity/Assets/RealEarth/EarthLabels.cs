using System;
using System.Collections.Generic;
using UnityEngine;
using Object=UnityEngine.Object;
using Point=Ledger.RealEarth.EarthCamera.Point;

namespace Ledger.RealEarth
{
    // One camera-facing mesh for type. Only the installed OS face is requested.
    // UI Toolkit controls remain in front, and labels never handle pointer input.
    internal sealed class EarthLabels : IDisposable
    {
        const int Em=48;
        readonly GameObject layer;
        readonly Font font;
        readonly bool owns;
        readonly Mesh mesh=new Mesh{name="Atlas lettering"};
        readonly Camera target;
        readonly EarthGeography geo;
        readonly List<EarthTypePaths.Path> nations;
        readonly Dictionary<char,CharacterInfo> alphabet=new();
        readonly string characters;
        readonly List<Vector3> points=new();
        readonly List<Vector2> tex=new();
        readonly List<Color32> colors=new();
        readonly List<int> indices=new();
        readonly List<Rect> occupied=new();
        readonly int[] order;
        readonly Dictionary<string,float> widths=new();
        readonly (string text,Point location,double span,double angle)[] waters={
            ("North Atlantic",new Point(-39,-32),36,-.19),
            ("South Atlantic",new Point(-17,27),32,-.19),
            ("North Pacific",new Point(-152,-26),42,.12),
            ("South Pacific",new Point(-126,23),56,.12),
            ("Indian Ocean",new Point(79,20),40,.08),
            ("Mediterranean Sea",new Point(18,-34.2),11,.02),
            ("Gulf of Mexico",new Point(-90,-24.7),9,-.17),
            ("Lake Michigan",new Point(-87,-43.8),3.3,-1.39),
            ("Lake Superior",new Point(-87.7,-47.75),3.8,.18),
            ("Lake Huron",new Point(-82.4,-44.7),1.5,.76),
            ("Lake Erie",new Point(-81.5,-42.15),2.3,-.41)
        };
        EarthCamera camera;
        float unit;
        bool dirty=true;
        public int Count=>occupied.Count;

        public EarthLabels(Camera target,EarthGeography geography,List<EarthTypePaths.Path> paths)
        {
            this.target=target;
            geo=geography;
            nations=paths;
            order=new int[geo.Ids.Count];
            for(int i=0;i<order.Length;i++)order[i]=i;
            Array.Sort(order,(a,b)=>geo.OpeningPopulation[b].CompareTo(geo.OpeningPopulation[a]));
            var chars=new HashSet<char>("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz -");
            foreach(var s in geo.Names)chars.UnionWith(s);
            foreach(var s in geo.Towns)chars.UnionWith(s);
            foreach(var path in paths)chars.UnionWith(path.Name);
            characters=string.Concat(chars);
            if(Array.Exists(Font.GetOSInstalledFontNames(),s=>s=="Georgia"))
            {
                font=Font.CreateDynamicFontFromOSFont("Georgia",Em);
                owns=font!=null;
            }
            if(!font)font=Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            layer=new GameObject("Earth typography",typeof(MeshFilter),typeof(MeshRenderer));
            layer.transform.SetParent(target.transform,false);
            layer.GetComponent<MeshFilter>().sharedMesh=mesh;
            var renderer=layer.GetComponent<MeshRenderer>();
            renderer.shadowCastingMode=UnityEngine.Rendering.ShadowCastingMode.Off;
            renderer.receiveShadows=false;
            renderer.sharedMaterial=font.material;
            mesh.MarkDynamic();
            Font.textureRebuilt+=Rebuild;
        }
        void Rebuild(Font changed){if(changed==font)dirty=true;}

        float Width(string s)
        {
            if(widths.TryGetValue(s,out float w))return w;
            foreach(char ch in s)if(alphabet.TryGetValue(ch,out var glyph))w+=glyph.advance;
            return widths[s]=w/Em;
        }

        void Write(string text,Point place,double angle,float size,float span,float bend,Color ink)
        {
            if(size<10*unit || ink.a<.025f || string.IsNullOrEmpty(text))return;
            var p=camera.Project(place);
            if(p.X<0||p.X>camera.Width||p.Y<0||p.Y>camera.Height)return;
            float cx=(float)p.X,cy=(float)p.Y;
            float ca=(float)Math.Cos(angle),sa=(float)Math.Sin(angle);
            float required=Width(text)*size;
            if(required>span || required<1)return;
            float space=Mathf.Clamp((span-required)/Mathf.Max(1,text.Length-1),0,size*.14f);
            float width=required+space*(text.Length-1);
            float w=Mathf.Abs(width*ca)+Mathf.Abs(size*sa)+10*unit;
            float h=Mathf.Abs(width*sa)+size*1.15f+Mathf.Abs(width*bend);
            var box=new Rect(cx-w*.5f,cy-h*.5f,w,h);
            if(box.xMin<2 || box.xMax>camera.Width-2 || box.yMin<2 || box.yMax>camera.Height-2)return;
            foreach(var prev in occupied)if(prev.Overlaps(box))return;
            occupied.Add(box);
            float pen=-width*.5f;
            foreach(char ch in text)
            {
                if(!alphabet.TryGetValue(ch,out var g))continue;
                float scale=size/Em;
                float adv=g.advance*scale;
                if(ch!=' ')
                {
                    float t=(pen+adv*.5f)/width;
                    float rise=bend*width*(1-4*t*t);
                    float slope=-8*bend*t;
                    float x=cx+ca*pen-sa*rise-(float)camera.Width*.5f;
                    float y=(float)camera.Height*.5f-cy-sa*pen-ca*rise;
                    Vector3 Corner(float u,float v)
                    {
                        float dx=u*scale,dy=v*scale-size*.32f-slope*(dx-adv*.5f);
                        return new Vector3(x+ca*dx+sa*dy,y-sa*dx+ca*dy,0);
                    }
                    int k=points.Count;
                    points.Add(Corner(g.minX,g.minY));points.Add(Corner(g.minX,g.maxY));
                    points.Add(Corner(g.maxX,g.maxY));points.Add(Corner(g.maxX,g.minY));
                    tex.Add(g.uvBottomLeft);tex.Add(g.uvTopLeft);tex.Add(g.uvTopRight);tex.Add(g.uvBottomRight);
                    for(int i=0;i<4;i++)colors.Add(ink);
                    indices.Add(k);indices.Add(k+1);indices.Add(k+2);
                    indices.Add(k);indices.Add(k+2);indices.Add(k+3);
                }
                pen+=adv+space;
            }
        }

        public void Draw(EarthCamera state,int selected,int hover)
        {
            camera=state;
            if(dirty)
            {
                font.RequestCharactersInTexture(characters,Em);
                foreach(char c in characters)
                    if(font.GetCharacterInfo(c,out var glyph,Em))alphabet[c]=glyph;
                widths.Clear();
                dirty=false;
            }
            points.Clear();colors.Clear();tex.Clear();indices.Clear();occupied.Clear();
            unit=Mathf.Clamp((float)state.Height/1080,.8f,3);
            float z=(float)state.Zoom;
            float map=1-(float)state.TerrainMix;
            float distance=target.nearClipPlane*2;
            layer.transform.localPosition=new Vector3(0,0,distance);
            layer.transform.localScale=Vector3.one*(distance*2*Mathf.Tan(target.fieldOfView*Mathf.Deg2Rad*.5f)/(float)camera.Height);
            float k=(float)state.Scale;
            foreach(var path in nations)
            {
                float span=(float)path.Span*k*1.03f;
                float size=Mathf.Min(68*unit,span/(Width(path.Name)+.18f));
                if(z>8 && span>.36f*state.Width)continue;
                float alpha=map*Mathf.InverseLerp(7.5f,10.5f,size/unit)*Mathf.InverseLerp(.91f,.48f,span/(float)state.Width);
                Write(path.Name,path.Center,path.Angle,size,span,(float)path.Bend,new Color(.11f,.085f,.065f,.89f*alpha));
            }
            Write("Greenland",new Point(-43,-73),-.17,Mathf.Min(30*unit,4.2f*k),22*k,-.03f,
                new Color(.11f,.16f,.17f,map*.74f));
            void StateName(int i,bool important)
            {
                if(i<0 || i>=order.Length)return;
                bool towns=map<.5f;
                float fade=towns?(1-map)*Mathf.InverseLerp(760,150,z):map*Mathf.InverseLerp(4,10,z);
                if(fade<=0)return;
                string name=towns?geo.Towns[i]:geo.Names[i];
                var center=towns ? geo.Centers[i] : geo.LabelCenters[i];
                if(Math.Abs(EarthCamera.Wrap(center.X-camera.X))*k>state.Width || Math.Abs(center.Y-camera.South)*k>state.Height*2)return;
                float size=unit*(important?22:towns?16:18);
                Color ink=towns?new Color(1,.96f,.82f,fade):new Color(.15f,.10f,.06f,.88f*fade);
                Write(name,center,0,size,important?450*unit:Mathf.Min(260*unit,2.4f*k),0,ink);
            }
            StateName(hover,true);
            StateName(selected,true);
            if(z>4 && z<760)foreach(int i in order)StateName(i,false);
            foreach(var sea in waters)
            {
                float span=(float)sea.span*k;
                float size=Mathf.Min(26*unit,span/(Width(sea.text)+.8f));
                float alpha=Mathf.InverseLerp(11,17,size/unit)*Mathf.InverseLerp(.76f,.4f,span/(float)state.Width);
                var color=Color.Lerp(new Color(.73f,.88f,.86f),new Color(.23f,.30f,.26f),map);
                color.a=.57f*alpha;
                Write(sea.text,sea.location,sea.angle,size,span,-.035f,color);
            }
            mesh.Clear();
            mesh.SetVertices(points);mesh.SetColors(colors);mesh.SetUVs(0,tex);
            mesh.SetTriangles(indices,0);
        }

        public void Dispose()
        {
            Font.textureRebuilt-=Rebuild;
            void Free(Object obj)
            {
                if(Application.isPlaying)Object.Destroy(obj);
                else Object.DestroyImmediate(obj);
            }
            Free(layer);Free(mesh);
            if(owns)Free(font);
        }
    }
}
