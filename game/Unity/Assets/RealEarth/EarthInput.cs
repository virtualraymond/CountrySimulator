using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.UIElements;
using Point = Ledger.RealEarth.EarthCamera.Point;

namespace Ledger.RealEarth
{
    // Register on the map's own hit area, underneath all HUD and panel elements.
    public sealed class EarthInput : IDisposable
    {
        readonly VisualElement surface;
        readonly EarthCamera camera;
        readonly Action<Point, int> select;
        readonly Dictionary<int, Vector2> pointers = new Dictionary<int, Vector2>();
        public bool Dragging => pointers.Count != 0;
        bool dragged;
        Vector2 press;

        public EarthInput(VisualElement surface, EarthCamera camera, Action<Point, int> select)
        {
            this.surface = surface;
            this.camera = camera;
            this.select = select;
            surface.RegisterCallback<WheelEvent>(Wheel);
            surface.RegisterCallback<PointerDownEvent>(Down);
            surface.RegisterCallback<PointerMoveEvent>(Move);
            surface.RegisterCallback<PointerLeaveEvent>(Leave);
            surface.RegisterCallback<PointerUpEvent>(Up);
            surface.RegisterCallback<PointerCancelEvent>(Cancel);
            surface.RegisterCallback<PointerCaptureOutEvent>(Lost);
            surface.RegisterCallback<GeometryChangedEvent>(Resize);
            Size(surface.contentRect);
        }

        void Size(Rect rect)
        {
            if (rect.width > 0 && rect.height > 0) camera.Resize(rect.width, rect.height);
        }

        void Resize(GeometryChangedEvent e) => Size(surface.contentRect);
        static Point At(Vector2 v) => new Point(v.x, v.y);

        void Wheel(WheelEvent e)
        {
            if (pointers.Count > 0 || e.target != surface) return;
            camera.PointerMoved?.Invoke(At(e.localMousePosition));
            camera.Wheel(At(e.localMousePosition), -e.delta.y / 3);
            e.StopPropagation();
        }

        void Down(PointerDownEvent e)
        {
            if (e.target != surface || (e.button != 0 && e.button != 2) || pointers.Count == 2) return;
            camera.Stop();
            press = e.localPosition;
            dragged = e.button != 0 || pointers.Count != 0;
            pointers[e.pointerId] = press;
            surface.CapturePointer(e.pointerId);
            e.StopPropagation();
        }

        (Point center, double distance) Gesture()
        {
            using var cursor = pointers.Values.GetEnumerator();
            cursor.MoveNext();
            var first = cursor.Current;
            if (!cursor.MoveNext()) return (At(first), 0);
            var second = cursor.Current;
            return (At((first + second) * .5f), Vector2.Distance(first, second));
        }

        void Leave(PointerLeaveEvent e) => camera.PointerMoved?.Invoke(null);
        void Move(PointerMoveEvent e)
        {
            if (!pointers.ContainsKey(e.pointerId))
            {
                if(e.target==surface && e.pointerType==UnityEngine.UIElements.PointerType.mouse)
                    camera.PointerMoved?.Invoke(At(e.localPosition));
                return;
            }
            camera.PointerMoved?.Invoke(null);
            Vector2 next = e.localPosition;
            if (!dragged && (next - press).sqrMagnitude < 16) return;
            dragged = true;
            var before = Gesture();
            pointers[e.pointerId] = next;
            var after = Gesture();
            var ratio = before.distance > 1 && after.distance > 1 ? after.distance / before.distance : 1;
            camera.Drag(before.center, after.center, ratio);
            e.StopPropagation();
        }

        void Up(PointerUpEvent e)
        {
            if (!pointers.Remove(e.pointerId)) return;
            surface.ReleasePointer(e.pointerId);
            e.StopPropagation();
            Vector2 end = e.localPosition;
            if (!dragged && (end - press).sqrMagnitude < 16 && surface.contentRect.Contains(end))
                select?.Invoke(camera.Ground(At(end)), e.clickCount);
        }

        void Cancel(PointerCancelEvent e)
        {
            if (pointers.Remove(e.pointerId)) surface.ReleasePointer(e.pointerId);
        }

        void Lost(PointerCaptureOutEvent e) => pointers.Remove(e.pointerId);

        public void Dispose()
        {
            surface.UnregisterCallback<WheelEvent>(Wheel);
            surface.UnregisterCallback<PointerDownEvent>(Down);
            surface.UnregisterCallback<PointerMoveEvent>(Move);
            surface.UnregisterCallback<PointerLeaveEvent>(Leave);
            camera.PointerMoved?.Invoke(null);
            surface.UnregisterCallback<PointerUpEvent>(Up);
            surface.UnregisterCallback<PointerCancelEvent>(Cancel);
            surface.UnregisterCallback<PointerCaptureOutEvent>(Lost);
            surface.UnregisterCallback<GeometryChangedEvent>(Resize);
            foreach (var id in pointers.Keys) surface.ReleasePointer(id);
            pointers.Clear();
        }
    }
}
