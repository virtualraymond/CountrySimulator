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
        // The caller pauses settlement while this screen owns the active envelope.
        public static void Show(VisualElement container, SaveSlots slots, SaveEnvelope current,
            string currentMap, Action<SaveEnvelope, string> loaded, Action back)
        {
            var surface = new VisualElement();
            container.Add(surface);
            var controls = new VisualElement();
            var message = Text(surface, "", 16);
            var confirmation = new VisualElement();
            surface.Add(confirmation);
            surface.Add(controls);
            bool locked = SaveSlots.IsSealed(current);
            bool busy = false;
#if !UNITY_STANDALONE_WIN && !UNITY_EDITOR_WIN
            string pathText = "";
#endif

            void Report(string text)
            {
                message.text = text;
                if (container is ScrollView scroll) scroll.scrollOffset = Vector2.zero;
            }

            void Confirm(string question, string action, Action yes)
            {
                confirmation.Clear();
                Report(question);
                controls.SetEnabled(false);
                var row = Row(confirmation);
                void Close()
                {
                    controls.SetEnabled(true);
                    confirmation.Clear();
                    message.text = "";
                }
                Click(row, "Cancel", Close);
                Click(row, action, () => { Close(); yes(); });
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
                Work("Reading saves…", () => { entries = slots.List(); return ""; }, () => Draw(entries));
            }

            void Open(Func<SaveEnvelope> read, string map)
            {
                SaveEnvelope next = null;
                void Start() => Work("Opening campaign…", () => { next = read(); return "Opening campaign…"; },
                    () => loaded(next, map));
                if (current == null) Start();
                else Confirm("Leave this campaign and open the selected save? Unsaved progress will be lost.", "Open save", Start);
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
                        Open(() => slots.Import(File.ReadAllBytes(path), current), null);
                        return;
                    }
                    if (!path.EndsWith(".lonsave", StringComparison.OrdinalIgnoreCase))
                    {
                        Report("Choose a filename ending in .lonsave.");
                        return;
                    }
                    bool replace = File.Exists(path);
                    void Save() => Work("Exporting…", () =>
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
                    if (replace) Confirm($"Replace {path}? The previous export will be lost.", "Replace export", Save);
                    else Save();
                }
                catch (Exception e) { Report("Could not select the save file. " + e.Message); }
            }

            void Slot(string id, string title, SaveSlot entry, int manual = 0)
            {
                var line = Row(controls);
                line.style.borderBottomWidth = 1;
                line.style.borderBottomColor = (Color)new Color32(63, 78, 84, 255);
                line.style.paddingBottom = 6;
                line.style.paddingTop = 6;
                var details = new VisualElement();
                details.style.flexGrow = 1;
                details.style.flexBasis = 270;
                line.Add(details);
                Text(details, entry == null ? title + " · Empty" : title + " · " + (entry.Nation ?? "Observer"), 17, true);
                if (entry != null)
                {
                    var timestamp = DateTimeOffset.FromUnixTimeMilliseconds(entry.SavedAt).LocalDateTime;
                    Text(details, $"{entry.Map ?? "Unknown map"} · {entry.Date.Year}, week {entry.Date.WeekOfYear + 1} · {timestamp:g}", 14);
                }
                if (manual > 0 && current != null)
                {
                    void Write() => Change("Saving…", () => slots.SaveManual(manual, current, currentMap), "Saved in " + title + ".");
                    Click(line, "Save here", () =>
                    {
                        if (entry == null) Write();
                        else Confirm($"Replace {title} ({entry.Nation}, {entry.Date.Year}) with this campaign?", "Replace save", Write);
                    });
                }
                if (entry == null) return;
                Click(line, "Load", () => Open(() => slots.Load(id, current), entry.Map)).SetEnabled(!locked);
                Click(line, "Export", () => Transfer(true, $"ledger-{id}-{entry.Date.Year}-w{entry.Date.WeekOfYear:00}.lonsave", () => slots.Export(id)));
                Click(line, "Delete", () => Confirm($"Permanently delete {title} ({entry.Nation}, {entry.Date.Year})?", "Delete save",
                    () => Change("Deleting…", () => slots.Delete(id), "Deleted " + title + ".")));
            }

            void Draw(IReadOnlyList<SaveSlot> entries)
            {
                controls.Clear();
                Text(controls, "Saved campaigns", 30, true);
                if (locked) Text(controls, "Sealed ledger · Loading and importing are locked. Saving continues.", 16);
#if !UNITY_STANDALONE_WIN && !UNITY_EDITOR_WIN
                Text(controls, "Full path for import or export", 15);
                var field = new TextField { value = pathText };
                field.RegisterValueChangedCallback(e => pathText = e.newValue);
                controls.Add(field);
#endif
                var actions = Row(controls);
                Click(actions, "Back", back);
                var latest = entries.FirstOrDefault();
                if (latest != null && current == null)
                    Click(actions, "Continue · " + (latest.Nation ?? latest.Slot), () => Open(() => slots.Load(latest.Slot, null), latest.Map));
                Click(actions, "Import save", () => Transfer(false, "", null)).SetEnabled(!locked);
                if (current != null)
                    Click(actions, "Export current", () => Transfer(true, SaveSlots.ExportName(current), () => SaveSlots.Pack(current)));
                if (entries.Count == 0) Text(controls, "No local saves yet.", 16);
                Text(controls, $"Rolling autosaves · Every {SaveSlots.AutosaveWeeks} weeks", 21, true);
                var bySlot = entries.ToDictionary(e => e.Slot);
                var automatic = Enumerable.Range(1, SaveSlots.AutoCount)
                    .OrderByDescending(n => bySlot.TryGetValue($"auto-{n}", out var value) ? value.SavedAt : -1);
                foreach (int n in automatic)
                {
                    bySlot.TryGetValue($"auto-{n}", out var entry);
                    Slot($"auto-{n}", $"Autosave {n}", entry);
                }
                Text(controls, "Manual saves", 21, true);
                for (int n = 1; n <= SaveSlots.ManualCount; n++)
                {
                    bySlot.TryGetValue($"manual-{n:00}", out var entry);
                    Slot($"manual-{n:00}", $"Slot {n:00}", entry, n);
                }
            }

            Click(controls, "Back", back);
            Click(controls, "Retry", Refresh);
            Refresh();
        }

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
            button.style.color = (Color)new Color32(22, 35, 46, 255);
            button.style.minHeight = 34;
            button.style.fontSize = 16;
            button.style.paddingLeft = 12;
            button.style.paddingRight = 12;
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
