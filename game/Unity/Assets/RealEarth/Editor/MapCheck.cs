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
                c.Focus(new Point(-87,-41),Math.Pow(2,2.5),0);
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
                    cam.Render();
                    RenderTexture.active=rt;
                    frame.ReadPixels(new Rect(0,0,rt.width,rt.height),0,0,false);
                    File.WriteAllBytes(Path.Combine(output,i.ToString("D4")+".jpg"),frame.EncodeToJPG(94));
                }
            }
            finally { UnityEngine.Object.DestroyImmediate(frame); }
        }

        public static void Run()
        {
            string folder=Environment.GetEnvironmentVariable("LEDGER_MAP");
            var states=JObject.Parse(File.ReadAllText(Path.Combine(folder,"states.json")));
            var geo=new EarthGeography(states["rows"].Children<JObject>());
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
                var nations=JObject.Parse(File.ReadAllText(Path.Combine(folder,"nations.json")))["rows"].Select(n=>(string)n["id"]).ToArray();
                var cam=owner.AddComponent<Camera>();
                cam.clearFlags=CameraClearFlags.SolidColor;
                cam.backgroundColor=Color.magenta;
                cam.targetTexture=rt;
                var view=owner.AddComponent<EarthView>();
                using var earth=new EarthTerrain(view,cam,geo,nations,folder,rt.width,rt.height);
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
                    Debug.Log("Real Earth rendered "+name);
                }
                Shot("unity-world");
                earth.Camera.Focus(focus,4,0);
                Shot("unity-political");
                earth.Camera.Focus(new Point(88,-57),2.6,0);
                Shot("unity-russia");
                earth.Camera.Focus(focus,32,0);
                Shot("unity-regional");
                earth.Camera.Focus(new Point(-86,-43.7),14,0);
                Shot("unity-lakes");
                earth.Camera.Focus(new Point(-87.1,-41.7),70,0);
                Shot("unity-shore");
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
