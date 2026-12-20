using System;
using UnityEngine;
using UnityEngine.UIElements;
using Point = Ledger.RealEarth.EarthCamera.Point;

namespace Ledger.RealEarth.Editor
{
    // Batch-mode check uses the actual Unity camera projection, no scene file.
    public static class ProjectionCheck
    {
        public static void Run()
        {
            var root = new GameObject("Real Earth projection check");
            try
            {
                var map = root.AddComponent<Camera>();
                var view = root.AddComponent<EarthView>();
                var state = new EarthCamera(2955, 1915, (x,y) => .00001);
                view.Bind(map, state);
                using var input = new EarthInput(new VisualElement(), state, null);
                double worst = 0;
                foreach (int zoom in new[]{1,4,8,16,32,64,128,256,512,1024,4096,16384})
                {
                    state.Focus(new Point(179.999,0), zoom, 0);
                    view.Apply();
                    foreach (double u in new[]{.1,.5,.9})
                    foreach (double v in new[]{.1,.5,.9})
                    {
                        var p = state.Ground(new Point(u*state.Width,v*state.Height));
                        var screen = map.WorldToViewportPoint(view.Local(p.X,p.Y,.00001));
                        if (screen.z <= map.nearClipPlane || screen.z >= map.farClipPlane)
                            throw new InvalidOperationException("Clipped map");
                        worst = Math.Max(worst, Math.Abs(u-screen.x)*state.Width + Math.Abs(1-v-screen.y)*state.Height);
                    }
                }
                if (!(worst < .1)) throw new InvalidOperationException("Projection error " + worst);
                Debug.Log($"Real Earth check passed at 12 zoom levels, worst projection error {worst:F5}px");
            }
            finally { UnityEngine.Object.DestroyImmediate(root); }
        }
    }
}
