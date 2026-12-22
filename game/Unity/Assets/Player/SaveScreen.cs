using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using Ledger.Simulation;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public static class SaveScreen
    {
        // The caller pauses settlement. Only a write needs a full live campaign snapshot.
        public static void Show(VisualElement container, SaveSlots slots, SaveEnvelope current,
            string currentMap, Action<SaveEnvelope, string> loaded, Action back, Func<string,string> nationName = null,
            CampaignSession session = null)
        {
            var surface = new VisualElement();
            container.Add(surface);
            surface.style.backgroundColor = (Color)new Color32(40,37,32,255);
            surface.style.paddingLeft = surface.style.paddingRight = 10;
            CampaignScreen.Edge(surface, new Color32(182,149,83,255), 2, 3);
            string sort = "";
            bool descending = false;
            string Nation(SaveSlot slot) => slot?.Nation == null ? "Observer" : nationName?.Invoke(slot.Nation) ?? slot.Nation;
            var controls = new VisualElement();
            var message = Text(surface, "", 16);
            surface.Add(controls);
            bool live = current == null && session != null;
            bool hasCurrent = current != null || live;
            SaveSlots.Campaign campaign = default;
            bool locked = SaveSlots.IsSealed(current);
            SaveEnvelope Capture() => current ?? session.Snapshot();
            SaveEnvelope Import(byte[] bytes) => live ? slots.Import(bytes, session.SaveInfo()) : slots.Import(bytes, current);
            SaveEnvelope Load(string id) => live ? slots.Load(id, session.SaveInfo()) : slots.Load(id, current);
            bool busy = false;
#if !UNITY_STANDALONE_WIN && !UNITY_EDITOR_WIN
            string pathText = "";
#endif

            void Report(string text)
            {
                message.text = text;
                if (container is ScrollView scroll) scroll.scrollOffset = Vector2.zero;
            }

            async void Work(string activity, Func<string> perform, Action success = null)
            {
                if (busy) return;
                busy = true;
                controls.SetEnabled(false);
                Report(activity);
                try
                {
                    var result = await Task.Run(perform);
                    if (surface.panel == null) return;
                    Report(result);
                    success?.Invoke();
                }
                catch (FileNotFoundException)
                {
                    if (surface.panel != null) Report("Save file not found. Restore the file and try again.");
                }
                catch (DirectoryNotFoundException)
                {
                    if (surface.panel != null) Report("Folder not found. Check that the folder is available and try again.");
                }
                catch (Exception e)
                {
                    if (surface.panel != null) Report("Could not complete this action. " + e.Message);
                }
                finally
                {
                    controls.SetEnabled(true);
                    busy = false;
                }
            }

            void Refresh()
            {
                IReadOnlyList<SaveSlot> entries = null;
                Work("Reading saves…", () =>
                {
                    if (live) campaign = session.SaveInfo();
                    entries = slots.List();
                    return "";
                }, () =>
                {
                    if (live) locked = !campaign.CanLoad;
                    Draw(entries);
                });
            }

            void Open(Func<SaveEnvelope> read, string map)
            {
                SaveEnvelope next = null;
                Work("Opening campaign…", () => { next = read(); return "Opening campaign…"; },
                    () => loaded(next, map));
            }

            void Change(string action, Action apply, string result)
            {
                IReadOnlyList<SaveSlot> entries = null;
                Work(action, () =>
                {
                    apply();
                    entries = slots.List();
                    return result;
                }, () => Draw(entries));
            }

            void Transfer(bool writing, string fileName, Func<byte[]> bytes)
            {
                string path;
                try
                {
#if UNITY_STANDALONE_WIN || UNITY_EDITOR_WIN
                    path = ChooseFile(writing, fileName);
                    if (path == null) return;
#else
                    path = pathText.Trim().Trim('"');
                    if (!Path.IsPathRooted(path)) { Report("Enter a full save file path."); return; }
                    if (writing && Directory.Exists(path)) path = Path.Combine(path, fileName);
                    if (writing && !path.EndsWith(".lonsave", StringComparison.OrdinalIgnoreCase)) path += ".lonsave";
#endif
                    if (!writing)
                    {
                        Open(() => Import(File.ReadAllBytes(path)), null);
                        return;
                    }
                    if (!path.EndsWith(".lonsave", StringComparison.OrdinalIgnoreCase))
                    {
                        Report("Choose a filename ending in .lonsave.");
                        return;
                    }
                    bool replace = File.Exists(path);
                    Work("Exporting…", () =>
                    {
                        string temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
                        try
                        {
                            File.WriteAllBytes(temp, bytes());
                            if (replace) File.Replace(temp, path, null);
                            else File.Move(temp, path);
                        }
                        finally { File.Delete(temp); }
                        return "Exported to " + path;
                    });
                }
                catch (Exception e) { Report("Could not select the save file. " + e.Message); }
            }

            void Slot(string id, string title, SaveSlot entry, int manual = 0)
            {
                var line = Row(controls);
                line.style.flexWrap = Wrap.NoWrap;
                line.style.minHeight = 36;
                line.style.marginBottom = 2;
                line.style.backgroundImage = CampaignScreen.Lacquer();
                line.style.unityBackgroundImageTintColor = entry == null ? new Color(.78f,.78f,.78f) : Color.white;
                var slot = Row(line);
                slot.style.width = Length.Percent(13);
                CampaignScreen.Art(slot, manual > 0 ? "ui-rail-saves" : "ui-ic-timer", 18, 18);
                Text(slot, title, 14, true);
                var game = Row(line);
                game.style.width = Length.Percent(20);
                game.style.flexWrap = Wrap.NoWrap;
                if (string.IsNullOrEmpty(entry?.Nation))
                    CampaignScreen.Art(game, "ui-ic-info", 17, 17);
                else
                    CampaignScreen.NationBanner(game, entry.Nation, 27, 18);
                string world = entry?.Map switch
                {
                    "earth1836" => "Earth 1836",
                    "americas" => "Americas",
                    "aurelith" => "Aurelith",
                    _ => entry?.Map ?? "Unknown world"
                };
                var identity = Text(game, entry == null ? "Empty" : Nation(entry) + "\n" + world, 13);
                identity.style.flexGrow = 1;
                identity.style.flexBasis = 0;
                identity.style.marginLeft = 5;
                if (entry == null) identity.style.color = (Color)new Color32(202,193,171,255);
                Text(line, entry == null ? "" : DateCaption(entry.Date, entry.DayOfWeek), 13).style.width = Length.Percent(15);
                Text(line, entry == null ? "" : DateTimeOffset.FromUnixTimeMilliseconds(entry.SavedAt).LocalDateTime.ToString("G"), 13).style.width = Length.Percent(19);
                line = Row(line);
                line.AddToClassList("save-slot-actions");
                line.style.flexGrow = 1;
                line.style.flexBasis = 0;
                if (manual > 0 && hasCurrent)
                {
                    void Write() => Change("Saving…", () => slots.SaveManual(manual, Capture(), currentMap), "Saved in " + title + (entry == null ? "." : ", replacing the earlier save."));
                    Click(line, entry==null?"Save here":"Replace save", Write).tooltip=entry==null
                        ? "Save in "+title : $"Replace {title} ({Nation(entry)}, {entry.Date.Year}). The previous save will be lost.";
                }
                if (entry == null) return;
                var load=Click(line, "Load", () => Open(() => Load(id), entry.Map));
                load.SetEnabled(!locked);
                if(hasCurrent)load.tooltip="Load this save and discard unsaved progress.";
                Click(line, "Export", () => Transfer(true, $"ledger-{id}-{entry.Date.Year}-w{entry.Date.WeekOfYear:00}.lonsave", () => slots.Export(id)))
                    .tooltip="An existing file with the selected name will be replaced.";
                Click(line, "Delete", () => Change("Deleting…", () => slots.Delete(id), "Deleted " + title + "."))
                    .tooltip=$"Permanently delete {title} ({Nation(entry)}, {entry.Date.Year}).";
            }

            void Draw(IReadOnlyList<SaveSlot> entries)
            {
                controls.Clear();
                var mast = Row(controls);
                CampaignScreen.WelcomeMast(mast);
                mast.style.justifyContent = Justify.Center;
                CampaignScreen.Art(mast,"ui-rail-saves",28,28);
                Text(mast, "Saves", 26, true);
                if (locked) Text(controls, "Sealed ledger · Loading and importing are locked. Saving continues.", 16);
#if !UNITY_STANDALONE_WIN && !UNITY_EDITOR_WIN
                Text(controls, "Full path for import or export", 15);
                var field = new TextField { value = pathText };
                field.RegisterValueChangedCallback(e => pathText = e.newValue);
                controls.Add(field);
#endif
                var actions = Row(controls);
                Click(actions, "Back", back);
                var latest = entries.OrderByDescending(s => s.SavedAt).FirstOrDefault();
                if (latest != null && !hasCurrent)
                    Click(actions, "Continue · " + (Nation(latest) + " · " + DateCaption(latest.Date)), () => Open(() => slots.Load(latest.Slot, null), latest.Map));
                var import=Click(actions, "Import save", () => Transfer(false, "", null));
                import.SetEnabled(!locked);
                if(hasCurrent)import.tooltip="Import a campaign and discard unsaved progress.";
                if (hasCurrent)
                    Click(actions, "Export current", () => Transfer(true, live ? campaign.ExportName : SaveSlots.ExportName(current), () => SaveSlots.Pack(Capture()))).tooltip="An existing file with the selected name will be replaced.";
                if (entries.Count == 0) Text(controls, "No local saves yet.", 16);
                if (session != null)
                {
                    string Caption() => session.AutosaveEnabled
                        ? $"Autosave on every {SaveSlots.AutosaveWeeks} weeks (this session)"
                        : "Autosave off (this session)";
                    Button toggle = null;
                    toggle = Click(controls, Caption(), () =>
                    {
                        session.AutosaveEnabled = !session.AutosaveEnabled;
                        toggle.text = Caption();
                    });
                }
                else Text(controls, "Autosave is off by default. Enable it in Saves during a campaign.", 15, true).style.unityTextAlign = TextAnchor.MiddleCenter;
                var head = Row(controls);
                head.style.flexWrap = Wrap.NoWrap;
                void Header(string label, int width)
                {
                    var button = Click(head, label + (sort == label ? descending ? " ▼" : " ▲" : ""), () =>
                    {
                        descending = sort == label && !descending;
                        sort = label;
                        Draw(entries);
                    });
                    button.style.width = Length.Percent(width);
                    button.style.marginLeft = button.style.marginRight = 0;
                    button.style.unityTextAlign = TextAnchor.MiddleLeft;
                }
                Header("Slot",13);
                Header("Game",20);
                Header("Game date",15);
                Header("Saved at",19);
                Text(head, "Actions", 14, true);
                var bySlot = entries.ToDictionary(e => e.Slot);
                var numbers = Enumerable.Range(1, SaveSlots.ManualCount)
                    .Concat(Enumerable.Range(1, SaveSlots.AutoCount).Select(n => 1000+n));
                var rows = numbers.Select(key =>
                {
                    bool auto = key > 1000;
                    int n = key % 1000;
                    string id = auto ? $"auto-{n}" : $"manual-{n:00}";
                    bySlot.TryGetValue(id, out var entry);
                    return (key, id, n, auto, entry);
                });
                if (sort == "")
                    rows = rows.OrderByDescending(r => r.entry?.SavedAt);
                else
                {
                    IComparable Value(int key, SaveSlot entry)
                    {
                        switch (sort)
                        {
                            case "Game": return Nation(entry);
                            case "Game date": return entry?.Week;
                            case "Saved at": return entry?.SavedAt;
                            default: return key;
                        }
                    }
                    var ordered = rows.OrderBy(r => sort != "Slot" && r.entry == null);
                    rows = descending ? ordered.ThenByDescending(r => Value(r.key,r.entry)) : ordered.ThenBy(r => Value(r.key,r.entry));
                }
                foreach (var r in rows)
                    Slot(r.id, (r.auto ? "Autosave " : "Slot ") + r.n, r.entry, r.auto ? 0 : r.n);
                if (container.parent != null) CampaignScreen.Decorate(container.parent);
                controls.name = "save-list-ready";
            }

            Click(controls, "Back", back);
            CampaignScreen.BindBack(surface,()=>{if(!busy)back();});
            Click(controls, "Retry", Refresh);
            Refresh();
        }

        // Browser slot rows include the partial day. Continue keeps the weekly caption.
        internal static string DateCaption(GameDate date, int dayOfWeek = 0) =>
            $"wk {date.WeekOfMonth+1} {System.Globalization.CultureInfo.InvariantCulture.DateTimeFormat.GetAbbreviatedMonthName(date.Month+1)} {date.Year}" +
            (dayOfWeek > 0 ? $" · Day {dayOfWeek + 1}" : "");

        static Label Text(VisualElement parent, string text, int size, bool gold = false)
        {
            var label = new Label(text) { enableRichText = false };
            label.style.fontSize = size;
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.color = (Color)(gold ? new Color32(229, 190, 121, 255) : new Color32(236, 227, 202, 255));
            label.style.marginTop = 6;
            label.style.marginBottom = 6;
            parent.Add(label);
            return label;
        }

        static VisualElement Row(VisualElement parent)
        {
            var row = new VisualElement();
            row.style.flexDirection = FlexDirection.Row;
            row.style.flexWrap = Wrap.Wrap;
            row.style.alignItems = Align.Center;
            parent.Add(row);
            return row;
        }

        static Button Click(VisualElement parent, string text, Action action)
        {
            var button = new Button(action) { text = text, enableRichText = false };
            CampaignScreen.Enamel(button);
            button.style.minHeight = 29;
            button.style.fontSize = 13;
            button.style.paddingLeft = 7;
            button.style.paddingRight = 7;
            parent.Add(button);
            return button;
        }

#if UNITY_STANDALONE_WIN || UNITY_EDITOR_WIN
        // Use the system dialog on Unity's main thread. Keep the game's working directory unchanged.
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct OpenFileName
        {
            public int size;
            public IntPtr owner, instance;
            public IntPtr filter;
            public IntPtr customFilter;
            public int customFilterLength, filterIndex;
            public IntPtr file;
            public int fileLength;
            public IntPtr fileTitle;
            public int fileTitleLength;
            public string directory, title;
            public int flags;
            public ushort fileOffset, extensionOffset;
            public string defaultExtension;
            public IntPtr customData, hook, template, reserved;
            public int reservedWord, extraFlags;
        }

        [DllImport("comdlg32.dll", ExactSpelling = true)]
        static extern bool GetOpenFileNameW(ref OpenFileName data);
        [DllImport("comdlg32.dll", ExactSpelling = true)]
        static extern bool GetSaveFileNameW(ref OpenFileName data);
        [DllImport("comdlg32.dll", ExactSpelling = true)]
        static extern int CommDlgExtendedError();
        [DllImport("user32.dll", ExactSpelling = true)]
        static extern IntPtr GetActiveWindow();

        static string ChooseFile(bool writing, string name)
        {
            const int chars = 32768;
            IntPtr file = Marshal.AllocHGlobal(chars * 2);
            IntPtr filter = IntPtr.Zero;
            try
            {
                var initial = Encoding.Unicode.GetBytes(name + "\0");
                if (initial.Length > chars * 2) throw new PathTooLongException();
                Marshal.Copy(initial, 0, file, initial.Length);
                var patterns = Encoding.Unicode.GetBytes(writing ? "Ledger save\0*.lonsave\0\0" : "Ledger saves\0*.lonsave;*.json;*.gz\0\0");
                filter = Marshal.AllocHGlobal(patterns.Length);
                Marshal.Copy(patterns, 0, filter, patterns.Length);
                var dialog = new OpenFileName
                {
                    size = Marshal.SizeOf<OpenFileName>(), owner = GetActiveWindow(),
                    filter = filter,
                    filterIndex = 1, file = file, fileLength = chars,
                    title = writing ? "Export campaign" : "Import campaign",
                    defaultExtension = "lonsave",
                    // Explorer style, existing path, no directory change, hidden read-only checkbox.
                    flags = 0x80000 | 0x800 | 0x8 | 0x4 | (writing ? 0 : 0x1000)
                };
                bool picked = writing ? GetSaveFileNameW(ref dialog) : GetOpenFileNameW(ref dialog);
                if (picked) return Marshal.PtrToStringUni(file);
                int error = CommDlgExtendedError();
                if (error != 0) throw new IOException($"File dialog error {error:X}");
                return null;
            }
            finally { Marshal.FreeHGlobal(filter); Marshal.FreeHGlobal(file); }
        }
#endif
    }
}
