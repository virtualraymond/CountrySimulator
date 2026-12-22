using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;
using FontAsset=UnityEngine.TextCore.Text.FontAsset;

namespace Ledger.Player
{
    // Artwork is released by OnDestroy. Static navigation definitions are immutable.
    [Unity.Scripting.LifecycleManagement.NoAutoStaticsCleanup]
    public sealed partial class CampaignScreen
    {
        static JObject paintings;
        static readonly Dictionary<string,Texture2D> textures=new Dictionary<string,Texture2D>();
        static Font face,displayFace;
        static FontAsset pageFace,symbolFace;
        static Color Brass => new Color32(195,156,88,255);
        static Color Paper => new Color32(245,237,209,255);
        static Color Slate => new Color32(35,46,60,255);
        static Color Dark => new Color32(39,37,33,255);

        // At 16:9 this leaves 440 units for reports and 268 for the outliner.
        const float CampaignWidth=1664f;
        void InitPresentation()
        {
            var settings=GetComponent<UIDocument>().panelSettings;
            settings.referenceResolution=new Vector2Int((int)CampaignWidth,936);
            settings.match=0;
            paintings=JObject.Parse(File.ReadAllText(Path.Combine(directory,"interface.json")));
            face=Font.CreateDynamicFontFromOSFont(new[]{"Palatino Linotype","Georgia"},42);
            displayFace=Font.CreateDynamicFontFromOSFont(new[]{"Baskerville Old Face","Georgia","Times New Roman"},64);
            // OS family selection does not guarantee per-glyph fallback for sort arrows and chevrons.
            symbolFace=FontAsset.CreateFontAsset("Times New Roman","Regular",90);
            if(!symbolFace)symbolFace=FontAsset.CreateFontAsset("Arial","Regular",90);
            if(symbolFace)pageFace=FontAsset.CreateFontAsset(face);
            if(pageFace)pageFace.fallbackFontAssetTable=new List<FontAsset>{symbolFace};
            page.style.unityFontDefinition=pageFace?FontDefinition.FromSDFFont(pageFace):FontDefinition.FromFont(face);
            page.style.color=Paper;
        }
        // A visit may use decoded pixels only while mounting its own controls.
        // Workers receive immutable catalog values and never touch Unity objects.
        sealed class PaintingBatch : IDisposable
        {
            sealed class ImageFile
            {
                internal string path;
                internal int width,height;
                internal volatile bool taken;
                internal byte[] pixels;
            }

            const int MaxWorkers=3;
            const int MaxImages=128;
            const int MaxBytes=48*1024*1024;
            static int workers;
            readonly Dictionary<string,ImageFile> files=new Dictionary<string,ImageFile>();
            readonly List<ImageFile> queue=new List<ImageFile>();
            readonly string root=Path.Combine(Application.streamingAssetsPath,"Ledger","Paintings");
            readonly Func<bool> obsolete;
            int remaining=MaxBytes,index=-1;
            volatile bool stopped;

            internal PaintingBatch(Func<bool> obsolete) { this.obsolete=obsolete; }

            internal void Add(string key,bool large=false,int tile=0)
            {
                if(queue.Count>=MaxImages || !(paintings?[key] is JArray choices))return;
                var file=PaintingFile(choices,large,tile,out bool native);
                if(tile!=0 && !native)return;
                string path=(string)file[0];
                if(textures.ContainsKey(path) || files.ContainsKey(path))return;
                int w=(int)file[1],h=(int)file[2];
                if(w<=0 || h<=0 || (long)w*h>remaining/4)return;
                remaining-=w*h*4;
                var image=new ImageFile{path=Path.Combine(root,path),width=w,height=h};
                files.Add(path,image);
                queue.Add(image);
            }

