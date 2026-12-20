using System;
using System.IO;
using System.Linq;
using Ledger.RealEarth;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        EarthTerrain terrain;
        EarthActivity activity;
        CampaignSession activitySource;

        EarthActivity CurrentActivity()
        {
            if (session != activitySource)
            {
                activity = new EarthActivity(setup.Tables.Rows("states").Count(), setup.Tables.Rows("legs").Count());
                activitySource = session;
            }
            var frame = session.ReadEarthActivity();
            if ((int)frame["version"] != EarthActivity.Version)
                throw new InvalidDataException("Unsupported Earth activity format");
            activity.Publish((int)frame["week"], frame["landscape"].ToObject<float[]>(),
                frame["rails"].ToObject<float[]>(), frame["ports"].ToObject<float[]>());
            return activity;
        }
        EarthInput earthInput;
        GameObject atlasCamera;
        Camera deskCamera;
        (double x, double south, double zoom, double width, double height, double terrainMix) lastFrame;

        void CloseAtlas()
        {
            earthInput?.Dispose();
            earthInput = null;
            terrain?.Dispose();
            terrain = null;
            if (atlasCamera != null) Destroy(atlasCamera);
            atlasCamera = null;
            if (deskCamera != null) deskCamera.enabled = true;
            deskCamera = null;
            if (page != null) page.style.backgroundColor = (Color)new Color32(17, 30, 39, 255);
        }

        void DrawAtlas()
        {
            if (terrain == null) return;
            var camera = terrain.Camera;
            camera.Advance(Time.unscaledDeltaTime);
            var state = (camera.X, camera.South, camera.Zoom, camera.Width, camera.Height, camera.TerrainMix);
            if (lastFrame.Equals(state)) return;
            terrain.Draw();
            lastFrame = state;
        }

        partial void MapShortcut(VisualElement root)
        {
            if (setup.Map != "earth1836") return;
            var button = Control(root, "World map", () => { if (!busy) Atlas(); });
            button.name = "world-map";
            button.style.position = Position.Absolute;
            button.style.bottom = 16;
            button.style.left = 82;
        }

        void Atlas()
        {
            Pause();
            CloseAtlas();
            page.Clear();
            page.style.backgroundColor = Color.clear;
            var hit = new VisualElement();
            hit.style.width = Length.Percent(100);
            hit.style.flexGrow = 1;
            page.Add(hit);
            var controls = Row(page);
            controls.style.flexWrap = Wrap.Wrap;
            controls.style.maxWidth = Length.Percent(97);
            controls.style.position = Position.Absolute;
            controls.style.left = controls.style.top = 16;
            controls.style.backgroundColor = (Color)new Color32(17,30,39,239);
            controls.style.paddingTop = controls.style.paddingBottom = 8;
            controls.style.paddingLeft = controls.style.paddingRight = 12;
            Control(controls, "Back to campaign", Desk).name = "atlas-back";
            var info = new VisualElement();
            info.style.position = Position.Absolute;
            info.style.left = info.style.bottom = 18;
            info.style.width = 340;
            info.style.paddingLeft = info.style.paddingRight = 16;
            info.style.paddingBottom = 16;
            info.style.backgroundColor = (Color)new Color32(17,30,39,234);
            page.Add(info);
            try
            {
                var tables = setup.Tables;
                var geography = new EarthGeography(tables["states"].Rows,tables["nations"].Rows);
                // The opaque atlas covers the entire viewport. Avoid drawing its meshes twice.
                var background = GameObject.Find("Map camera")?.GetComponent<Camera>();
                if (background != null && background.enabled)
                {
                    deskCamera = background;
                    deskCamera.enabled = false;
                }
                atlasCamera = new GameObject("Campaign atlas");
                var camera = atlasCamera.AddComponent<Camera>();
                camera.depth = 2;
                camera.backgroundColor = (Color)new Color32(26, 51, 68, 255);
                camera.clearFlags = CameraClearFlags.SolidColor;
                var earth = atlasCamera.AddComponent<EarthView>();
                terrain = new EarthTerrain(earth, camera, geography, tables["nations"].Rows.Select(n => (string)n["id"]).ToArray(),
                    Path.Combine(directory, setup.Map), Screen.width, Screen.height, activity: CurrentActivity());
                lastFrame = default;
                var ids = tables["states"].Rows.Select(s => (string)s["name"] + " · " + (string)s["id"]).ToList();
                int start = tables["states"].IndexOf((string)tables["nations"][nation]["capital"] ?? "");
                if (start < 0) start = geography.Owners.IndexOf(nation);
                var chooser = new DropdownField(ids, Math.Max(start, 0));
                chooser.name = "atlas-state";
                void Pick(int index)
                {
                    info.Clear();
                    terrain.Select(index);
                    chooser.SetValueWithoutNotify(index < 0 ? null : ids[index]);
                    if (index < 0)
                    {
                        Text(info, "Select a state · Scroll to zoom · Drag to pan", 15);
                        return;
                    }
                    var state = tables["states"][index];
                    string id = (string)state["id"], owner = (string)state["nation"];
                    Text(info, (string)state["name"], 22, true);
                    Text(info, (string)tables["nations"][owner]["name"], 17);
                    Text(info, (string)state["terrain"], 15);
                    Control(info, "Focus", () => terrain.Camera.Focus(geography.Centers[index], 32, .7));
                    if (owner == nation)
                    {
                        Control(info, "Local markets", () => { CloseAtlas(); Open("markets", id); });
                        Control(info, "Local buildings", () => { CloseAtlas(); Open("buildings", id); });
                    }
                }
                earthInput = new EarthInput(hit, terrain.Camera, (point, clicks) =>
                {
                    int index = geography.Pick(point);
                    Pick(index);
                    if (clicks >= 2 && index >= 0) terrain.Camera.Focus(geography.Centers[index], 32, .7);
                });
                Control(controls, "World", terrain.Camera.World);
                int indy = geography.Towns.IndexOf("Indianapolis");
                if (indy >= 0)
                {
                    Control(controls, "Town", () =>
                    {
                        Pick(indy);
                        terrain.Camera.Focus(geography.Centers[indy], 1470, .85);
                    }).name = "atlas-town";
                    Control(controls, "Indianapolis street", () =>
                    {
                        Pick(indy);
                        terrain.Camera.Focus(new EarthCamera.Point(terrain.Street.X, terrain.Street.Y - .003), 8500, .85);
                    }).name = "atlas-street";
                }
                chooser.style.width = 300;
                var field = chooser.Q<VisualElement>(className: "unity-base-field__input");
                if (field != null) field.style.color = (Color)new Color32(24, 34, 42, 255);
                chooser.style.height = 34;
                chooser.RegisterValueChangedCallback(_ =>
                {
                    Pick(chooser.index);
                    terrain.Camera.Focus(geography.Centers[chooser.index], 12, .6);
                });
                controls.Add(chooser);
                Pick(start);
                DrawAtlas();
            }
            catch (Exception e)
            {
                CloseAtlas();
                Failed(Panel(), e);
            }
        }
    }
}
