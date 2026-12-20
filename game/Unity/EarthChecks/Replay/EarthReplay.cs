using System;
using System.IO;
using System.Threading.Tasks;
using UnityEngine.Experimental.Rendering;
using System.Linq;
using System.Collections.Generic;
using Ledger.RealEarth;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;
using Clock=System.Diagnostics.Stopwatch;

public sealed class EarthReplay:MonoBehaviour
{
    EarthTerrain earth;
    EarthInput controls;
    VisualElement surface;
    PanelSettings panel;
    readonly Clock timer=new();
    bool visible,forestFlight;
    readonly List<(double ms,ulong present,ulong complete,double wait)> presents=new(6000);
    readonly double[] markers=new double[5];
    readonly FrameTiming[] timings=new FrameTiming[1];
    readonly List<(double ms,int events,double dispatch,double advance,double preparation,
        double x,double y,double zoom,int tiles,double cpu,double gpu,ulong stamp,double submit,double read,double copy,double encoding,int street,
        double pages,double grid,double town,double rivers,double mesh,double labels)> samples=new(12000);
    (string kind,double ms,float x,float y,float wheel)[] events;
    double duration,last;
    int index;
    bool held,done,aimed;
    float aimX,aimY;

    static string Env(string name)=>Environment.GetEnvironmentVariable(name);
    // Capture only the game camera. Keep capture separate from performance runs.
    Camera cam;
    RenderTexture target;
    Texture2D image;
    string capture;
    readonly Queue<Task> encoders=new();
    int nextFrame;
    double read,copy,encoding;
    void Capture()
    {
        if(!image || !timer.IsRunning || done)return;
        try
        {
            int frame=(int)(last*30/1000);
            if(frame>=510)return;
            if(frame<nextFrame)return;
            double begin=timer.Elapsed.TotalMilliseconds;
            image.ReadPixels(new Rect(0,0,image.width,image.height),0,0,false);
            double fetched=timer.Elapsed.TotalMilliseconds;
            read=fetched-begin;
            byte[] pixels=image.GetRawTextureData();
            double copied=timer.Elapsed.TotalMilliseconds;
            copy=copied-fetched;
            uint width=(uint)image.width,height=(uint)image.height;
            string filename=Path.Combine(capture,frame.ToString("D4")+".jpg");
            if(encoders.Count>=4)encoders.Dequeue().GetAwaiter().GetResult();
            encoders.Enqueue(Task.Run(()=>
                File.WriteAllBytes(filename,ImageConversion.EncodeArrayToJPG(pixels,GraphicsFormat.R8G8B8A8_UNorm,width,height,0,93))));
            encoding=timer.Elapsed.TotalMilliseconds-copied;
            nextFrame=frame+1;
        }
        catch(Exception ex){Fail(ex);}
    }