            internal void Start(bool singleWorker)
            {
                int limit=Math.Min(queue.Count,singleWorker?1:MaxWorkers);
                for(int i=0;i<limit;i++)
                {
                    if(Interlocked.Increment(ref workers)>MaxWorkers)
                    {
                        Interlocked.Decrement(ref workers);
                        break;
                    }
                    try { _=Task.Run(Decode); }
                    catch(Exception)
                    {
                        // Prefetch is optional. Keep the report reader busy until its task completes.
                        Interlocked.Decrement(ref workers);
                        break;
                    }
                }
            }

            // The report identifies active production methods. Reserve the bounded
            // batch for these and the actual directory tiles before optional icons.
            internal void Directory(JObject view)
            {
                if(view["directory"]?["byId"] is JObject facts)
                    foreach(var site in facts.Properties())
                        if(site.Value["plates"] is JArray plates)
                            foreach(var plate in plates)Add("pm-"+(string)plate["id"]);
                if(view["buildings"] is JArray rows)
                    foreach(var type in rows.Select(b=>(string)b["type"]).Distinct())
                    {
                        if(string.IsNullOrEmpty(type) || type=="plots")continue;
                        string key=BuildingVariant(type,false);
                        Add(key,true,key.StartsWith("bi-",StringComparison.Ordinal)?176:0);
                        if(type is "garment" or "furniture")Add(BuildingVariant(type,true),true,176);
                    }
                foreach(var finish in new[]{"normal","disabled","mixed","active"})Add("action-plates-"+finish,true);
                foreach(var entry in paintings.Properties())
                    if(entry.Name.StartsWith("action-",StringComparison.Ordinal))Add(entry.Name);
                Start(false);
            }

            void Decode()
            {
                try
                {
                    while(!stopped && !obsolete())
                    {
                        int next=Interlocked.Increment(ref index);
                        if(next>=queue.Count)return;
                        var file=queue[next];
                        if(file.taken)continue;
                        try
                        {
                            var pixels=Ledger.RealEarth.EarthImages.Decode(file.path,file.width,file.height);
                            if(!stopped && !file.taken)Volatile.Write(ref file.pixels,pixels);
                        }
                        // Retry on demand so an unused asset cannot fail navigation.
                        catch(Exception) { }
                    }
                }
                finally { Interlocked.Decrement(ref workers); }
            }

            internal byte[] Take(string path)
            {
                if(!files.TryGetValue(path,out var file))return null;
                file.taken=true;
                return Interlocked.Exchange(ref file.pixels,null);
            }

            public void Dispose()
            {
                stopped=true;
                foreach(var file in queue)Interlocked.Exchange(ref file.pixels,null);
            }
        }

        sealed class ArtWarmup : IDisposable
        {
            readonly struct Work
            {
                internal readonly string path;
                internal readonly int width,height;
                internal readonly bool method;

                internal Work(string path,int width,int height,bool method)
                {
                    this.path=path;
                    this.width=width;
                    this.height=height;
                    this.method=method;
                }
            }

            readonly string root=Path.Combine(Application.streamingAssetsPath,"Ledger","Paintings");
            readonly SemaphoreSlim slots=new SemaphoreSlim(16);
            readonly Queue<(int index,int width,int height,byte[] pixels)> ready=
                new Queue<(int,int,int,byte[])>();
            readonly TaskCompletionSource<bool> front=
                new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            int index=-1;
            volatile bool stopped;

            internal Task Front=>front.Task;

            internal ArtWarmup()
            {
                try
                {
                    var files=new List<Work>();
                    var seen=new HashSet<string>(StringComparer.Ordinal);
                    void Add(string key,bool large,bool limited)
                    {
                        if(!(paintings[key] is JArray choices) || choices.Count==0)return;
                        try
                        {
                            var file=PaintingFile(choices,large,0,out _);
                            string path=(string)file[0];
                            int w=(int)file[1],h=(int)file[2];
                            if(string.IsNullOrEmpty(path) || w<=0 || h<=0)return;
                            if(limited && (w>128 || h>128))return;
                            if(textures.ContainsKey(path) || !seen.Add(path))return;
                            files.Add(new Work(path,w,h,key.StartsWith("pm-",StringComparison.Ordinal)));
                        }
                        catch(Exception) { }
                    }

                    Add("title",true,false);
                    foreach(var entry in paintings.Properties())
                        if(entry.Name.StartsWith("ui-",StringComparison.Ordinal))Add(entry.Name,false,false);
                    int priority=files.Count;
                    foreach(var entry in paintings.Properties())
                        if(entry.Name!="title" && !entry.Name.StartsWith("ui-",StringComparison.Ordinal))
                            Add(entry.Name,false,true);
                    _=Pump(files.ToArray(),priority);
                }
                catch(Exception)
                {
                    Dispose();
                    slots.Dispose();
                }
            }

