using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    // The same pixel-to-state assignments as Aurelith's original painted map.
    public sealed class PoliticalMap : VisualElement
    {
        static readonly string[] Colors = { "#82b2ac", "#c99b67", "#a0b67e", "#ba8e94", "#9b9cc8",
            "#d1bc75", "#87b4cf", "#cd8671", "#a8bda6", "#a59d88" };
        readonly short[] cells;
        readonly Color32[] paint;
        readonly int width, height;
        readonly Texture2D texture;
        readonly VisualElement surface;
        readonly Action<int> select;
        Vector2 pan, press, origin;
        float zoom = 1;
        int selected = -1;
        readonly Color32[] basePaint;

        public PoliticalMap(string folder, GameTables tables, Action<int> onSelect)
        {
            select = onSelect;
            var atlas = JObject.Parse(File.ReadAllText(Path.Combine(folder, "aurelith.atlas.json")));
            width = (int)atlas["width"];
            height = (int)atlas["height"];
            cells = new short[width * height];
            var bytes = File.ReadAllBytes(Path.Combine(folder, "aurelith.map"));
            if (bytes.Length != cells.Length * 2) throw new InvalidDataException("Invalid Aurelith raster");
            Buffer.BlockCopy(bytes, 0, cells, 0, bytes.Length);
            var owners = tables.Rows("states").Select(s => tables["nations"].IndexOf((string)s["nation"])).ToArray();
            var palette = Colors.Select(hex => { ColorUtility.TryParseHtmlString(hex, out Color c); return c; }).ToArray();
            basePaint = new Color32[cells.Length];
            paint = new Color32[cells.Length];
            var sea = new Color32(29, 61, 77, 255);
            style.backgroundColor = (Color)sea;
            style.height = 448;
            style.flexGrow = 1;
            style.overflow = Overflow.Hidden;
            for (int p = 0; p < cells.Length; p++)
            {
                int s = cells[p];
                Color tint = sea;
                if (s >= 0)
                {
                    tint = palette[owners[s] % palette.Length];
                    int a = p % width > 0 ? cells[p - 1] : -1, b = p >= width ? cells[p - width] : -1;
                    if (a != s || b != s)
                    {
                        bool border = a < 0 || b < 0 || owners[a] != owners[s] || owners[b] != owners[s];
                        tint = Color.Lerp(tint, sea, border ? .85f : .34f);
                    }
                }
                basePaint[p] = tint;
            }
            texture = new Texture2D(width, height, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp };
            surface = new VisualElement { pickingMode = PickingMode.Ignore };
            surface.style.position = Position.Absolute;
            surface.style.backgroundImage = texture;
            Add(surface);
            foreach (var frame in atlas["labels"])
            {
                int n = (int)frame["n"];
                string id = (string)tables["nations"][n]["id"];
                if (id == "unclaimed") continue;
                var label = new Label(id.ToUpperInvariant()) { pickingMode = PickingMode.Ignore };
                label.style.position = Position.Absolute;
                label.style.left = Length.Percent((float)frame["x"] * 100 / width);
                label.style.top = Length.Percent((float)frame["y"] * 100 / height);
                label.style.marginLeft = -80;
                label.style.marginTop = -10;
                label.style.width = 160;
                label.style.height = 20;
                label.style.fontSize = 12;
                label.style.unityFontStyleAndWeight = FontStyle.Bold;
                label.style.unityTextAlign = TextAnchor.MiddleCenter;
                label.style.color = (Color)new Color32(20, 39, 46, 255);
                surface.Add(label);
            }
            RegisterCallback<GeometryChangedEvent>(_ => PositionMap());
            RegisterCallback<PointerDownEvent>(e =>
            {
                press = e.localPosition;
                origin = pan;
                this.CapturePointer(e.pointerId);
            });
            RegisterCallback<PointerMoveEvent>(e =>
            {
                if (!this.HasPointerCapture(e.pointerId)) return;
                pan = origin + (Vector2)e.localPosition - press;
                PositionMap();
            });
            RegisterCallback<PointerUpEvent>(e =>
            {
                this.ReleasePointer(e.pointerId);
                if (Vector2.Distance(press, e.localPosition) > 4) return;
                Vector2 p = this.ChangeCoordinatesTo(surface, (Vector2)e.localPosition);
                int x = Mathf.FloorToInt(p.x * width / surface.layout.width);
                int y = Mathf.FloorToInt(p.y * height / surface.layout.height);
                if ((uint)x < width && (uint)y < height && cells[y*width+x] >= 0)
                    Highlight(cells[y*width+x]);
            });
            RegisterCallback<WheelEvent>(e =>
            {
                float before = zoom;
                zoom = Mathf.Clamp(zoom * Mathf.Pow(1.08f, -e.delta.y), 1, 9);
                var offset = e.localMousePosition - contentRect.center;
                pan = offset - (offset - pan) * (zoom / before);
                PositionMap();
                e.StopPropagation();
            });
            RegisterCallback<DetachFromPanelEvent>(_ => UnityEngine.Object.Destroy(texture));
            Highlight(-1);
        }

        void PositionMap()
        {
            float scale = Mathf.Min(contentRect.width / width, contentRect.height / height) * zoom;
            var size = new Vector2(width, height) * scale;
            var delta = (size - contentRect.size) * .5f;
            pan.x = Mathf.Clamp(pan.x, -Mathf.Max(0,delta.x), Mathf.Max(0,delta.x));
            pan.y = Mathf.Clamp(pan.y, -Mathf.Max(0,delta.y), Mathf.Max(0,delta.y));
            surface.style.width = size.x;
            surface.style.height = size.y;
            surface.style.left = pan.x - delta.x;
            surface.style.top = pan.y - delta.y;
        }

        public void Highlight(int index)
        {
            selected = index;
            for (int p = 0; p < cells.Length; p++)
                paint[(height - 1 - p / width) * width + p % width] = index >= 0 && cells[p] == selected ?
                    new Color32(251, 221, 135, 255) : basePaint[p];
            texture.SetPixels32(paint);
            texture.Apply(false);
            if (selected >= 0) select(selected);
        }
    }
}
