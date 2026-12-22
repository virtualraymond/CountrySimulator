using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using Point = Ledger.RealEarth.EarthCamera.Point;

namespace Ledger.RealEarth.Editor
{
    public static class MapCheck
    {
        // Fixed-step camera demonstration. This deliberately reads the GPU
        // back every frame and must never be used to measure live performance.
        static void Capture(EarthTerrain earth, Camera cam, RenderTexture rt, string output)
        {
            Directory.CreateDirectory(output);
            var frame=new Texture2D(rt.width,rt.height,TextureFormat.RGB24,false);
            var c=earth.Camera;
            c.ReducedMotion=true;
            c.World();
            bool wheel=Environment.GetEnvironmentVariable("LEDGER_WHEEL")=="1";
            var pointer=new Point(rt.width*.5,rt.height*.5);
            if(wheel)
            {
                earth.Select(earth.Geography.Towns.IndexOf("Indianapolis"));
                c.Focus(new Point(-86.8,-40.7),32,0);
            }
            c.ReducedMotion=false;
            try
            {
                for(int i=0;i<(wheel?300:720);i++)
                {
                    if(wheel)
                    {
                        if(i%60==30)c.Wheel(pointer,(i/60)%2==0?1:-1);
                    }
                    else switch(i)
                    {
                        case 48:c.Focus(new Point(-92,-44),4,1.8);break;
                        case 145:earth.Select(earth.Geography.Towns.IndexOf("Indianapolis"));break;
                        case 186:c.Focus(new Point(-86,-43.7),14,1.3);break;
                        case 276:c.Focus(earth.Geography.Centers[earth.Geography.Towns.IndexOf("Indianapolis")],1470,2.1);break;
                        case 445:c.Focus(new Point(earth.Street.X,earth.Street.Y-.003),8500,1.35);break;
                        case 574:earth.Select(-1);c.Focus(new Point(0,EarthCamera.AtlasSouth),1,2);break;
                    }
                    c.Advance(1.0/60);
                    earth.Draw();
                    earth.Refresh(1.0/60);
                    cam.Render();
                    RenderTexture.active=rt;
                    frame.ReadPixels(new Rect(0,0,rt.width,rt.height),0,0,false);
                    File.WriteAllBytes(Path.Combine(output,i.ToString("D4")+".jpg"),frame.EncodeToJPG(94));
                }
            }
            finally { UnityEngine.Object.DestroyImmediate(frame); }
        }

        static void CompareStreet(string path,EarthImages.StreetImage decoded)
        {
            if(decoded==null)throw new InvalidDataException("Missing decoded street image "+path);
            var reference=new Texture2D(2,2,TextureFormat.RGBA32,true,false);
            try
            {
                if(!reference.LoadImage(File.ReadAllBytes(path)) ||
                    reference.width!=decoded.Width || reference.height!=decoded.Height)
                    throw new InvalidDataException("Street PNG dimensions differ "+path);
                var pixels=reference.GetPixels32();
                var bytes=decoded.Pixels;
                if(bytes.Length!=pixels.Length*4)throw new InvalidDataException("Street PNG length differs "+path);
                for(int i=0;i<pixels.Length;i++)
                {
                    var pixel=pixels[i];
                    int p=i*4;
                    if(pixel.r!=bytes[p] || pixel.g!=bytes[p+1] || pixel.b!=bytes[p+2] || pixel.a!=bytes[p+3])
                        throw new InvalidDataException($"Street PNG mismatch {path} at {i%decoded.Width},{i/decoded.Width}");
                }
                Debug.Log($"Street PNG matches LoadImage {Path.GetFileName(path)} {decoded.Width}x{decoded.Height}");
            }
            finally { UnityEngine.Object.DestroyImmediate(reference); }
        }

