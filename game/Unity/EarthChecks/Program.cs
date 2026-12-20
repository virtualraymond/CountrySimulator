using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using Ledger.RealEarth;
using Point = Ledger.RealEarth.EarthCamera.Point;
using static System.Math;

static void Check(bool ok, string message)
{
    if (!ok) throw new InvalidOperationException(message);
}

static double Error(Point a, Point b) => Abs(a.X - b.X) + Abs(a.Y - b.Y);
using var data = JsonDocument.Parse(File.ReadAllBytes("data/earth1836/states.json"));
var rows = data.RootElement.GetProperty("rows").EnumerateArray().ToArray();
Check(rows.Length == 769 && rows.Select(r => r.GetProperty("nation").GetString()).Distinct().Count() == 130, "scenario coverage");
var indiana = rows.Single(r => r.TryGetProperty("town", out var town) && town.GetString() == "Indianapolis");
var indy = new Point(indiana.GetProperty("x").GetDouble(), indiana.GetProperty("y").GetDouble());
double worst = 0;
foreach (var wh in new[] { (1920,1080), (2560,1440), (3840,2160), (950,1080) })
{
    var camera = new EarthCamera(wh.Item1, wh.Item2, (x,y) => .0001 * (1 + Sin(x * PI / 3) * Cos(y)));
    var center = new Point(camera.Width / 2, camera.Height / 2);
    var north=camera.Project(new Point(0,-83.6341));
    var south=camera.Project(new Point(0,58.4524));
    Check(Abs(north.Y+south.Y-camera.Height)<.01 && north.Y>0, "centered playable extent");
    foreach(double y in new[]{-80,-65,-52,-40,0,55,72})
    {
        double distance=camera.Ordinate(y+1)-camera.Ordinate(y);
        Check(distance >= 1 && distance < 1.65 && (y>-40 || distance>1.30), "northern proportions");
        Check(Abs(camera.LatitudeAt(camera.Ordinate(y))-y)<1e-9, "inverse latitude");
    }
    foreach (var row in rows)
    {
        var point = new Point(row.GetProperty("x").GetDouble(), row.GetProperty("y").GetDouble());
        var p = camera.Project(point);
        Check(p.X >= 0 && p.X <= camera.Width && p.Y >= 0 && p.Y <= camera.Height, "world fit");
        Check(Error(camera.Ground(p), point) < .001, "state projection");
    }
    var pointer = camera.Project(indy);
    for(int i=0;i<7;i++)
    {
        camera.Wheel(pointer,4);
        for(int step=0;step<60;step++)
        {
            camera.Advance(1.0/120);
            Check(Error(camera.Project(indy),pointer)<2, $"projection transition anchor {wh} at {camera.Zoom:F3}x {Error(camera.Project(indy),pointer):F4}px");
        }
    }
    camera.Focus(indy, 32, .7);
    for (int i=0;i<100;i++) camera.Advance(1.0 / 120);
    Check(Error(camera.Project(indy), center) < .01, "state focus");
    var cursor = new Point(center.X * .64, center.Y * 1.26);
    var landmark = camera.Ground(cursor);
    for (int i=0;i<50;i++)
    {
        camera.Wheel(cursor, i%2==0 ? 4 : -4);
        for (int j=0;j<12;j++)
        {
            camera.Advance(1.0 / 120);
            worst = Max(worst, Error(camera.Project(landmark), cursor));
        }
    }
    Check(worst < 2, "anchor drift");
    camera.Drag(cursor, center, 1.6);
    Check(Error(camera.Project(landmark),center) < 2, "pinch drag");
    camera.Focus(new Point(179,0), 128, 0);
    camera.Focus(new Point(-179,0), 128, .9);
    for (int i=0;i<120;i++)
    {
        camera.Advance(.01);
        Check(Abs(camera.X) >= 179, "Pacific route");
    }
    camera.Focus(indy, 16384, .85);
    for(int i=0;i<100;i++)camera.Advance(.01);
    Check(camera.Pitch == 45 && Error(camera.Project(camera.Ground(cursor)),cursor)<.01, "town projection");
    camera.World();
    camera.Advance(4);
    Check(camera.Zoom > 1, "suspended frame");
    camera.ReducedMotion = true;
    camera.World();
    Check(camera.Zoom==1 && camera.X==0 && Abs(camera.South-EarthCamera.AtlasSouth)<1e-8 && !camera.Moving, "world return");
}
Console.WriteLine($"769 states, 130 nations, four viewports, worst reversal drift {worst:F5} pixels");

// Replay actual browser inputs against the C# camera on a flat reference plane.
// Projection and pitch differ between engines, so compare navigation invariants.
if (args.Length != 0)
{
    using var trace = JsonDocument.Parse(File.ReadAllBytes(args[0]));
    var root = trace.RootElement;
    if (!root.TryGetProperty("rect", out var rect))
        throw new InvalidOperationException("Record a trace with map viewport bounds");
    var camera = new EarthCamera(rect.GetProperty("width").GetDouble(),rect.GetProperty("height").GetDouble());
    double time = root.GetProperty("t0").GetDouble(), maxZoom = 1;
    bool dragging = false;
    Point previous = default;
    foreach(var input in root.GetProperty("inputs").EnumerateArray())
    {
        double t = input[2].GetDouble();
        if(t<time || t>root.GetProperty("t1").GetDouble()) continue;
        while(t>time)
        {
            double next = Min(time+1000.0/120,t);
            camera.Advance((next-time)/1000);
            time = next;
            maxZoom = Max(maxZoom,camera.Zoom);
        }
        var p = new Point(input[3].GetDouble()-rect.GetProperty("x").GetDouble(),input[4].GetDouble()-rect.GetProperty("y").GetDouble());
        switch(input[0].GetString())
        {
            case "wheel": camera.Wheel(p,-input[5].GetDouble()/62.5); break;
            case "pointerdown": dragging=true;camera.Stop();break;
            case "pointerup": dragging=false;break;
            case "pointermove": if(dragging)camera.Drag(previous,p);break;
        }
        previous=p;
    }
    for(int i=0;i<120;i++) camera.Advance(1.0/120);
    Check(!dragging && maxZoom>1000 && camera.Zoom<10 && Abs(camera.X-indy.X)<180/camera.Zoom, "replay route");
    Console.WriteLine($"17s input replay reached {maxZoom:F1}x and returned to {camera.Zoom:F1}x");
}