            async Task Decode(Work[] files)
            {
                while(!stopped)
                {
                    int next=Interlocked.Increment(ref index);
                    if(next>=files.Length)return;
                    await slots.WaitAsync().ConfigureAwait(false);
                    if(stopped)return;
                    var file=files[next];
                    int w=file.width,h=file.height;
                    byte[] pixels=null;
                    try
                    {
                        var raw=Ledger.RealEarth.EarthImages.Decode(Path.Combine(root,file.path),w,h);
                        if(file.method)raw=CenterMethodIcon(raw,ref w,ref h);
                        pixels=FlipPainting(raw,w,h);
                    }
                    catch(Exception) { }
                    lock(ready)
                    {
                        if(stopped)return;
                        ready.Enqueue((next,w,h,pixels));
                    }
                }
            }

            async Task Pump(Work[] files,int priority)
            {
                Task first=Task.CompletedTask,second=Task.CompletedTask;
                try
                {
                    if(priority==0)front.TrySetResult(true);
                    if(files.Length==0)return;
                    first=Task.Run(()=>Decode(files));
                    if(files.Length>1)second=Task.Run(()=>Decode(files));
                    int remaining=files.Length,pending=priority;
                    var clock=new System.Diagnostics.Stopwatch();
                    while(!stopped && remaining>0)
                    {
                        clock.Restart();
                        while(!stopped && clock.Elapsed.TotalMilliseconds<(pending>0?6:2))
                        {
                            (int index,int width,int height,byte[] pixels) item;
                            lock(ready)
                            {
                                if(ready.Count==0)break;
                                item=ready.Dequeue();
                            }
                            try
                            {
                                string path=files[item.index].path;
                                if(item.pixels!=null && !textures.ContainsKey(path))
                                    UploadPainting(path,item.pixels,item.width,item.height,false);
                            }
                            catch(Exception) { }
                            finally { slots.Release(); }
                            remaining--;
                            if(item.index<priority && --pending==0)front.TrySetResult(true);
                        }
                        if(remaining==0 || stopped || first.IsFaulted || second.IsFaulted)break;
                        await Awaitable.NextFrameAsync();
                    }
                }
                catch(Exception) { }
                finally
                {
                    Dispose();
                    try { await Task.WhenAll(first,second).ConfigureAwait(false); }
                    catch(Exception) { }
                    slots.Dispose();
                }
            }

            public void Dispose()
            {
                lock(ready)
                {
                    if(stopped)return;
                    stopped=true;
                    ready.Clear();
                    // Wake both workers even if all upload slots were occupied.
                    slots.Release(2);
                }
                front.TrySetResult(true);
            }
        }

        ArtWarmup artWarmup;
        static PaintingBatch mountingArt;
        readonly HashSet<string> preparedRoutes=new HashSet<string>();

