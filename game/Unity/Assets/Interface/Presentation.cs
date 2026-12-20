using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    // Artwork is released by OnDestroy. Static navigation definitions are immutable.
    [Unity.Scripting.LifecycleManagement.NoAutoStaticsCleanup]
    public sealed partial class CampaignScreen
    {
        static JObject paintings;
        static readonly Dictionary<string,Texture2D> textures=new Dictionary<string,Texture2D>();
        static Font face;
        static Color Brass => new Color32(195,156,88,255);
        static Color Paper => new Color32(245,237,209,255);
        static Color Slate => new Color32(35,46,60,255);
        static Color Dark => new Color32(39,37,33,255);

        void InitPresentation()
        {
            var settings=GetComponent<UIDocument>().panelSettings;
            settings.referenceResolution=new Vector2Int(1440,810);
            settings.match=0;
            paintings=JObject.Parse(File.ReadAllText(Path.Combine(directory,"interface.json")));
            face=Font.CreateDynamicFontFromOSFont(new[]{"Palatino Linotype","Georgia"},42);
            page.style.unityFontDefinition=FontDefinition.FromFont(face);
            page.style.color=Paper;
        }
        static Texture2D Painting(string key,bool large=false)
        {
            if(string.IsNullOrEmpty(key) || !(paintings?[key] is JArray choices)) return null;
            var file=large ? choices.Last : choices.First;
            string path=(string)file[0];
            if(textures.TryGetValue(path,out var tex)) return tex;
            int w=(int)file[1],h=(int)file[2];
            var pixels=Ledger.RealEarth.EarthImages.Decode(Path.Combine(Application.streamingAssetsPath,"Ledger","Paintings",path),w,h);
            var flip=new byte[pixels.Length];
            for(int y=0;y<h;y++) Buffer.BlockCopy(pixels,y*w*4,flip,(h-1-y)*w*4,w*4);
            tex=new Texture2D(w,h,TextureFormat.RGBA32,true);
            tex.wrapMode=TextureWrapMode.Clamp;
            tex.SetPixelData(flip,0);
            tex.Apply(true,true);
            return textures[path]=tex;
        }

        internal static Image Art(VisualElement parent,string key,int width,int height)
        {
            var img=new Image{image=Painting(key,width>42),scaleMode=ScaleMode.ScaleToFit,pickingMode=PickingMode.Ignore};
            img.style.width=width;
            img.style.height=height;
            img.style.flexShrink=0;
            // Native versions of the browser's two food-panel vector icons.
            if(img.image==null && (key=="g-fruit"||key=="g-consumer_services"))
            {
                img.generateVisualContent+=ctx=>{
                    var pen=ctx.painter2D;
                    float unit=Mathf.Min(img.contentRect.width,img.contentRect.height)/24;
                    Vector2 At(float x,float y)=>new Vector2(x*unit,y*unit);
                    void Segment(float a,float b,float c,float d,Color tint)
                    {
                        pen.strokeColor=tint;pen.lineWidth=2*unit;
                        pen.BeginPath();pen.MoveTo(At(a,b));pen.LineTo(At(c,d));pen.Stroke();
                    }
                    if(key=="g-fruit")
                    {
                        pen.fillColor=new Color32(222,78,68,255);
                        foreach(int x in new[]{8,15})
                        {
                            pen.BeginPath();pen.Arc(At(x,14),7*unit,Angle.Degrees(0),Angle.Degrees(360));pen.Fill();
                        }
                        pen.fillColor=new Color32(119,180,104,255);
                        pen.BeginPath();pen.MoveTo(At(12,9));pen.QuadraticCurveTo(At(12,2),At(20,3));pen.QuadraticCurveTo(At(18,7),At(12,7));pen.Fill();
                        Segment(5,14,7,11,Paper);
                    }
                    else
                    {
                        pen.fillColor=new Color32(168,91,55,255);
                        pen.BeginPath();pen.MoveTo(At(4,10));pen.LineTo(At(20,10));pen.LineTo(At(20,21));pen.LineTo(At(4,21));pen.ClosePath();pen.Fill();
                        pen.fillColor=new Color32(232,171,81,255);
                        pen.BeginPath();pen.MoveTo(At(4,3));pen.LineTo(At(20,3));pen.LineTo(At(23,11));pen.LineTo(At(1,11));pen.ClosePath();pen.Fill();
                        Segment(7,5,6,10,Paper);Segment(12,5,12,10,Paper);Segment(17,5,18,10,Paper);Segment(6,15,18,15,Paper);
                    }
                };
            }
            parent.Add(img);
            return img;
        }
        internal static void Edge(VisualElement element,Color color,float width=1,float radius=2)
        {
            var s=element.style;
            s.borderTopColor=s.borderBottomColor=s.borderLeftColor=s.borderRightColor=color;
            s.borderTopWidth=s.borderBottomWidth=s.borderLeftWidth=s.borderRightWidth=width;
            s.borderTopLeftRadius=s.borderTopRightRadius=s.borderBottomLeftRadius=s.borderBottomRightRadius=radius;
        }
        internal static Texture2D Lacquer(bool warm=false)
        {
            string key=warm?"patina":"enamel";
            if(textures.TryGetValue(key,out var old)) return old;
            var t=new Texture2D(256,128,TextureFormat.RGBA32,false);
            var pixels=new Color32[256*128];
            var rng=new System.Random(171);
            for(int y=0;y<128;y++)
            for(int x=0;x<256;x++)
            {
                float a=y/127f;
                var col=Color.Lerp(warm?new Color32(31,30,27,255):new Color32(20,29,41,255),
                    warm?new Color32(68,61,54,255):new Color32(69,88,106,255),a);
                float grain=(float)(rng.NextDouble()-.5)*.048f+Mathf.PerlinNoise(x/31f,y/4f)*.042f-.022f;
                if(y==125 || y==126) grain+=.15f;
                if(y<5) grain-=.04f;
                pixels[y*256+x]=col+new Color(grain,grain,grain,0);
            }
            t.SetPixels32(pixels);
            t.wrapMode=TextureWrapMode.Clamp;
            t.Apply(false,true);
            return textures[key]=t;
        }
        static Texture2D Medallion(bool active)
        {
            var key=active?"lit-rim":"dark-rim";
            if(textures.TryGetValue(key,out var cached))return cached;
            const int size=160;
            var tex=new Texture2D(size,size,TextureFormat.RGBA32,true);
            var pixels=new Color32[size*size];
            for(int i=0;i<pixels.Length;i++)
            {
                float x=(i%size+.5f)/80-1, y=(i/size+.5f)/80-1;
                float r=Mathf.Sqrt(x*x+y*y);
                float light=Mathf.Clamp01(.5f+.36f*(y-x));
                float grain=(Mathf.PerlinNoise(x*7,y*32)-.5f)*.08f;
                Color c=Color.Lerp(new Color32(15,24,37,255),active?new Color32(77,149,161,255):new Color32(80,99,115,255),light);
                c*=1-.42f*Mathf.SmoothStep(0,1,Mathf.InverseLerp(.64f,.84f,r));
                if(r>.82f)c=Color.Lerp(Color.black,Slate,light);
                if(r>.86f)
                {
                    float bevel=r<.9f?1-light:light;
                    var low=new Color32(59,42,26,255);
                    var high=new Color32(244,211,146,255);
                    c=Color.Lerp(low,high,bevel);
                    if(r>.96f)c*=.58f;
                }
                c.a=1;
                pixels[i]=c+new Color(grain,grain,grain,0);
            }
            tex.SetPixels32(pixels);
            tex.wrapMode=TextureWrapMode.Clamp;
            tex.Apply(true,true);
            return textures[key]=tex;
        }

        internal static void Enamel(Button b)
        {
            if(b.ClassListContains("enamel"))return;
            b.AddToClassList("enamel");
            b.style.backgroundColor=Slate;
            b.style.backgroundImage=Lacquer();
            b.style.color=Paper;
            b.style.unityTextAlign=TextAnchor.MiddleCenter;
            Edge(b,new Color32(125,107,78,255),1,3);
            b.RegisterCallback<PointerEnterEvent>(_=>b.style.unityBackgroundImageTintColor=new Color(1.35f,1.3f,1.15f));
            b.RegisterCallback<PointerLeaveEvent>(_=>b.style.unityBackgroundImageTintColor=Color.white);
        }

        internal static void Decorate(VisualElement root)
        {
            root.Query<Button>().ForEach(b=>{
                if(b.ClassListContains("enamel") || b.ClassListContains("unity-base-slider__dragger") || b.text==null) return;
                if(!string.IsNullOrWhiteSpace(b.text))
                {
                    Enamel(b);
                    if(b.style.fontSize.value.value>=16) b.style.fontSize=14;
                }
            });
            root.Query<ScrollView>().ForEach(s=>{
                var bar=s.verticalScroller;
                bar.style.minWidth=bar.style.maxWidth=bar.style.width=9;
                bar.Query<VisualElement>().ForEach(part=>{
                    part.style.minWidth=0;
                    part.style.maxWidth=9;
                    part.style.marginLeft=part.style.marginRight=0;
                });
                bar.lowButton.style.display=bar.highButton.style.display=DisplayStyle.None;
                var handle=bar.Q("unity-dragger");
                if(handle!=null){handle.style.backgroundColor=(Color)new Color32(45,80,84,255);Edge(handle,Brass,1,4);}
                var track=bar.Q("unity-tracker");
                if(track!=null) track.style.backgroundColor=Dark;
            });
            root.Query<VisualElement>(className:"unity-base-field__input").ForEach(f=>{
                if(f.parent is Toggle || f.parent is RadioButton)return;
                f.style.backgroundColor=(Color)new Color32(28,31,33,255);
                f.style.color=Paper;
                Edge(f,new Color32(98,83,59,255));
                f.Query<TextElement>().ForEach(text=>text.style.color=Paper);
            });
        }
        static void FlushArt()
        {
            foreach(var t in textures.Values) Destroy(t);
            textures.Clear();
            if(face!=null) Destroy(face);
            face=null;
            paintings=null;
        }
    }
}
