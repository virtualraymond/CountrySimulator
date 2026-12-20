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
            var rt=new RenderTexture(2560,1440,24);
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
                earth.Camera.Focus(focus,32,0);
                Shot("unity-regional");
                earth.Camera.Focus(new Point(-86,-43.7),14,0);
                Shot("unity-lakes");
                earth.Camera.Focus(new Point(8.4,-46.2),44,0);
                Shot("unity-alps");
                earth.Camera.Focus(new Point(179.9,-52),12,0);
                Shot("unity-pacific");
                earth.Camera.ReducedMotion=true;
                earth.Camera.World();
                Shot("unity-reset");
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