        PaintingBatch PreparePaintings(string route,int version)
        {
            if(preparedRoutes.Contains(route))return null;
            if(route=="buildings-directory")route="buildings";
            if(route is "construction-queue" or "construction-returns" or "construction-planner")route="construction";
            if(route!="laws" && route!="buildings" && route!="construction" && route!="market-panel" &&
                route!="research" && route!="budget-overview" &&
                (route!="trade-summary" || session.DisplayDay.Week<=0))return null;
            var batch=new PaintingBatch(()=>Volatile.Read(ref navigationVersion)!=version ||
                Volatile.Read(ref nextAction)!=null);
            void Group(string prefix,bool large=false,int tile=0)
            {
                foreach(var entry in paintings.Properties())
                    if(entry.Name.StartsWith(prefix,StringComparison.Ordinal))batch.Add(entry.Name,large,tile);
            }
            try
            {
                switch(route)
                {
                    case "laws":
                        if(setup.UsesEarthAtlas && nation=="usa")
                        {
                            batch.Add("bn-usa-1836-office",true);
                            batch.Add("ru-usa-1836",true);
                        }
                        batch.Add("ru-"+nation,true);
                        batch.Add("ui-politics-brass-bezel",true);
                        batch.Add("bn-parliament",true);
                        Group("pt-",true);
                        break;
                    case "buildings":
                        batch.Add("bg-directory-header",true);
                        batch.Add("bn-directory-building-title",true);
                        batch.Add("bn-directory-registry-footer",true);
                        batch.Add("bn-filter-gradient",true);
                        batch.Add("bn-directory-sort-normal");
                        batch.Add("bn-directory-sort-selected");
                        batch.Add("bn-filter-normal");
                        batch.Add("bn-filter-selected");
                        break;
                    case "construction":
                        batch.Add("bg-directory-header",true);
                        batch.Add("bn-directory-building-title",true);
                        batch.Add("bi-construction",true);
                        if(!(paintings["bi-construction"] is JArray))batch.Add("ui-ic-crane",true);
                        batch.Add("queue-progress-track",true);
                        batch.Add("queue-progress-fill",true);
                        batch.Add("queue-progress-leading-edge",true);
                        batch.Add("bn-directory-sort-normal",true);
                        batch.Add("bn-directory-sort-selected",true);
                        batch.Add("bn-filter-normal",true);
                        batch.Add("bn-filter-selected",true);
                        // Match the size requested by the queue's Art and Painting calls.
                        foreach(var entry in paintings.Properties())
                            if(entry.Name.StartsWith("queue-ui-",StringComparison.Ordinal))
                                batch.Add(entry.Name,entry.Name is not ("queue-ui-bricks" or "queue-ui-expand" or
                                    "queue-ui-collapse" or "queue-ui-all" or "queue-ui-administration" or
                                    "queue-ui-agriculture" or "queue-ui-industry"));
                        break;
                    case "market-panel":
                        batch.Add("bn-harvest",true);
                        Group("g-");
                        break;
                    case "trade-summary":
                        batch.Add("bn-port",true);
                        Group("g-");
                        break;
                    case "research":
                        batch.Add("bg-techtree",true);
                        batch.Add("bn-laboratory",true);
                        Group("bi-");
                        break;
                    case "budget-overview": batch.Add("bn-bank",true); break;
                }
                return batch;
            }
            catch(Exception)
            {
                batch.Dispose();
                return null;
            }
        }

        static JToken PaintingFile(JArray choices,bool large,int tilePixels,out bool native)
        {
            // Use the native 4K tile export without a mip chain. Keep
            // the normal full-size fallback for older painting catalogs.
            var file=large ? choices.Last : choices.First;
            native=false;
            if(tilePixels>0)
                for(int i=1;i<choices.Count-1;i++)
                    if((int)choices[i][1]==tilePixels && (int)choices[i][2]==tilePixels)
                    {
                        file=choices[i];
                        native=true;
                        break;
                    }
            return file;
        }

