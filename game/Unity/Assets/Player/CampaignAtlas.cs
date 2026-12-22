using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Ledger.RealEarth;
using Ledger.Simulation;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        sealed class EarthLoad
        {
            internal readonly CancellationTokenSource Cancellation=new();
            internal CampaignSetup Setup;
            // The session compacts the shared state outlines in place. Finish
            // reading them before it starts.
            internal Task<EarthGeography> Geography;
            internal Task<EarthPackage> Read;
            internal Task<EarthPackage> Ready;
            internal EarthPackage Package;
        }

        EarthLoad earthLoad;
        EarthPackage preparedEarth;
        int earthGeneration;

        void CancelEarth()
        {
            earthGeneration++;
            var load=earthLoad;
            earthLoad=null;
            preparedEarth?.Dispose();
            preparedEarth=null;
            if(load==null)return;
            load.Cancellation.Cancel();
            load.Package?.Dispose();
            load.Package=null;
            load.Cancellation.Dispose();
        }

        void StartEarth(CampaignSetup selected)
        {
            CancelEarth();
            if(!selected.UsesEarthAtlas)return;
            var load=earthLoad=new EarthLoad { Setup=selected };
            load.Ready=PrepareEarth(selected);
        }

        async Task<EarthPackage> PrepareEarth(CampaignSetup selected)
        {
            var load=earthLoad;
            var token=load.Cancellation.Token;
            EarthPackage package=null;
            try
            {
                var tables=selected.Tables;
                var rows=tables["states"].Rows;
                var nations=tables["nations"].Rows;
                string folder=Path.Combine(directory,"earth1836");
                bool high=SystemInfo.maxTextureSize>=16384;
                load.Geography=Task.Run(()=>new EarthGeography(rows,nations));
                load.Read=Task.Run(async ()=>EarthPackage.Read(await load.Geography.ConfigureAwait(false),folder,high,null,token),token);
                package=await load.Read;
                if(this==null || load!=earthLoad || token.IsCancellationRequested)
                {
                    package.Dispose();
                    return null;
                }
                load.Package=package;
                foreach(var step in package.Upload())
                {
                    await Awaitable.NextFrameAsync();
                    if(this==null || load!=earthLoad || token.IsCancellationRequested)
                    {
                        package.Dispose();
                        return null;
                    }
                }
                return package;
            }
            catch(Exception error)
            {
                package?.Dispose();
                load.Package=null;
                if(this!=null && load==earthLoad && !token.IsCancellationRequested)
                    Debug.LogWarning("Earth preload failed: "+error.Message);
                return null;
            }
        }

        static async Task ReadOutlines(EarthLoad load)
        {
            if(load?.Geography==null)return;
            // PrepareEarth reports the failure and the normal map path retries.
            try { await load.Geography; }
            catch(Exception) { }
        }

        async Task FinishEarth(EarthLoad load,CampaignSession next)
        {
            if(load==null)return;
            var token=load.Cancellation.Token;
            try
            {
                if(load.Read!=null)
                {
                    EarthPackage data;
                    try { data=await load.Read; }
                    catch(Exception)
                    {
                        // PrepareEarth owns read failure reporting and cleanup.
                        return;
                    }
                    if(this==null || load!=earthLoad || token.IsCancellationRequested)return;
                    if(data.Geography!=null)
                    {
                        int indy=data.Geography.Towns.IndexOf("Indianapolis");
                        if(indy>=0 && data.Pieces!=null)
                        {
                            var frame=next.View["earth"]??throw new InvalidDataException("Missing Earth activity");
                            if((int)frame["version"]!=EarthActivity.Version)
                                throw new InvalidDataException("Unsupported Earth activity format");
                            var channels=frame.Annotation<float[][]>();
                            int offset=checked(indy*EarthActivity.Stride);
                            double population=channels!=null ? channels[0][offset] :
                                BitConverter.ToSingle(Convert.FromBase64String((string)frame["landscape"]),checked(offset*4));
                            await Task.Run(()=>data.PrepareTown(population),token);
                            if(this==null || load!=earthLoad || token.IsCancellationRequested)return;
                        }
                    }
                }
                var package=await load.Ready;
                if(this==null || load!=earthLoad || token.IsCancellationRequested)return;
                preparedEarth=package;
                load.Package=null;
            }
            catch(Exception error)
            {
                if(this!=null && load==earthLoad && !token.IsCancellationRequested)
                    Debug.LogWarning("Earth town preload failed: "+error.Message);
            }
            finally
            {
                if(load==earthLoad)
                {
                    earthLoad=null;
                    load.Cancellation.Cancel();
                    load.Package?.Dispose();
                    load.Package=null;
                    load.Cancellation.Dispose();
                }
            }
        }

        EarthTerrain terrain;
        EarthActivity activity;
        CampaignSession activitySource;
        int[] atlasOwners;

        string AtlasCountry(int owner) => owner < 0 ? "Unclaimed" : (string)setup.Tables["nations"][owner]["name"];

        Newtonsoft.Json.Linq.JObject publishedView;

        EarthActivity CurrentActivity()
        {
            if (session != activitySource)
            {
                activity = new EarthActivity(setup.Tables.Rows("states").Count(), setup.Tables.Rows("legs").Count());
                activitySource = session;
            }
            var view = session.View;
            var frame = view["earth"] ?? throw new InvalidDataException("Missing Earth activity");
            if ((int)frame["version"] != EarthActivity.Version)
                throw new InvalidDataException("Unsupported Earth activity format");
            static float[] Decode(string encoded)
            {
                var bytes = Convert.FromBase64String(encoded);
                if (bytes.Length % 4 != 0) throw new InvalidDataException("Incomplete Earth sample");
                var values = new float[bytes.Length / 4];
                Buffer.BlockCopy(bytes, 0, values, 0, bytes.Length);
                return values;
            }
            var channels = frame.Annotation<float[][]>();
            if (channels != null) activity.Publish((int)view["week"], channels[0], channels[1], channels[2]);
            else activity.Publish((int)view["week"], Decode((string)frame["landscape"]),
                Decode((string)frame["rails"]), Decode((string)frame["ports"]));
            var owners = frame.Annotation<int[]>() ?? throw new InvalidDataException("Missing Earth ownership");
            bool changed = atlasSelection >= 0 && atlasOwners[atlasSelection] != owners[atlasSelection];
            atlasOwners = owners;
            publishedView = view;
            if (changed) selectAtlasState(atlasSelection);
            return activity;
        }
        EarthInput earthInput;
        VisualElement mapSurface, mapTools, stateCard;
        bool toolsVisible;
        VisualElement hoverCard;
        Label hoverTitle, hoverCountry, hoverPeople, hoverTip, hoverJoin;
        Image hoverFlag;
        bool deskHover;
        int flagOwner = -1;
        int cardState = -1, cardOwner;

        void CreateHoverCard(VisualElement surface)
        {
            hoverCard = new VisualElement { name = "earth-hover", pickingMode = PickingMode.Ignore };
            surface.Add(hoverCard);
            var style = hoverCard.style;
            style.position = Position.Absolute;
            style.display = DisplayStyle.None;
            style.width = 300;
            style.maxWidth = Length.Percent(90);
            style.backgroundImage = Lacquer(true);
            style.paddingLeft = style.paddingRight = 15;
            style.paddingTop = style.paddingBottom = 10;
            Edge(hoverCard, Brass, 1, 5);
            hoverFlag = new Image { scaleMode = ScaleMode.ScaleToFit };
            hoverFlag.style.width = 23;
            hoverFlag.style.height = 15;
            hoverFlag.style.flexShrink = 0;
            hoverFlag.style.marginRight = 6;
            hoverFlag.style.display = DisplayStyle.None;
            hoverCard.Add(hoverFlag);
            hoverTitle = Text(hoverCard, "", 21, true);
            hoverTitle.style.unityFontStyleAndWeight = FontStyle.Bold;
            hoverJoin = Text(hoverCard, "in", 13);
            hoverJoin.style.color = (Color)new Color32(197, 187, 164, 255);
            hoverJoin.style.flexShrink = 0;
            hoverJoin.style.display = DisplayStyle.None;
            hoverCountry = Text(hoverCard, "", 16);
            hoverPeople = Text(hoverCard, "", 15);
            var tip = hoverTip = Text(hoverCard, "Click to select   ·   Scroll to zoom", 14);
            tip.style.color = (Color)new Color32(196, 201, 189, 255);
            tip.style.paddingTop = 7;
            tip.style.borderTopColor = (Color)new Color32(180, 155, 104, 128);
            tip.style.borderTopWidth = 1;
            foreach (var child in hoverCard.Children())
            {
                child.pickingMode = PickingMode.Ignore;
                child.style.marginTop = child.style.marginBottom = 2;
            }
        }

        // Reuse the mounted labels. Only crossing the desk boundary changes their layout.
        void SetAtlasHoverLayout(bool desk)
        {
            if (deskHover == desk) return;
            deskHover = desk;
            var style = hoverCard.style;
            style.flexDirection = desk ? FlexDirection.Row : FlexDirection.Column;
            style.alignItems = desk ? Align.Center : Align.Stretch;
            if (desk)
            {
                style.width = StyleKeyword.Auto;
                style.height = 36;
                style.backgroundImage = StyleKeyword.None;
                style.backgroundColor = (Color)new Color32(31, 31, 37, 238);
            }
            else
            {
                style.width = 300;
                style.height = StyleKeyword.Auto;
                style.maxWidth = Length.Percent(90);
                style.backgroundImage = Lacquer(true);
                style.backgroundColor = Color.clear;
            }
            style.paddingLeft = style.paddingRight = desk ? 10 : 15;
            style.paddingTop = style.paddingBottom = desk ? 0 : 10;
            Edge(hoverCard, Brass, 1, desk ? 2 : 5);
            hoverFlag.style.display = hoverJoin.style.display = DisplayStyle.None;
            hoverTip.style.display = hoverPeople.style.display = desk ? DisplayStyle.None : DisplayStyle.Flex;
            hoverPeople.text = "";
            hoverTitle.style.fontSize = desk ? 14 : 21;
            hoverCountry.style.fontSize = desk ? 14 : 16;
            hoverCountry.style.unityFontStyleAndWeight = desk ? FontStyle.Bold : FontStyle.Normal;
            Color pale = new Color32(236, 227, 202, 255), gold = new Color32(229, 190, 121, 255);
            hoverTitle.style.color = desk ? pale : gold;
            hoverCountry.style.color = desk ? gold : pale;
            void Fit(Label label)
            {
                label.style.minWidth = 0;
                label.style.whiteSpace = desk ? WhiteSpace.NoWrap : WhiteSpace.Normal;
                label.style.overflow = desk ? Overflow.Hidden : Overflow.Visible;
                label.style.textOverflow = desk ? TextOverflow.Ellipsis : TextOverflow.Clip;
            }
            Fit(hoverTitle);
            Fit(hoverCountry);
        }

        void HideAtlasHover()
        {
            if (cardState >= 0) hoverCard.style.display = DisplayStyle.None;
            cardState = -1;
        }

        void UpdateHoverCard()
        {
            int index = terrain.HoveredState;
            var cursor = terrain.Pointer;
            if (plannerPreview != null)
            {
                HideAtlasHover();
                plannerPreview(index);
                return;
            }
            if (index < 0 || !cursor.HasValue || (deskHover ? openPanel != "desk" || lensValues != null : lensValues == null))
            {
                HideAtlasHover();
                return;
            }
            int owner = atlasOwners[index];
            bool changed = cardState != index || owner != cardOwner;
            if (changed || (!deskHover && hoverPeople.text != lensValues[index]))
            {
                var state = setup.Tables["states"][index];
                cardOwner = owner;
                hoverTitle.text = (string)state["name"];
                hoverCountry.text = AtlasCountry(owner);
                if (deskHover)
                {
                    if (flagOwner != owner)
                    {
                        string id = owner < 0 ? null : (string)setup.Tables["nations"][owner]["id"];
                        hoverFlag.image = id == null ? null : Painting("fl-" + id);
                        if (id == "usa" && hoverFlag.image == null) hoverFlag.image = OpeningStarsAndStripes();
                        flagOwner = owner;
                    }
                    hoverFlag.style.display = hoverFlag.image == null ? DisplayStyle.None : DisplayStyle.Flex;
                    hoverJoin.style.display = owner < 0 ? DisplayStyle.None : DisplayStyle.Flex;
                }
                else
                {
                    hoverPeople.text = lensValues[index];
                    hoverPeople.style.display = hoverPeople.text == hoverCountry.text ? DisplayStyle.None : DisplayStyle.Flex;
                }
                cardState = index;
                hoverCard.style.display = DisplayStyle.Flex;
            }
            var bounds = mapSurface.contentRect;
            float w = hoverCard.layout.width, h = hoverCard.layout.height;
            if (!(w > 0 && h > 0)) { w = 300; h = 135; }
            float x = (float)cursor.Value.X, y = (float)cursor.Value.Y;
            // The frame shares the map's local coordinate system. Keep the card
            // inside the open area even when UI Toolkit scales the whole panel.
            float right = outline?.layout.x > 0 ? outline.layout.x - 8 : bounds.width - 10;
            float floor = bounds.height - 72;
            if (deskHover)
            {
                float limit = Mathf.Min(440, right - 72);
                if (limit < 120) { HideAtlasHover(); return; }
                if (hoverCard.style.maxWidth.value.value != limit) hoverCard.style.maxWidth = limit;
                // Until layout measures a new name, reserve its full possible width.
                w = changed ? limit : Mathf.Min(w, limit);
                h = 36;
            }
            float left = x + 20 + w < right ? x + 20 : x - 20 - w;
            float top = y + 16 + h < floor ? y + 16 : y - 16 - h;
            left = Mathf.Clamp(left, 72, Mathf.Max(72, right - w));
            if (toolsVisible && stateCard.layout.Overlaps(new Rect(left, top, w, h)))
                top = stateCard.layout.y - h - 10;
            float ceiling = toolsVisible && mapTools.parent != null && mapTools.layout.height > 0
                ? mapTools.layout.yMax + 8 : 98;
            if (deskHover && ceiling + h > floor) { HideAtlasHover(); return; }
            if (deskHover && toolsVisible && top < ceiling && stateCard.layout.y - h - 10 < ceiling)
            {
                // The controls wrap on short displays. Use the space beside the state card.
                float start = stateCard.layout.xMax + 8;
                if (start + w > right) { HideAtlasHover(); return; }
                left = Mathf.Max(start, left);
            }
            top = Mathf.Clamp(top, ceiling, Mathf.Max(ceiling, floor - h));
            if (hoverCard.style.left.value.value != left) hoverCard.style.left = left;
            if (hoverCard.style.top.value.value != top) hoverCard.style.top = top;
        }
        GameObject atlasCamera;
        Action<int> selectAtlasState;
        int atlasSelection=-1;
        Camera deskCamera;
        (double x, double south, double zoom, double width, double height, double terrainMix) lastFrame;

        void CloseAtlas()
        {
            lensValues=null;
            projectLens=null;
            earthInput?.Dispose();
            earthInput = null;
            selectAtlasState=null;
            atlasSelection=-1;
            mapSurface = mapTools = stateCard = hoverCard = null;
            hoverTitle = hoverCountry = hoverPeople = hoverTip = hoverJoin = null;
            hoverFlag = null;
            deskHover = false;
            flagOwner = -1;
            cardState = -1;
            toolsVisible = false;
            terrain?.Dispose();
            terrain = null;
            activity = null;
            atlasOwners = null;
            publishedView = null;
            activitySource = null;
            if (atlasCamera != null) Destroy(atlasCamera);
            atlasCamera = null;
            if (deskCamera != null) deskCamera.enabled = true;
            deskCamera = null;
            if (page != null) page.style.backgroundColor = (Color)new Color32(17, 30, 39, 255);
        }

        void FocusState(string id)
        {
            if(terrain==null)return;
            int index=setup.Tables["states"].IndexOf(id);
            if(index<0)return;
            var geography=terrain.Geography;
            // A state seat can lie on its boundary. Frame the largest contiguous
            // part while leaving the side report and the outliner clear.
            EarthGeography.Ring main=null;
            double largest=0;
            foreach(var ring in geography.Rings){
                if(ring.State!=index)continue;
                double area=(ring.Right-ring.Left)*(ring.Bottom-ring.Top);
                if(area<=largest)continue;
                largest=area;main=ring;
            }
            if(main==null){terrain.Camera.Focus(geography.Centers[index],32,.55);return;}
            double span=Math.Max(main.Right-main.Left,1.5*(main.Bottom-main.Top));
            double zoom=Math.Clamp(154/span,2,55);
            var target=new EarthCamera.Point((main.Left+main.Right)*.5-22/zoom,(main.Top+main.Bottom)*.5);
            terrain.Camera.Focus(target,zoom,.55);
        }

        void DrawAtlas()
        {
            if (terrain == null) return;
            if (session == activitySource && session.View != publishedView)
                terrain.ApplyActivity(CurrentActivity());
            var camera = terrain.Camera;
            camera.Advance(Time.unscaledDeltaTime);
            var state = (camera.X, camera.South, camera.Zoom, camera.Width, camera.Height, camera.TerrainMix);
            if (!lastFrame.Equals(state))
            {
                terrain.Draw();
                projectLens?.Invoke();
                lastFrame = state;
            }
            UpdateHoverCard();
        }

        void ShowMapTools(bool visible)
        {
            toolsVisible = visible;
            mapTools.style.display = stateCard.style.display = visible ? DisplayStyle.Flex : DisplayStyle.None;
        }

        // Keep the camera and the selection for the campaign. Only the frame
        // changes when navigating. Sibling panels intercept input above the map.
        partial void MountAtlas(VisualElement root, bool desk)
        {
            if (terrain == null) CreateAtlas(root);
            page.style.backgroundColor = Color.clear;
            terrain.Hover(null);
            SetAtlasHoverLayout(desk);
            UpdateHoverCard();
            root.Add(mapSurface);
            if(openPanel=="state" && keyboardState!=null)
            {
                int selected=setup.Tables["states"].IndexOf(keyboardState);
                if(selected>=0 && selected!=atlasSelection) selectAtlasState(selected);
            }
            if (!desk) return;
            root.Add(mapTools);
            root.Add(stateCard);
            ShowMapTools(toolsVisible);
            var button = Control(root, "Map tools", () => ShowMapTools(!toolsVisible));
            Enamel(button);
            button.name = "world-map";
            button.style.position = Position.Absolute;
            button.style.bottom = 12;
            button.style.left = 80;
        }

        void CreateAtlas(VisualElement root)
        {
            var hit = mapSurface = new VisualElement { name = "earth-surface" };
            hit.style.position = Position.Absolute;
            hit.style.left = hit.style.top = hit.style.right = hit.style.bottom = 0;
            CreateHoverCard(hit);
            var controls = mapTools = Row(root);
            controls.RemoveFromHierarchy();

            controls.style.position = Position.Absolute;
            controls.style.left = 80;
            controls.style.top = 104;
            controls.style.right = 282; // 268 outliner + 6 inset + 8 gap
            controls.style.height = StyleKeyword.Auto;
            controls.style.backgroundImage = Lacquer(true);
            Edge(controls, Brass);
            controls.style.paddingTop = controls.style.paddingBottom = 8;
            controls.style.paddingLeft = controls.style.paddingRight = 12;
            Control(controls, "Hide", () => ShowMapTools(false)).name = "atlas-back";
            var info = stateCard = new VisualElement();
            info.style.position = Position.Absolute;
            info.style.left = 80;
            info.style.bottom = 76;
            info.style.width = 340;
            info.style.paddingLeft = info.style.paddingRight = 16;
            info.style.paddingBottom = 16;
            info.style.backgroundImage = Lacquer(true);
            Edge(info, Brass);

            try
            {
                var tables = setup.Tables;
                using var package=preparedEarth;
                preparedEarth=null;
                var geography = package?.Geography ?? new EarthGeography(tables["states"].Rows,tables["nations"].Rows);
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
                terrain = new EarthTerrain(package,earth, camera, geography, tables["nations"].Rows.Select(n => (string)n["id"]).ToArray(),
                    Path.Combine(directory, "earth1836"), Screen.width, Screen.height, activity: CurrentActivity(),
                    americas: setup.Map == "americas");
                lastFrame = default;
                var ids = tables["states"].Rows.Select(s => (string)s["name"] + " · " + (string)s["id"]).ToList();
                int start = tables["states"].IndexOf((string)tables["nations"][nation]["capital"] ?? "");
                int player = tables["nations"].IndexOf(nation);
                if (start < 0 || atlasOwners[start] != player) start = Array.IndexOf(atlasOwners, player);
                var chooser = new DropdownField(ids, Math.Max(start, 0));
                chooser.name = "atlas-state";
                void Pick(int index)
                {
                    info.Clear();
                    atlasSelection=index;
                    terrain.Select(index);
                    chooser.SetValueWithoutNotify(index < 0 ? null : ids[index]);
                    if (index < 0)
                    {
                        Text(info, "Select a state · Scroll to zoom · Drag to pan", 15);
                        return;
                    }
                    var state = tables["states"][index];
                    string id = (string)state["id"];
                    int owner = atlasOwners[index];
                    Text(info, (string)state["name"], 22, true);
                    Text(info, AtlasCountry(owner), 17);
                    Text(info, (string)state["terrain"], 15);
                    Control(info, "Focus", () => terrain.Camera.Focus(geography.Centers[index], 32, .7));
                    if (owner == player)
                    {
                        Control(info, "Local markets", () => { Open("markets", id); });
                        Control(info, "Local buildings", () => { Open("buildings", id); });
                    }
                    Decorate(info);
                }
                earthInput = new EarthInput(hit, terrain.Camera, (point, _) =>
                {
                    int index = geography.Pick(point);
                    Pick(index);
                    ShowMapTools(false);
                    if (index < 0)
                    {
                        if (openPanel == "state") Desk();
                        return;
                    }
                    Navigate("state", (string)tables["states"][index]["id"]);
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
                foreach (var button in controls.Children()) button.style.flexShrink = 0;
                chooser.style.width = 300;
                chooser.style.maxWidth = Length.Percent(96);
                chooser.style.minWidth = 0;
                chooser.style.flexShrink = 0;
                var field = chooser.Q<VisualElement>(className: "unity-base-field__input");
                if (field != null) field.style.color = (Color)new Color32(24, 34, 42, 255);
                chooser.style.height = 34;
                chooser.RegisterValueChangedCallback(_ =>
                {
                    Pick(chooser.index);
                });
                Decorate(controls);
                controls.Add(chooser);
                selectAtlasState=Pick;
                Pick(start);
                // Frame the capital only on initial creation. Reopening a report
                // or choosing another state keeps the player's pan and zoom.
                if(start>=0)terrain.Camera.Focus(geography.Centers[start],5,0);
                DrawAtlas();
            }
            catch
            {
                CloseAtlas();
                throw;
            }
        }
    }
}