    void Start()
    {
        try
        {
            visible=Env("LEDGER_VISIBLE")=="1";
            if(visible && !string.IsNullOrEmpty(Env("LEDGER_RECORD")))
                throw new InvalidOperationException("Use a separate recording pass");
            QualitySettings.vSyncCount=visible?1:0;
            Application.targetFrameRate=-1;
            Application.runInBackground=true;
            string folder=Env("LEDGER_MAP");
            var input=JObject.Parse(File.ReadAllText(Env("LEDGER_TRACE")));
            var rect=input["rect"];
            double t0=(double)input["t0"];
            duration=(double)input["t1"]-t0;
            events=input["inputs"].Where(i=>(double)i[2]>=t0 && (double)i[2]<=t0+duration)
                .Select(i=>((string)i[0],(double)i[2]-t0,
                    ((float)i[3]-(float)rect["x"])/(float)rect["width"],
                    ((float)i[4]-(float)rect["y"])/(float)rect["height"],
                    (float?)i[5]??0)).ToArray();
            forestFlight=Env("LEDGER_FOREST_FLIGHT")=="1";
            if(forestFlight){events=events.Take(0).ToArray();duration=17000;}
            var states=JObject.Parse(File.ReadAllText(Path.Combine(folder,"states.json")))["rows"];
            var nations=JObject.Parse(File.ReadAllText(Path.Combine(folder,"nations.json")))["rows"];
            var geo=new EarthGeography(states.Children<JObject>(),nations.Children<JObject>());
            capture=Env("LEDGER_RECORD");
            if(!string.IsNullOrEmpty(capture))
            {
                Directory.CreateDirectory(capture);
                image=new Texture2D(Screen.width,Screen.height,TextureFormat.RGBA32,false);
            }
            cam=gameObject.AddComponent<Camera>();
            cam.enabled=visible;
            if(!visible)
            {
                target=new RenderTexture(Screen.width,Screen.height,24);
                cam.targetTexture=target;
            }
            else Debug.Log($"Visible replay VSYNC={QualitySettings.vSyncCount} timer={FrameTimingManager.GetCpuTimerFrequency()}");
            cam.clearFlags=CameraClearFlags.SolidColor;
            cam.backgroundColor=Color.magenta;
            var view=gameObject.AddComponent<EarthView>();
            earth=new EarthTerrain(view,cam,geo,nations.Select(n=>(string)n["id"]).ToArray(),
                folder,Screen.width,Screen.height,Env("LEDGER_DETAIL"));
            if(Env("LEDGER_REQUIRE_CLIMATE")=="1" && !earth.ClimateReady)
                throw new System.InvalidOperationException("Climate package unavailable");
            if(Env("LEDGER_REQUIRE_COAST")=="1" && !earth.CoastReady)
                throw new InvalidDataException("Missing world shoreline package");
            panel=ScriptableObject.CreateInstance<PanelSettings>();
            panel.themeStyleSheet=ScriptableObject.CreateInstance<ThemeStyleSheet>();
            var ui=gameObject.AddComponent<UIDocument>();
            ui.panelSettings=panel;
            surface=ui.rootVisualElement;
            surface.style.flexGrow=1;
            surface.pickingMode=PickingMode.Position;
            controls=new EarthInput(surface,earth.Camera,(_,_)=>{});
            earth.DrawMarker=i=>markers[i]=timer.Elapsed.TotalMilliseconds;
            Debug.Log($"Replay {Screen.width}x{Screen.height} {SystemInfo.graphicsDeviceName} {SystemInfo.graphicsDeviceType} coastline={earth.CoastReady}");
        }
        catch(Exception error){Fail(error);}
    }

    void Dispatch(string kind,float x,float y,float delta)
    {
        var e=new Event {mousePosition=new Vector2(x*surface.contentRect.width,y*surface.contentRect.height),
            button=0,delta=new Vector2(0,delta*3/62.5f)};
        EventBase message;
        switch(kind)
        {
            case "wheel": e.type=EventType.ScrollWheel;message=WheelEvent.GetPooled(e);break;
            case "pointerdown": held=true;e.type=EventType.MouseDown;message=PointerDownEvent.GetPooled(e);break;
            case "pointermove": e.type=held?EventType.MouseDrag:EventType.MouseMove;message=PointerMoveEvent.GetPooled(e);break;
            case "pointerup": held=false;e.type=EventType.MouseUp;message=PointerUpEvent.GetPooled(e);break;
            default: throw new InvalidDataException(kind);
        }
        using(message){message.target=surface;surface.SendEvent(message);}
    }