        static Texture2D Painting(string key,bool large=false,bool gilded=false,int tilePixels=0)
        {
            if(string.IsNullOrEmpty(key) || !(paintings?[key] is JArray choices)) return null;
            var file=PaintingFile(choices,large,tilePixels,out bool native);
            string path=(string)file[0];
            string cacheKey=gilded?"gilded/"+path:path;
            if(textures.TryGetValue(cacheKey,out var tex))return tex;
            int w=(int)file[1],h=(int)file[2];
            var pixels=mountingArt?.Take(path) ?? Ledger.RealEarth.EarthImages.Decode(Path.Combine(Application.streamingAssetsPath,"Ledger","Paintings",path),w,h);
            if(key.StartsWith("pm-",StringComparison.Ordinal))
                pixels=CenterMethodIcon(pixels,ref w,ref h);
            // Filter emblems share the painted alpha and relief of the original
            // icon. Cache the brass variant separately from full-colour goods.
            if(gilded)
            {
                for(int p=0;p<pixels.Length;p+=4)
                {
                    if(pixels[p+3]==0)continue;
                    int light=(54*pixels[p]+183*pixels[p+1]+19*pixels[p+2])>>8;
                    int glint=Math.Max(0,light-156);
                    pixels[p]=(byte)Math.Min(255,77+light);
                    pixels[p+1]=(byte)Math.Min(248,54+light*7/8);
                    pixels[p+2]=(byte)Math.Min(198,25+light/2+glint/2);
                }
            }
            return UploadPainting(cacheKey,FlipPainting(pixels,w,h),w,h,native);
        }

        static byte[] FlipPainting(byte[] pixels,int w,int h)
        {
            var flip=new byte[pixels.Length];
            for(int y=0;y<h;y++) Buffer.BlockCopy(pixels,y*w*4,flip,(h-1-y)*w*4,w*4);
            return flip;
        }

        static Texture2D UploadPainting(string cacheKey,byte[] flip,int w,int h,bool native)
        {
            var tex=new Texture2D(w,h,TextureFormat.RGBA32,!native);
            try
            {
                tex.wrapMode=TextureWrapMode.Clamp;
                tex.SetPixelData(flip,0);
                tex.Apply(!native,true);
                return textures[cacheKey]=tex;
            }
            catch
            {
                Destroy(tex);
                throw;
            }
        }

        static byte[] CenterMethodIcon(byte[] pixels,ref int w,ref int h)
        {
            int Luma(int i)=>(54*pixels[i]+183*pixels[i+1]+19*pixels[i+2])>>8;
            bool opaque=true;
            for(int i=3;i<pixels.Length;i+=4)
                if(pixels[i]!=255){opaque=false;break;}

            // Some method paintings use a dark matte in place of transparency.
            int left=w,right=-1,top=h,bottom=-1;
            for(int y=0,i=0;y<h;y++)
            for(int x=0;x<w;x++,i+=4)
            {
                if(opaque ? Luma(i)<65 : pixels[i+3]<128)continue;
                left=Math.Min(left,x);right=Math.Max(right,x);
                top=Math.Min(top,y);bottom=Math.Max(bottom,y);
            }
            if(right<0)return pixels;
            int dx=w-1-left-right,dy=h-1-top-bottom;
            int pad=Math.Max(Math.Abs(dx),Math.Abs(dy));
            if(pad==0)return pixels;

            // Keep the entire original and split the extra space around its subject.
            int width=w+pad,height=h+pad,x0=(pad+dx)/2,y0=(pad+dy)/2;
            var canvas=new byte[width*height*4];
            if(opaque)
            {
                int corner=0;
                for(int y=0;y<2;y++)
                for(int x=0;x<2;x++)
                {
                    int i=(y*(h-1)*w+x*(w-1))*4;
                    if(Luma(i)<Luma(corner))corner=i;
                }
                for(int i=0;i<canvas.Length;i+=4)
                {
                    canvas[i]=pixels[corner];canvas[i+1]=pixels[corner+1];
                    canvas[i+2]=pixels[corner+2];canvas[i+3]=255;
                }
            }
            for(int y=0;y<h;y++)
                Buffer.BlockCopy(pixels,y*w*4,canvas,((y+y0)*width+x0)*4,w*4);
            w=width;h=height;
            return canvas;
        }

