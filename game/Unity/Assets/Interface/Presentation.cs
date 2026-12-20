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
        static Font face,displayFace;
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
            displayFace=Font.CreateDynamicFontFromOSFont(new[]{"Baskerville Old Face","Georgia","Times New Roman"},64);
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
        // A quiet, fine-grained field for long reports. Short control plates catch
        // light along the top edge and fall into shadow at the bottom bevel.
        internal static Texture2D Lacquer(bool warm=false)
        {
            string key=warm?"patina":"enamel";
            if(textures.TryGetValue(key,out var old))return old;
            int w=warm?832:512,h=warm?1024:128;
            var t=new Texture2D(w,h,TextureFormat.RGBA32,true);
            var pixels=new Color32[w*h];
            uint seed=171;
            float Noise(){
                seed=unchecked(seed*1664525u+1013904223u);
                return ((seed>>16)/65535f-.5f);
            }
            Color top=warm?new Color32(57,53,46,255):new Color32(62,80,101,255);
            Color bottom=warm?new Color32(29,29,27,255):new Color32(18,27,39,255);
            for(int y=0;y<h;y++)
            {
                float v=(float)y/(h-1);
                float streak=Noise()*.02f;
                Color baseTone=Color.Lerp(bottom,top,warm?v:.2f+.78f*v);
                for(int x=0;x<w;x++)
                {
                    float u=(float)x/(w-1),side=Mathf.Abs(2*u-1);
                    float dust=Noise()*.028f;
                    if(warm)
                    {
                        dust+=(Mathf.PerlinNoise(x*.012f,y*.012f)-.5f)*.022f;
                        dust-=Mathf.Pow(side,10)*.042f+Mathf.Pow(v,35)*.036f;
                    }
                    else
                    {
                        dust+=streak+(Mathf.PerlinNoise(x*.008f,y*.15f)-.5f)*.04f;
                        dust+=.055f*(1-side*side)-.09f*Mathf.Pow(side,7);
                        if(y>=h-4)dust+=.15f;
                        else if(y<7)dust-=.06f;
                    }
                    pixels[y*w+x]=baseTone+new Color(dust,dust,dust,0);
                }
            }
            t.SetPixels32(pixels);
            t.wrapMode=TextureWrapMode.Clamp;
            t.Apply(true,true);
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
                float angle=Mathf.Atan2(y,x);
                float light=.5f+.5f*Mathf.Cos(angle-2.12f);
                float grain=(Mathf.PerlinNoise(x*8,y*37)-.5f)*.08f;
                float sheen=Mathf.Clamp01(.55f+.43f*y-.14f*x);
                Color c=Color.Lerp(new Color32(11,20,31,255),active?new Color32(84,160,169,255):new Color32(78,100,123,255),sheen);
                c*=1-.42f*Mathf.SmoothStep(0,1,Mathf.InverseLerp(.63f,.81f,r));
                if(r>.78f)c=Color.Lerp(Color.black,Slate,light);
                if(r>.82f){
                    float cut=r<.86f||r>.946f?1-light:light;
                    float shine=.33f*Mathf.Pow(.5f+.5f*Mathf.Cos(angle*3+1.7f),6);
                    Color low=active?new Color32(128,64,21,255):new Color32(49,35,24,255);
                    Color high=active?new Color32(255,252,179,255):new Color32(223,190,128,255);
                    c=Color.Lerp(low,high,cut+shine);
                    if(r>.86f&&r<.89f)c*=.46f;
                    if(r>.89f&&r<.92f)c*=.92f+.08f*Mathf.Sin(angle*84);
                    if(r>.98f)c*=.36f;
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
            Edge(b,new Color32(33,29,25,255),1,3);
            b.style.borderTopColor=(Color)new Color32(158,144,111,255);
            b.style.borderLeftColor=(Color)new Color32(101,91,71,255);
            b.style.borderBottomColor=(Color)new Color32(12,15,17,255);
            b.style.textShadow=new TextShadow{offset=new Vector2(0,1),blurRadius=1.5f,color=Color.black};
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
                if(handle!=null){handle.style.backgroundColor=(Color)new Color32(45,80,84,255);Edge(handle,new Color32(141,120,87,255),1,4);}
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
            if(displayFace!=null) Destroy(displayFace);
            displayFace=null;
            paintings=null;
        }
    }
}
