using System;
using System.IO;
using System.Linq;
using System.IO.Compression;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Work on detached encoded data so a rejected load cannot partially mutate the campaign.
    public static partial class NativeSaveReader
    {
        static JObject Compressed(string path)
        {
            using var stream=File.OpenRead(path);
            using var gzip=new GZipStream(stream,CompressionMode.Decompress);
            using var reader=new StreamReader(gzip);
            return GameTables.ReadJson(reader.ReadToEnd());
        }

        static bool Typed(JToken token) => token is JObject obj && obj["$ta"] != null;
        static Array Read(JToken token) => SaveArrays.Decode((JObject)token);
        static void Assign(JToken target, JToken source)
        {
            foreach (var field in ((JObject)source).Properties()) target[field.Name] = field.Value;
        }

        static JObject Shape(JObject state)
        {
            var shape = new JObject();
            foreach (var section in state.Properties())
                shape[section.Name] = section.Value is JObject obj && !Typed(obj)
                    ? new JObject(obj.Properties().Select(p => new JProperty(p.Name,true))) : new JValue(true);
            return shape;
        }

        static JArray Fill(JObject state, JObject fresh)
        {
            var relevant = new JObject();
            foreach (var key in "dims nations research diplo fiscal flows politics ai events".Split(' '))
                if (state[key] is JObject obj) relevant[key] = obj;
            var changes = SaveMigration.Run(new JObject {
                ["world"]=relevant, ["current"]=Shape(state), ["defaults"]=Shape(fresh),
                ["fresh"]=new JObject {["research"]=fresh["research"], ["politics"]=fresh["politics"]}
            });
            foreach (var path in changes["remove"]) ((JObject)state[(string)path[0]]).Remove((string)path[1]);
            foreach (var section in ((JObject)changes["set"]).Properties()) Assign(state[section.Name],section.Value);
            foreach (JArray path in changes["copy"])
            {
                string key = (string)path[0];
                if (path.Count == 1) state[key] = fresh[key];
                else state[key][(string)path[1]] = fresh[key][(string)path[1]];
            }
            return (JArray)changes["filled"];
        }

        static void Validate(JObject state, JObject schema,NativeWorld world)
        {
            if ((int?)state["shapeVersion"] != 1) throw new InvalidDataException("Unsupported world shape");
            var shapes = new JObject();
            foreach (var section in state.Properties())
                if (section.Value is JObject obj)
                    foreach (var field in obj.Properties())
                        if (Typed(field.Value))
                            shapes[section.Name+"."+field.Name] = new JArray(field.Value["$ta"],(world.SparseTrade(field.Value)?.Length ?? world.Column(field.Value).Length));
            // Older content packages still list this retired column.
            if (schema?["pop.famState"] != null || schema?["households.fE"] != null || schema?["health.food"] != null)
            {
                schema = (JObject)schema.DeepClone();
                schema.Remove("pop.famState");
                schema.Remove("households.fE");
                schema.Remove("health.food");
            }
            SaveMigration.Validate(schema, shapes);
        }

        public static SaveEnvelope Open(SaveEnvelope saved, string directory, CampaignSetup setup,
            JObject data, JArray notes=null) =>
            OpenWorld(saved,directory,setup,data,notes).Capture();

        public static NativeWorld OpenWorld(SaveEnvelope saved,string directory,CampaignSetup setup,
            JObject data,JArray notes=null)
        {
            var root = saved.Snapshot();
            var tables = NativeData.Tables(data);
            var saveShape = setup.SaveShape;
            string prefix = Path.Combine(directory,setup.Map);
            var catalog = JArray.Parse(File.ReadAllText(Path.Combine(directory,"catalog.json")));
            var rules = (JObject)catalog.Single(row => (string)row["id"]==setup.Map)["saveRules"];
            var fresh = SaveEnvelope.Defaults(directory,setup,(string)root["seed"]);
            var current = fresh.Snapshot();
            var state = (JObject)root["state"];
            var initial = (JObject)current["state"];
            int mode = (state["fin"] is JObject ? state["fiscal"] is JObject ? 6 : 4 : 0) +
                ((int?)state["pop"]?["on"] == 0 ? 0 : 1);
            if (mode!=7)
            {
                var defaults=Compressed(prefix+".save-defaults.gz");
                foreach (JArray edit in defaults[mode.ToString(System.Globalization.CultureInfo.InvariantCulture)])
                {
                    string key=(string)edit[0];
                    if (edit.Count==1) initial.Remove(key);
                    else initial[key]=edit[1];
                }
            }
            initial["startYear"]=state["startYear"];
            // Read before missing fields are filled from a new campaign.
            bool oldFreight=FreightMigration.Needed(state);
            if (oldFreight) FreightMigration.Commands(root);
            var pending = new JArray();
            void Note(string kind, JObject fields)
            {
                var note = new JObject {["week"]=state["week"],["kind"]=kind};
                Assign(note,fields);
                pending.Add(note);
            }
            if (tables.Hash != fresh.TablesHash) throw new InvalidDataException("Opening does not match the selected map");
            foreach (var obj in root.Descendants().OfType<JObject>().Where(Typed)) Read(obj);
            if (!string.IsNullOrEmpty(saved.TablesHash) && saved.TablesHash != tables.Hash)
                Note("tables-changed",new JObject {["from"]=saved.TablesHash,["to"]=tables.Hash});
            int professions = Math.Max(1,tables.Rows("professions").Count());
            int states = (int)state["dims"]["nStates"];
            if (states > 0 && Typed(state["households"]?["cash"]) && Read(state["households"]["cash"]).Length != states * professions)
                throw new InvalidDataException("This save was made with an older list of professions. Start a new game.");
            var ids = root["ids"];
            var now = current["ids"];
            bool remapped=false;
            if (!JToken.DeepEquals(ids,now))
            {
                var goods = (JArray)ids["goods"];
                if (goods.Count == 56 && ((JArray)now["goods"]).Count == 64 &&
                    goods.Values<string>().SequenceEqual(now["goods"].Values<string>().Take(56)) &&
                    JToken.DeepEquals(ids["states"],now["states"]) && JToken.DeepEquals(ids["nations"],now["nations"]))
                {
                    Expand(state,initial,states);
                    state["dims"]=initial["dims"];
                    Note("ids-added",new JObject {["table"]="goods",["ids"]=new JArray(now["goods"].Skip(56))});
                }
                else if (state["fin"] is JObject)
                    throw new InvalidDataException("The tables changed and the finance sections (banks, credit, sites) cannot be moved to the new tables yet.");
                else
                {
                    Remap(state,ids,now,Compressed(prefix+".save-base.gz"),tables,Note);
                    remapped=true;
                }
            }
            int nations = (int)state["dims"]["nNations"];
            bool preP10 = state["labour"] is JObject && ((int?)state["labour"]["p10"] ?? 0) == 0;
            Early(state,professions,rules);
            var politics=state["politics"];
            bool legacy=politics?["ruling"]!=null && politics["rulers"]==null;
            bool membership=politics?["ruling"]!=null && initial["politics"]?["memberShares"]!=null && politics["memberShares"]==null;
            NativeWorld Decode() => NativeWorld.TakeMigration(root,data);
            void Apply(NativeWorld loaded)
            {
                root=loaded.Capture().Snapshot();
                state=(JObject)root["state"];
            }
            root["ids"]=now;
            if (legacy || remapped)
            {
                var loaded=Decode();
                if (remapped) RepriceConstruction(loaded,tables);
                if (legacy) NativePolitics.InitHead(loaded);
                Apply(loaded);
            }
            if (membership)
                state["politics"]["memberShares"]=SaveArrays.Encode("Float64Array",new double[checked(states*professions*(int)rules["groups"])]);
            if (state["flows"] is JObject flows && (flows["treasuryDepositLoss"] == null || flows["treasuryDepositLoss"].Type == JTokenType.Null))
                flows["treasuryDepositLoss"] = SaveArrays.Encode("Float64Array",new double[nations]);
            var filled = Fill(state,initial);
            if (filled.Count > 0) Note("save-filled",new JObject {["count"]=filled.Count,["paths"]=filled});
            var updates = HouseholdMigration.Run(new JObject {
                ["states"]=states, ["nations"]=nations, ["landChanged"]=filled.Values<string>().Contains("fiscal.landPerWorker"),
                ["rate"]=state["fiscal"]?["rate"], ["taxBaseOk"]=state["ai"]?["taxBaseOk"],
                ["mix"]=state["households"]?["mix"], ["initialMix"]=initial["households"]?["mix"],
                ["priorSlots"]=root["needSlots"], ["slots"]=current["needSlots"]
            });
            if (updates["rate"] != null) state["fiscal"]["rate"]=updates["rate"];
            if (updates["taxBaseOk"] != null) state["ai"]["taxBaseOk"]=updates["taxBaseOk"];
            Trade(state,tables,filled,rules);
            if (updates["mix"] != null)
            {
                state["households"]["mix"]=updates["mix"];
                ((JObject)state["households"]).Remove("needSpend");
                Note("save-needs-changed",new JObject());
            }
            Buildings(state);
            var opened=Wealth(state,preP10,rules,data);
            root["needSlots"]=current["needSlots"];
            root["tablesHash"]=tables.Hash;
            var result=Decode();
            {
                var loaded=result;
                if (opened!=null) Staff(loaded,opened);
                int merged=NativeFirms.UpgradeShares(loaded);
                if (merged>0) Note("save-merged-buildings",new JObject {["count"]=merged});
                int centres=NativeTrade.EnsureCentres(loaded);
                if (centres>0) Note("save-trade-centres",new JObject {["count"]=centres});
                Sites(loaded.State,tables,loaded);
                if (oldFreight) FreightMigration.Run(loaded);
                if (saveShape == null)
                {
                    saveShape = new JObject();
                    foreach (var section in initial.Properties())
                        if (section.Value is JObject obj)
                            foreach (var field in obj.Properties())
                                if (Typed(field.Value)) saveShape[section.Name+"."+field.Name]=new JArray(field.Value["$ta"],Read(field.Value).Length);
                }
                Validate(loaded.State,saveShape,loaded);
                if (membership) NativePolitics.RebuildMembership(loaded);
                var p=loaded.State["politics"];
                if (p?["cabinet"]!=null && p["legitimacy"]!=null && p["rulers"]!=null)
                    NativePolitics.RefreshGovernment(loaded,legacy);
            }
            if (notes != null) foreach (var note in pending) notes.Add(note);
            return result;
        }

        static void Expand(JObject old, JObject initial, int states, string path="")
        {
            foreach (var property in old.Properties().ToArray())
            {
                string key=property.Name;
                var value=property.Value;
                var baseline=initial[key];
                if (!Typed(value))
                {
                    if (value is JObject child && baseline is JObject source)
                        Expand(child, source, states, path+"."+key);
                    continue;
                }
                if (path==".households" && key=="mix") continue;
                var a=Read(value);
                bool market=baseline==null && path==".markets" && a.Length==states*56;
                if (!market && !Typed(baseline)) continue;
                var b=market ? Array.CreateInstance(a.GetType().GetElementType(),states*64) : Read(baseline);
                if (a.Length==b.Length) continue;
                int ring=path==".continent.overseas" && (key=="shipped" || key=="bought") ? 52 : 1;
                int src=56*ring,dst=64*ring,tail=0;
                if (path==".invest" && (key=="profitCell" || key=="profitRing" || key=="capLast"))
                {
                    src=a.Length/states;
                    dst=b.Length/states;
                }
                else if (path==".invest" && (key=="buyAcc" || key=="buyLast" || key=="makeAcc" || key=="makeLast"))
                {
                    tail=a.Length/states-56;
                    src+=tail;
                    dst+=tail;
                }
                if (src<=0 || dst<=0 || a.Length%src!=0 || b.Length%dst!=0 || a.Length/src!=b.Length/dst) continue;
                for (int i=0,j=0;i<a.Length;i+=src,j+=dst)
                {
                    Array.Copy(a,i,b,j,src-tail);
                    if (tail!=0) Array.Copy(a,i+src-tail,b,j+dst-tail,tail);
                }
                property.Value=SaveArrays.Encode((string)(baseline??value)["$ta"],b);
            }
        }
    }
}