        public static void Run()
        {
            var face=Resources.Load<Font>("PlayfairDisplay-Regular");
            if(!face || !face.dynamic || !face.HasCharacter('Q') || !face.HasCharacter('ā'))
                throw new InvalidDataException("Missing Playfair Display or required atlas glyphs");
            Debug.Log("Real Earth country font "+face.name);
            string folder=Environment.GetEnvironmentVariable("LEDGER_MAP");
            foreach(string key in new[]{"EarthBlock","EarthTerrain"})
            {
                var shader=Resources.Load<Shader>(key);
                if(!shader || !shader.isSupported || UnityEditor.ShaderUtil.ShaderHasError(shader))
                    throw new InvalidDataException("Unavailable shader "+key);
            }
            var states=JObject.Parse(File.ReadAllText(Path.Combine(folder,"states.json")));
            var countries=JObject.Parse(File.ReadAllText(Path.Combine(folder,"nations.json")))["rows"];
            // The preview alters only the in-memory geometry in this isolated check.
            var preview=Environment.GetEnvironmentVariable("LEDGER_SHORE_PREVIEW");
            JArray previewWater=null;
            if(!string.IsNullOrEmpty(preview))
            {
                var data=JObject.Parse(File.ReadAllText(preview));
                Debug.Log((string)data["source"]);
                states["rows"].Single(s=>(string)s["id"]=="nor")["rings"]=data["nor"];
                previewWater=JArray.Parse(File.ReadAllText(Path.Combine(folder,"water.json")));
                foreach(var lake in ((JObject)data["lakes"]).Properties())
                {
                    int i=int.Parse(lake.Name);
                    if((int)previewWater[i][0]!=1)throw new InvalidDataException("Expected lake");
                    previewWater[i][2]=lake.Value;
                }
            }
            bool packageCheck=Environment.GetEnvironmentVariable("LEDGER_PACKAGE_CHECK")=="1";
            bool highResolution=SystemInfo.maxTextureSize>=16384;
            using var package=packageCheck ? System.Threading.Tasks.Task.Run(()=>
            {
                var data=EarthPackage.Read(states["rows"].Children<JObject>(),countries.Children<JObject>(),
                    folder,highResolution,previewWater,System.Threading.CancellationToken.None);
                int indy=data.Geography.Towns.IndexOf("Indianapolis");
                if(indy>=0)data.PrepareTown(data.Geography.OpeningPopulation[indy]);
                return data;
            }).GetAwaiter().GetResult() : null;
            var geo=package?.Geography??new EarthGeography(states["rows"].Children<JObject>(),countries.Children<JObject>());
            if(packageCheck)
            {
                if(package.StreetError!=null)throw new InvalidDataException(package.StreetError);
                CompareStreet(Path.Combine(folder,"indy-block.png"),package.Masonry);
                CompareStreet(Path.Combine(folder,"indy-surfaces.png"),package.Ground);
                foreach(var step in package.Upload()){}
            }
            for(int i=0;i<geo.Ids.Count;i++)
            {
                var p=geo.Centers[i];
                foreach(int wrap in new[]{-360,0,360})
                    if(geo.Pick(new Point(p.X+wrap,p.Y))!=i) throw new InvalidDataException(geo.Ids[i]);
            }
            Debug.Log("Real Earth selection passed "+geo.Ids.Count+" states");
            var owner=new GameObject("Map verification");
            var rt=Environment.GetEnvironmentVariable("LEDGER_4K")=="1"
                ? new RenderTexture(3840,2160,24) : new RenderTexture(2560,1440,24);
            var previous=RenderTexture.active;
            try
            {
                var nations=countries.Select(n=>(string)n["id"]).ToArray();
                var cam=owner.AddComponent<Camera>();
                cam.clearFlags=CameraClearFlags.SolidColor;
                cam.backgroundColor=Color.magenta;
                cam.targetTexture=rt;
                var view=owner.AddComponent<EarthView>();
                var detail=Environment.GetEnvironmentVariable("LEDGER_DETAIL");
                var watch=System.Diagnostics.Stopwatch.StartNew();
                using var earth=new EarthTerrain(package,view,cam,geo,nations,folder,rt.width,rt.height,detail,previewWater);
                if(packageCheck)Debug.Log($"Earth package constructor {watch.Elapsed.TotalMilliseconds:F1} ms");
                if(Environment.GetEnvironmentVariable("LEDGER_REQUIRE_CLIMATE")=="1" && !earth.ClimateReady)
                    throw new System.InvalidOperationException("Climate package unavailable");
                if(Environment.GetEnvironmentVariable("LEDGER_REQUIRE_COAST")=="1" && !earth.CoastReady)
                    throw new InvalidDataException("Missing world shoreline package");
                Debug.Log("Real Earth initialisation ms "+watch.ElapsedMilliseconds);
                var destination=Environment.GetEnvironmentVariable("LEDGER_OUTPUT");
                var focus=geo.Centers[geo.Towns.IndexOf("Indianapolis")];
                void Shot(string name)
                {
                    earth.Draw();
                    cam.Render();
                    RenderTexture.active=rt;
                    var image=new Texture2D(rt.width,rt.height,TextureFormat.RGB24,false);
                    image.ReadPixels(new Rect(0,0,rt.width,rt.height),0,0);
                    File.WriteAllBytes(Path.Combine(destination,name+".png"),image.EncodeToPNG());
                    var pixels=image.GetPixels32();
                    if(name=="unity-world" || name=="unity-reset")
                    {
                        int count=pixels.Count(c=>c.b>c.r+30);
                        if(count>pixels.Length/8)throw new InvalidDataException("Water overdraw in atlas "+count);
                    }
                    var uncovered=pixels.Count(c=>c.r>245 && c.b>245 && c.g<10);
                    UnityEngine.Object.DestroyImmediate(image);
                    if(uncovered!=0)throw new InvalidDataException(name+" uncovered pixels "+uncovered);
                    if(name=="unity-world" && earth.LabelCount<5)throw new InvalidDataException("Missing national names");
                    Debug.Log("Real Earth rendered "+name+" labels "+earth.LabelCount);
                }
                if(Environment.GetEnvironmentVariable("LEDGER_LOT_CHECK")=="1")
                {
                    // Keep the live camera and block throughout synthetic growth and rewind.
                    var frame=new EarthActivity(geo.Ids.Count,0);
                    var data=new float[geo.Ids.Count*EarthActivity.Stride];
                    int state=geo.Towns.IndexOf("Indianapolis");
                    foreach(float value in new[]{5f,89.908f,180f,89.908f})
                    {
                        data[state*EarthActivity.Stride]=value;
                        frame.Publish(0,data,null,null);
                        earth.ApplyActivity(frame);
                        earth.Camera.Focus(focus,2100,0);
                        earth.Draw();
                        watch.Restart();
                        while(earth.DetailPending && watch.ElapsedMilliseconds<15000)
                        {
                            earth.Refresh(1);
                            System.Threading.Thread.Sleep(2);
                        }
                        earth.Refresh(1);
                        if(!earth.StreetLoaded || earth.DetailPending)throw new InvalidDataException("Town unavailable");
                        string name="unity-lots-"+EarthActivity.IndianapolisLots(value);
                        var path=Path.Combine(destination,name+".png");
                        var before=File.Exists(path)?File.ReadAllBytes(path):null;
                        Shot(name);
                        if(before!=null && !before.SequenceEqual(File.ReadAllBytes(path)))
                            throw new InvalidDataException("Population rewind moved the town");
                    }
                    return;
                }
                Shot("unity-world");
                earth.Camera.Focus(focus,4,0);
                Shot("unity-political");
                earth.Camera.Focus(new Point(88,-57),2.6,0);
                Shot("unity-russia");
                earth.Camera.Focus(focus,32,0);
                Shot("unity-regional");
                earth.Select(geo.Towns.IndexOf("Indianapolis"));
                earth.Camera.Focus(new Point(-92,-44),14,0);
                Shot("unity-midwest");
                earth.Camera.Focus(new Point(-86.8,-40.7),35,0);
                Shot("unity-physical");
                earth.Select(-1);
                earth.Camera.Focus(new Point(-86,-43.7),14,0);
                Shot("unity-lakes");
                earth.Camera.Focus(new Point(-87.1,-41.7),70,0);
                Shot("unity-shore");
                if(!string.IsNullOrEmpty(detail))
                {
                    earth.Camera.Focus(focus,165,0);
                    Shot("unity-base");
                    watch.Restart();
                    while(earth.DetailPending && watch.ElapsedMilliseconds<15000)
                    {
                        earth.Refresh(1);
                        System.Threading.Thread.Sleep(2);
                    }
                    earth.Refresh(1);
                    Shot("unity-elevation");
                    Debug.Log($"Real Earth detail {earth.DetailTiles} tiles, {earth.FailedRows} failed rows, {watch.ElapsedMilliseconds} ms including readback");
                    if(!Directory.Exists(detail) && (earth.DetailTiles!=0 || earth.FailedRows!=0))
                        throw new InvalidDataException("Missing elevation did not fall back");
                    if(Environment.GetEnvironmentVariable("LEDGER_BAD_ROW")=="1" && earth.FailedRows!=1)
                        throw new InvalidDataException("Damaged row fallback");
                    if(earth.DetailPending || (Environment.GetEnvironmentVariable("LEDGER_REQUIRE_DETAIL")=="1" &&
                        (earth.DetailTiles==0 || earth.FailedRows>0)))
                        throw new InvalidDataException("Elevation package failed to settle");
                }
                earth.Camera.Focus(new Point(8.4,-46.2),44,0);
                Shot("unity-alps");
                earth.Camera.Focus(new Point(179.9,-52),12,0);
                Shot("unity-pacific");
                earth.Camera.ReducedMotion=true;
                earth.Camera.World();
                Shot("unity-reset");
                earth.Camera.Focus(focus,1470,0);
                Shot("unity-town");
                earth.Camera.Focus(focus,4030,0);
                Shot("unity-square");
                earth.Camera.Focus(new Point(earth.Street.X,earth.Street.Y-.003),8500,0);
                Shot("unity-street");
                if(!earth.StreetLoaded)throw new InvalidDataException("Indianapolis did not load");
                if(Environment.GetEnvironmentVariable("LEDGER_REGIONS")=="1")
                {
                    foreach(var (key,east,south,zoom) in new[]{
                        ("swiss",8.4,-46.2,44),("alpine",8.4,-46.2,165),
                        ("himalaya",86.95,-27.99,118),("sahara",10.4,-23.4,75),
                        ("amazon",-61.2,3.1,55),("norway",6.2,-61.5,100),
                        ("sahel",2.0,-14.0,40),("java",110.5,7.5,85),("aleutian",179.99,-51.7,96),("swiss-return",8.4,-46.2,44)})
                    {
                        earth.Camera.Focus(new Point(east,south),zoom,0);
                        earth.Draw();
                        watch.Restart();
                        while(earth.DetailPending && watch.ElapsedMilliseconds<15000)
                        {
                            earth.Refresh(1);
                            System.Threading.Thread.Sleep(2);
                        }
                        earth.Refresh(1);
                        if(earth.DetailPending || earth.FailedRows>0 || earth.DetailTiles>384 || !earth.GpuElevation ||
                           earth.ParentTiles<1 || earth.FineTiles<1)
                            throw new InvalidDataException("Elevation failed at "+key);
                        Shot("unity-"+key);
                        if(key=="swiss-return" && (earth.EvictedTiles==0 ||
                            !File.ReadAllBytes(Path.Combine(destination,"unity-swiss.png")).SequenceEqual(
                             File.ReadAllBytes(Path.Combine(destination,"unity-swiss-return.png")))))
                            throw new InvalidDataException("Relief changed after cache eviction");
                        Debug.Log($"Real Earth region {key} cache {earth.DetailTiles} fine {earth.FineTiles} parents {earth.ParentTiles} evicted {earth.EvictedTiles}");
                    }
                }
                if(Environment.GetEnvironmentVariable("LEDGER_CINCINNATI")=="1")
                {
                    foreach(int zoom in new[]{1500,3600})
                    {
                        earth.Camera.Focus(new Point(-84.542,-39.113),zoom,0);
                        earth.Draw();
                        watch.Restart();
                        while(earth.DetailPending && watch.ElapsedMilliseconds<15000)
                        {
                            earth.Refresh(1);
                            System.Threading.Thread.Sleep(2);
                        }
                        earth.Refresh(1);
                        if(!earth.RiverfrontVisible || earth.CanopyVisible || earth.DetailPending)
                            throw new InvalidDataException("Cincinnati preview unavailable");
                        Shot("unity-cincinnati-"+zoom);
                    }
                }
                if(Environment.GetEnvironmentVariable("LEDGER_MANAUS")=="1")
                {
                    var town=geo.Centers[geo.Towns.IndexOf("Manaus")];
                    earth.Camera.Focus(new Point(town.X-.055,town.Y-.075),3800,0);
                    earth.Draw();
                    watch.Restart();
                    while(earth.DetailPending && watch.ElapsedMilliseconds<15000)
                    {
                        earth.Refresh(1);
                        System.Threading.Thread.Sleep(2);
                    }
                    earth.Refresh(1);
                    if(!earth.CanopyVisible || earth.RiverfrontVisible || earth.DetailPending)
                        throw new InvalidDataException("Manaus preview unavailable");
                    Shot("unity-manaus-crowns");
                    byte[] previousShot=null;
                    foreach(int zoom in new[]{175,560,1450,560})
                    {
                        earth.Camera.Focus(town,zoom,0);
                        earth.Draw();
                        watch.Restart();
                        while(earth.DetailPending && watch.ElapsedMilliseconds<15000)
                        {
                            earth.Refresh(1);
                            System.Threading.Thread.Sleep(2);
                        }
                        earth.Refresh(1);
                        if(earth.DetailPending || earth.FailedRows>0)throw new InvalidDataException("Manaus relief");
                        var key="unity-manaus-"+zoom;
                        var path=Path.Combine(destination,key+".png");
                        Shot(key);
                        if(zoom==560 && previousShot!=null && !previousShot.SequenceEqual(File.ReadAllBytes(path)))
                            throw new InvalidDataException("Manaus changed on return");
                        if(zoom==560)previousShot=File.ReadAllBytes(path);
                    }
                }
                if(Environment.GetEnvironmentVariable("LEDGER_HOVER_CHECK")=="1")
                {
                    foreach(int zoom in new[]{14,38})
                    {
                        var target=new Point(-77.7,-40.9);
                        earth.Camera.Focus(target,zoom,0);
                        earth.Draw();
                        watch.Restart();
                        while(earth.DetailPending && watch.ElapsedMilliseconds<15000)
                        {
                            earth.Refresh(1);
                            System.Threading.Thread.Sleep(2);
                        }
                        earth.Refresh(1);
                        string key="unity-pa-"+zoom;
                        Shot(key+"-idle");
                        earth.Hover(earth.Camera.Project(target));
                        Shot(key+"-hover");
                        earth.Select(geo.Pick(target));
                        Shot(key+"-both");
                        earth.Hover(null);
                        Shot(key+"-selected");
                        earth.Select(-1);
                        Shot(key+"-exit");
                        byte[] Read(string suffix)=>File.ReadAllBytes(Path.Combine(destination,key+suffix+".png"));
                        if(Read("-idle").SequenceEqual(Read("-hover")) || Read("-hover").SequenceEqual(Read("-both")) ||
                           Read("-selected").SequenceEqual(Read("-both")) || Read("-selected").SequenceEqual(Read("-idle")) ||
                           !Read("-idle").SequenceEqual(Read("-exit")))throw new InvalidDataException("Hover did not change or clear");
                    }
                }
                ProjectionCheck.Run();
                if(Environment.GetEnvironmentVariable("LEDGER_CAPTURE")=="1")
                    Capture(earth,cam,rt,Path.Combine(destination,
                        Environment.GetEnvironmentVariable("LEDGER_WHEEL")=="1"?"wheel":"capture"));
            }
            finally
            {
                RenderTexture.active=previous;
                UnityEngine.Object.DestroyImmediate(owner);
                rt.Release();
                UnityEngine.Object.DestroyImmediate(rt);
            }
        }
    }
}