        // One cached illustration for the US opening standard. It is an identity
        // mark, independent of the simulation's later state boundaries.
        static Texture2D OpeningStarsAndStripes()
        {
            const string key="opening-standard-usa";
            if(textures.TryGetValue(key,out var stored))return stored;
            const int width=390,height=260;
            var pixels=new Color32[width*height];
            Color red=new Color32(173,53,54,255),ivory=new Color32(247,235,208,255);
            Color blue=new Color32(40,59,98,255);
            var light=new float[width];
            var wave=new float[width];
            for(int x=0;x<width;x++){
                float phase=x*.049f+.45f*Mathf.Sin(x*.022f);
                light[x]=.87f+.13f*Mathf.Sin(phase)+.055f*Mathf.Sin(phase*2+.4f);
                wave[x]=4*Mathf.Cos(phase)+2*Mathf.Sin(.019f*x);
            }
            // A six-by-four field. Cache the small star mask once for all 24 stars.
            var stars=new bool[30*35];
            for(int j=0;j<35;j++)
            for(int i=0;i<30;i++){
                float dx=i-14.5f,dy=j-17;
                float angle=Mathf.Repeat(Mathf.Atan2(dx,-dy),Mathf.PI*.4f);
                float radius=10*Mathf.Cos(Mathf.PI*.4f)/Mathf.Cos(Mathf.Min(angle,Mathf.PI*.4f-angle)-Mathf.PI*.4f);
                stars[j*30+i]=dx*dx+dy*dy<=radius*radius;
            }
            for(int y=0;y<height;y++)
            for(int x=0;x<width;x++){
                int v=Mathf.Clamp(y+Mathf.RoundToInt(wave[x]),0,height-1);
                var dye=x<180&&v<140?(stars[(v%35)*30+x%30]?ivory:blue):v/20%2==0?red:ivory;
                float grain=light[x]+((x+y)%2==0?.026f:-.026f);
                pixels[(height-1-y)*width+x]=new Color(dye.r*grain,dye.g*grain,dye.b*grain,1);
            }
            var cloth=new Texture2D(width,height,TextureFormat.RGBA32,true){wrapMode=TextureWrapMode.Clamp};
            cloth.SetPixels32(pixels);
            cloth.Apply(true,true);
            return textures[key]=cloth;
        }

        // Resolve names once per report. Earth stores longitude and degrees south.
        Dictionary<string,string> ReportStateNames(IEnumerable<string> states)
        {
            var names=new Dictionary<string,string>();
            var first=new Dictionary<string,string>();
            foreach(string id in states)
            {
                var state=setup.Tables.Find("states",id);
                string label=(string)state?["name"]??id;
                names[id]=label;
                if(first.TryAdd(label,id))continue;
                string prior=first[label];
                var other=setup.Tables.Find("states",prior);
                double dx=((double?)state?["x"]??0)-((double?)other?["x"]??0);
                double dy=((double?)state?["y"]??0)-((double?)other?["y"]??0);
                if(Math.Abs(dx)>Math.Abs(dy))
                {
                    names[id]=label+(dx>0?" (E)":" (W)");
                    names[prior]=label+(dx>0?" (W)":" (E)");
                }
                else if(dy!=0)
                {
                    names[id]=label+(dy>0?" (S)":" (N)");
                    names[prior]=label+(dy>0?" (N)":" (S)");
                }
                else
                {
                    names[id]=label+" · "+id;
                    names[prior]=label+" · "+prior;
                }
            }
            return names;
        }

        internal static Image NationBanner(VisualElement parent,string id,int width,int height)
        {
            var flag=Art(parent,"fl-"+id,width,height);
            if(flag.image==null&&id=="usa")flag.image=OpeningStarsAndStripes();
            if(flag.image!=null)return flag;
            // A national monogram distinguishes countries without painted artwork.
            // Do not assign invented historical colours or arms.
            string initials=(id??"").ToUpperInvariant();
            flag.style.backgroundImage=Lacquer(true);
            Edge(flag,Brass,1,2);
            flag.style.justifyContent=Justify.Center;
            var mark=BarText(flag,initials,Math.Max(8,Math.Min(height/2,width/Math.Max(2,initials.Length))),BarIvory);
            mark.style.unityTextAlign=TextAnchor.MiddleCenter;
            mark.style.unityFontDefinition=FontDefinition.FromFont(displayFace);
            return flag;
        }