    void Update()
    {
        if(done)return;
        if(Time.frameCount<15){if(!visible)cam.Render();return;}
        try
        {
            if(!timer.IsRunning)
            {
                Debug.Log($"Replay start stopwatch ms {Clock.GetTimestamp()*1000.0/Clock.Frequency:F3}");
                timer.Start();
            }
            double ms=timer.Elapsed.TotalMilliseconds;
            int before=index;
            while(index<events.Length && events[index].ms<=ms)
            {
                var item=events[index++];
                // Reproject the fixed Indiana wheel anchor for the Unity atlas and
                // actual player aspect. Preserve input order, timing and drag motion.
                if(item.kind=="wheel" && item.ms>=8900 && Env("LEDGER_RAW")==null)
                {
                    if(!aimed)
                    {
                        var p=earth.Camera.Project(earth.Street);
                        aimX=(float)(p.X/earth.Camera.Width);
                        aimY=(float)(p.Y/earth.Camera.Height);
                        aimed=true;
                    }
                    // Cross the new fine wheel band before the regional hold.
                    float delta=item.ms<12000 ? item.wheel*1.09f : item.wheel;
                    Dispatch("wheel",aimX,aimY,delta);
                }
                else Dispatch(item.kind,item.x,item.y,item.wheel);
            }
            double sent=timer.Elapsed.TotalMilliseconds;
            var c=earth.Camera;
            if(forestFlight)
            {
                double phase=ms*Math.PI/8500;
                c.Focus(new EarthCamera.Point(-60.057+.052*Math.Sin(phase),3.023+.025*Math.Cos(phase)),
                    430*Math.Pow(10,.5-.5*Math.Cos(phase*2)),0);
            }
            c.Advance((ms-last)/1000);
            last=ms;
            double advanced=timer.Elapsed.TotalMilliseconds;
            earth.Draw();
            double drawn=timer.Elapsed.TotalMilliseconds;
            if(!visible)cam.Render();
            double submitted=timer.Elapsed.TotalMilliseconds;
            read=copy=encoding=0;
            var previous=RenderTexture.active;
            try{RenderTexture.active=target;Capture();}
            finally{RenderTexture.active=previous;}
            if(done)return;
            FrameTimingManager.CaptureFrameTimings();
            FrameTiming frame=FrameTimingManager.GetLatestTimings(1,timings)>0?timings[0]:default;
            if(visible)presents.Add((ms,frame.cpuTimePresentCalled,frame.cpuTimeFrameComplete,frame.cpuMainThreadPresentWaitTime));
            samples.Add((ms,index-before,sent-ms,advanced-sent,drawn-advanced,c.X,c.South,c.Zoom,
                earth.DetailTiles,frame.cpuFrameTime,frame.gpuFrameTime,frame.frameStartTimestamp,
                submitted-drawn,read,copy,encoding,earth.StreetVisible?1:0,
                markers[0]-advanced,markers[1]-markers[0],markers[2]-markers[1],
                markers[3]-markers[2],markers[4]-markers[3],drawn-markers[4]));
            if(ms<duration)return;
            done=true;
            while(encoders.Count>0)encoders.Dequeue().GetAwaiter().GetResult();
            using(var file=new StreamWriter(Env("LEDGER_TIMINGS")))
            {
                file.WriteLine("ms,events,input,advance,draw,x,y,zoom,tiles,cpu,gpu,stamp,submit,read,copy,encoding,street,pages,grid,town,rivers,mesh,labels");
                foreach(var s in samples)
                    file.WriteLine(FormattableString.Invariant($"{s.ms},{s.events},{s.dispatch},{s.advance},{s.preparation},{s.x},{s.y},{s.zoom},{s.tiles},{s.cpu},{s.gpu},{s.stamp},{s.submit},{s.read},{s.copy},{s.encoding},{s.street},{s.pages},{s.grid},{s.town},{s.rivers},{s.mesh},{s.labels}"));
            }
            if(visible)
            {
                using var stream=new StreamWriter(Env("LEDGER_TIMINGS")+".present");
                stream.WriteLine("ms,present,complete,wait");
                foreach(var p in presents)stream.WriteLine(FormattableString.Invariant($"{p.ms},{p.present},{p.complete},{p.wait}"));
            }
            Debug.Log($"Street {earth.Street.X} {earth.Street.Y} loaded={earth.StreetLoaded}");
            Debug.Log($"Replay complete {index} events {samples.Count} updates");
            Application.Quit(0);
        }
        catch(Exception error){Fail(error);}
    }
    void Fail(Exception ex){done=true;Debug.LogException(ex);Application.Quit(1);}
    void OnDestroy(){controls?.Dispose();earth?.Dispose();if(panel)Destroy(panel);if(image)Destroy(image);if(target){target.Release();Destroy(target);}}
}