        internal static Image Art(VisualElement parent,string key,int width,int height,bool gilded=false,bool directoryTile=false)
        {
            var texture=key!=null && key.StartsWith("ig-",StringComparison.Ordinal)?InterestGroupTexture(key):null;
            if(texture==null)texture=Painting(key,width>42,gilded,directoryTile?176:0);
            var img=new Image{image=texture,scaleMode=ScaleMode.ScaleToFit,pickingMode=PickingMode.Ignore};
            img.style.width=width;
            img.style.height=height;
            img.style.flexShrink=0;
            if(img.image==null && VectorGood(key))
                img.generateVisualContent+=ctx=>PaintGood(ctx.painter2D,key,img.contentRect);
            parent.Add(img);
            return img;
        }
        // These inventory symbols in ui/kit/goods-svg.js use a 24-unit viewBox.
        static bool VectorGood(string key)=>key is "g-fruit" or "g-consumer_services" or "g-opium"
            or "g-transportation" or "g-radios" or "g-aeroplanes" or "g-luxury_clothes" or "g-fine_art";

        static void PaintGood(Painter2D pen,string key,Rect box)
        {
            float unit=Mathf.Min(box.width,box.height)/24;
            if(unit<=0)return;
            Color gold=new Color32(237,183,93,255),cream=new Color32(255,235,188,255),
                rust=new Color32(173,85,56,255),blue=new Color32(121,189,218,255),
                green=new Color32(145,190,96,255),ink=new Color32(57,41,28,255);
            Vector2 At(float x,float y)=>box.center+new Vector2(x-12,y-12)*unit;
            void Segment(float x,float y,float u,float v,Color tint,float width=1.6f)
            {
                pen.strokeColor=tint;pen.lineWidth=width*unit;pen.lineCap=LineCap.Round;
                pen.BeginPath();pen.MoveTo(At(x,y));pen.LineTo(At(u,v));pen.Stroke();
            }
            void Disc(float x,float y,float radius,Color tint)
            {
                pen.fillColor=tint;
                pen.BeginPath();pen.Arc(At(x,y),radius*unit,Angle.Degrees(0),Angle.Degrees(360));pen.Fill();
            }
            void Shape(Color tint,params int[] points)
            {
                pen.fillColor=tint;
                pen.BeginPath();pen.MoveTo(At(points[0],points[1]));
                for(int i=2;i<points.Length;i+=2)pen.LineTo(At(points[i],points[i+1]));
                pen.ClosePath();pen.Fill();
            }
            switch(key)
            {
                case "g-fruit":
                    Color red=new Color32(222,88,66,255);
                    Disc(8,14,7,red);Disc(15,14,7,red);
                    pen.strokeColor=green;pen.lineWidth=2*unit;
                    pen.BeginPath();pen.MoveTo(At(12,9));pen.QuadraticCurveTo(At(12,2),At(20,3));
                    pen.QuadraticCurveTo(At(18,7),At(12,7));pen.Stroke();
                    Segment(5,14,7,11,cream);
                    break;
                case "g-consumer_services":
                    Shape(rust,4,10,20,10,20,21,4,21);
                    Shape(gold,4,3,20,3,23,11,1,11);
                    Segment(7,5,6,10,cream,2);Segment(12,5,12,10,cream,2);
                    Segment(17,5,18,10,cream,2);Segment(6,15,18,15,cream,2);
                    break;
                case "g-opium":
                    Segment(12,23,12,9,green,2);Segment(12,21,19,17,green,2);
                    Disc(12,9,7,rust);Segment(6,3,18,3,gold);
                    Segment(12,6,12,13,gold);Segment(8,6,8,12,gold);Segment(16,6,16,12,gold);
                    break;
                case "g-transportation":
                    Shape(blue,3,5,21,5,21,17,3,17);
                    Segment(5,9,19,9,cream);Segment(9,6,9,12,cream);Segment(15,6,15,12,cream);
                    for(int x=6;x<=18;x+=12)
                    {
                        Disc(x,18,4,ink);Disc(x,18,3,gold);Disc(x,18,2,new Color32(68,50,31,255));Disc(x,18,1,cream);
                    }
                    break;
                case "g-radios":
                    Shape(rust,2,6,22,6,22,21,2,21);
                    Disc(9,13,5,gold);Disc(9,13,3,ink);
                    Segment(16,10,19,10,cream);Segment(16,14,19,14,cream);Segment(6,6,15,1,cream);
                    break;
                case "g-aeroplanes":
                    Shape(cream,11,2,13,2,14,9,23,13,23,16,14,15,13,20,16,21,16,23,8,23,8,21,11,20,10,15,1,16,1,13,10,9);
                    break;
                case "g-luxury_clothes":
                    Shape(new Color32(172,98,148,255),9,2,15,2,16,9,22,21,2,21,8,9);
                    Segment(8,9,16,9,gold,2);Segment(6,18,18,18,gold,2);
                    Segment(10,3,12,6,gold,2);Segment(12,6,14,3,gold,2);
                    break;
                case "g-fine_art":
                    Shape(gold,2,3,22,3,22,21,2,21);
                    Shape(blue,5,6,19,6,19,18,5,18);
                    Disc(15,9,2,cream);Shape(green,5,18,5,15,10,10,19,18);
                    break;
            }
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
            Color top=warm?new Color32(51,48,42,255):new Color32(67,87,107,255);
            Color bottom=warm?new Color32(36,35,31,255):new Color32(36,48,59,255);
            for(int y=0;y<h;y++)
            {
                float v=(float)y/(h-1);
                float streak=Noise()*.014f;
                float edgeShade=warm?Mathf.Pow(v,35)*.036f:0;
                Color baseTone=Color.Lerp(bottom,top,warm?v:.2f+.78f*v);
                for(int x=0;x<w;x++)
                {
                    float u=(float)x/(w-1),side=Mathf.Abs(2*u-1);
                    float dust=Noise()*.028f;
                    if(warm)
                    {
                        dust+=(Mathf.PerlinNoise(x*.012f,y*.012f)-.5f)*.022f;
                        dust-=Mathf.Pow(side,10)*.042f+edgeShade;
                    }
                    else
                    {
                        dust+=streak+(Mathf.PerlinNoise(x*.008f,y*.15f)-.5f)*.04f;
                        dust+=.028f*(1-side*side)-.075f*Mathf.Pow(side,7);
                        if(y>=h-2)dust+=.12f;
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
            b.style.borderTopColor=(Color)new Color32(130,125,109,255);
            b.style.borderLeftColor=(Color)new Color32(84,81,72,255);
            b.style.borderBottomColor=(Color)new Color32(12,15,17,255);
            b.style.textShadow=new TextShadow{offset=new Vector2(0,1),blurRadius=1.5f,color=Color.black};
            b.RegisterCallback<PointerEnterEvent>(_=>b.style.unityBackgroundImageTintColor=new Color(1.24f,1.22f,1.12f));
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
                if(f.parent is Toggle || f.parent is RadioButton || f.ClassListContains("directory-search-well"))return;
                f.style.backgroundColor=(Color)new Color32(28,31,33,255);
                f.style.color=Paper;
                Edge(f,new Color32(98,83,59,255));
                f.Query<TextElement>().ForEach(text=>text.style.color=Paper);
            });
        }
        void FlushArt()
        {
            artWarmup?.Dispose();
            artWarmup=null;
            foreach(var t in textures.Values) Destroy(t);
            textures.Clear();
            if(pageFace)Destroy(pageFace);
            pageFace=null;
            if(symbolFace)Destroy(symbolFace);
            symbolFace=null;
            if(face!=null) Destroy(face);
            face=null;
            if(displayFace!=null) Destroy(displayFace);
            displayFace=null;
            paintings=null;
        }
    }
}
