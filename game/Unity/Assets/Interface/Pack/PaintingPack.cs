using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using Unity.Collections;
using Unity.Collections.LowLevel.Unsafe;
using Unity.IO.LowLevel.Unsafe;
using UnityEngine;

namespace Ledger.Player
{
    // GPU-ready pictures baked by Editor/PaintingBake. Bytes are read straight into
    // texture memory, so loading makes no managed pixel arrays. Main thread only.
    public sealed class PaintingPack : IDisposable
    {
        public const int Version=1;
        public const string DataFile="paintings.pack",IndexFile="paintings.json";

        struct Entry
        {
            internal long offset;
            internal int length,width,height,mips;
            internal TextureFormat format;
        }

        // One submitted read. Textures wait here until they are applied or dropped.
        sealed class Chunk
        {
            internal const int Capacity=16;
            internal readonly string[] keys=new string[Capacity];
            internal readonly Texture2D[] textures=new Texture2D[Capacity];
            internal NativeArray<ReadCommand> commands;
            internal ReadHandle read;
            internal int count,open,applied;
        }

        readonly Dictionary<string,Entry> entries=new Dictionary<string,Entry>(StringComparer.Ordinal);
        readonly List<string> ordered=new List<string>(); // Keys in file-offset order.
        readonly Dictionary<string,Texture2D> cache;
        readonly Dictionary<string,(Chunk chunk,int slot)> pending=
            new Dictionary<string,(Chunk,int)>(StringComparer.Ordinal);
        readonly List<Load> loads=new List<Load>();
        readonly FileHandle file;
        NativeArray<ReadCommand> single;
        bool disposed;

        // Null when the stage has no usable pack. Callers then decode the sources.
        public static PaintingPack Open(string folder,Dictionary<string,Texture2D> cache)
        {
            try
            {
                string index=Path.Combine(folder,IndexFile),data=Path.Combine(folder,DataFile);
                if(!File.Exists(index) || !File.Exists(data))return null;
                var root=JObject.Parse(File.ReadAllText(index));
                if((int)root["version"]!=Version || (long)root["bytes"]!=new FileInfo(data).Length)
                {
                    UnityEngine.Debug.LogWarning("Ignoring a mismatched painting pack in "+folder);
                    return null;
                }
                return new PaintingPack(data,(JObject)root["entries"],cache);
            }
            catch(Exception error)
            {
                UnityEngine.Debug.LogException(error);
                return null;
            }
        }

        PaintingPack(string data,JObject index,Dictionary<string,Texture2D> cache)
        {
            this.cache=cache;
            foreach(var item in index.Properties())
            {
                var v=(JArray)item.Value;
                entries.Add(item.Name,new Entry{offset=(long)v[0],length=(int)v[1],width=(int)v[2],
                    height=(int)v[3],mips=(int)v[4],format=(TextureFormat)(int)v[5]});
                ordered.Add(item.Name);
            }
            ordered.Sort((a,b)=>entries[a].offset.CompareTo(entries[b].offset));
            single=new NativeArray<ReadCommand>(1,Allocator.Persistent);
            file=AsyncReadManager.OpenFileAsync(data);
        }

        public bool TryGetLength(string key,out int length)
        {
            bool found=entries.TryGetValue(key,out var entry);
            length=entry.length;
            return found;
        }

        // Return the picture now, finishing its prepared read or reading it alone.
        // Null means the pack cannot supply it.
        public unsafe Texture2D Take(string key)
        {
            if(disposed)return null;
            if(cache.TryGetValue(key,out var stored))return stored;
            if(pending.TryGetValue(key,out var at))
            {
                var ready=Finish(at.chunk,at.slot);
                if(ready)return ready;
            }
            if(!entries.TryGetValue(key,out var entry))return null;
            Texture2D texture=null;
            try
            {
                texture=Create(entry);
                single[0]=Command(entry,texture);
                var read=AsyncReadManager.Read(file,new ReadCommandArray
                    {ReadCommands=(ReadCommand*)single.GetUnsafePtr(),CommandCount=1});
                read.JobHandle.Complete();
                bool complete=read.Status==ReadStatus.Complete;
                read.Dispose();
                if(complete)
                {
                    texture.Apply(false,true);
                    return cache[key]=texture;
                }
                UnityEngine.Debug.LogWarning("Painting pack read failed: "+key);
            }
            catch(Exception error) { UnityEngine.Debug.LogException(error); }
            Destroy(texture);
            entries.Remove(key);
            return null;
        }

        static Texture2D Create(in Entry entry)
        {
            var texture=new Texture2D(entry.width,entry.height,entry.format,entry.mips,false,true);
            texture.wrapMode=TextureWrapMode.Clamp;
            return texture;
        }

        static unsafe ReadCommand Command(in Entry entry,Texture2D texture)
        {
            var raw=texture.GetRawTextureData<byte>();
            if(raw.Length!=entry.length)throw new InvalidDataException("Painting size differs from its index.");
            return new ReadCommand{Buffer=raw.GetUnsafePtr(),Offset=entry.offset,Size=entry.length};
        }

        Texture2D Finish(Chunk chunk,int slot)
        {
            chunk.read.JobHandle.Complete();
            var texture=chunk.textures[slot];
            string key=chunk.keys[slot];
            chunk.textures[slot]=null;
            pending.Remove(key);
            chunk.open--;
            if(chunk.read.Status!=ReadStatus.Complete)
            {
                // Take retries this picture alone.
                Destroy(texture);
                texture=null;
            }
            else if(cache.TryGetValue(key,out var stored))
            {
                Destroy(texture);
                texture=stored;
            }
            else
            {
                texture.Apply(false,true);
                cache[key]=texture;
            }
            if(chunk.open==0)Release(chunk);
            return texture;
        }

        // The native read must end before its texture memory can go away.
        void Drop(Chunk chunk)
        {
            if(chunk.open==0)return;
            if(chunk.read.Status==ReadStatus.InProgress)chunk.read.Cancel();
            chunk.read.JobHandle.Complete();
            for(int i=0;i<chunk.count;i++)
            {
                if(!chunk.textures[i])continue;
                pending.Remove(chunk.keys[i]);
                Destroy(chunk.textures[i]);
                chunk.textures[i]=null;
            }
            chunk.open=0;
            Release(chunk);
        }

        static void Release(Chunk chunk)
        {
            chunk.read.Dispose();
            chunk.commands.Dispose();
        }

        static void Destroy(Texture2D texture)
        {
            if(!texture)return;
            if(Application.isPlaying)UnityEngine.Object.Destroy(texture);
            else UnityEngine.Object.DestroyImmediate(texture);
        }

        // Prepare every entry: the front keys first, then the rest in file order.
        public Load PrepareAll(List<string> front)
        {
            var seen=new HashSet<string>(StringComparer.Ordinal);
            var keys=new List<string>(entries.Count);
            foreach(string key in front)
                if(seen.Add(key))keys.Add(key);
            int priority=keys.Count;
            foreach(string key in ordered)
                if(seen.Add(key))keys.Add(key);
            return Prepare(keys,null,priority);
        }

        // Prepare reads for keys in the caller's order. The first `front` keys get the
        // longer budget.
        public Load Prepare(List<string> keys,Func<bool> obsolete=null,int front=0)
        {
            var load=new Load(this,keys,obsolete,front);
            loads.Add(load);
            return load;
        }

        public void Dispose()
        {
            if(disposed)return;
            for(int i=loads.Count-1;i>=0;i--)loads[i].Dispose();
            disposed=true;
            single.Dispose();
            file.Close().Complete();
        }

        public sealed class Load : IDisposable
        {
            const int ChunkBytes=4*1024*1024,ChunksInFlight=2,HurriedChunks=4;
            readonly PaintingPack pack;
            readonly List<string> keys;
            readonly Func<bool> obsolete;
            readonly Queue<Chunk> flight=new Queue<Chunk>(HurriedChunks);
            readonly Stopwatch clock=new Stopwatch();
            readonly TaskCompletionSource<bool> front=
                new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            readonly TaskCompletionSource<bool> all=
                new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            readonly int priority;
            int next,slot;
            bool running,stopped,hurried;

            public Task Front=>front.Task;
            // Completes when nothing remains to read, or the load ends early.
            public Task All=>all.Task;
            // Someone is waiting for All: spend more of each frame on it.
            public void Hurry() => hurried=true;

            internal Load(PaintingPack pack,List<string> keys,Func<bool> obsolete,int priority)
            {
                this.pack=pack;
                this.keys=keys;
                this.obsolete=obsolete;
                this.priority=priority;
                if(priority==0)front.TrySetResult(true);
            }

            public async void Start()
            {
                if(running || stopped)return;
                running=true;
                try
                {
                    while(Step())await Awaitable.NextFrameAsync();
                }
                catch(Exception error)
                {
                    UnityEngine.Debug.LogException(error);
                    Dispose();
                }
                finally { running=false; }
            }

            // One frame of work within the upload budget. False once nothing remains.
            public bool Step()
            {
                if(stopped)return false;
                if(obsolete!=null && obsolete())
                {
                    Dispose();
                    return false;
                }
                double budget=hurried?12:front.Task.IsCompleted?2:6;
                int inFlight=hurried?HurriedChunks:ChunksInFlight;
                clock.Restart();
                while(clock.Elapsed.TotalMilliseconds<budget)
                {
                    if(flight.Count>0)
                    {
                        var chunk=flight.Peek();
                        // Demand loads may already have finished some or all of it.
                        if(chunk.open==0)
                        {
                            flight.Dequeue();
                            slot=0;
                            continue;
                        }
                        if(chunk.read.Status!=ReadStatus.InProgress)
                        {
                            while(!chunk.textures[slot])slot++;
                            pack.Finish(chunk,slot);
                            continue;
                        }
                    }
                    if(flight.Count<inFlight && next<keys.Count)
                    {
                        Issue(budget);
                        continue;
                    }
                    break;
                }
                // Keys are issued in order, so the front is done once no earlier read remains.
                if(!front.Task.IsCompleted && next>=priority && !FrontInFlight())front.TrySetResult(true);
                bool more=flight.Count>0 || next<keys.Count;
                if(!more)all.TrySetResult(true);
                return more;
            }

            bool FrontInFlight()
            {
                for(int i=0;i<priority;i++)
                    if(pack.pending.ContainsKey(keys[i]))return true;
                return false;
            }

            unsafe void Issue(double budget)
            {
                var chunk=new Chunk{commands=new NativeArray<ReadCommand>(Chunk.Capacity,Allocator.Persistent)};
                try
                {
                    int bytes=0;
                    while(next<keys.Count && chunk.count<Chunk.Capacity && bytes<ChunkBytes &&
                        (chunk.count==0 || clock.Elapsed.TotalMilliseconds<budget))
                    {
                        string key=keys[next++];
                        if(pack.cache.ContainsKey(key) || pack.pending.ContainsKey(key) ||
                            !pack.entries.TryGetValue(key,out var entry))continue;
                        var texture=Create(entry);
                        int at=chunk.count;
                        try { chunk.commands[at]=Command(entry,texture); }
                        catch
                        {
                            Destroy(texture);
                            throw;
                        }
                        chunk.keys[at]=key;
                        chunk.textures[at]=texture;
                        chunk.count++;
                        pack.pending.Add(key,(chunk,at));
                        bytes+=entry.length;
                    }
                    if(chunk.count==0)
                    {
                        chunk.commands.Dispose();
                        return;
                    }
                    chunk.read=AsyncReadManager.Read(pack.file,new ReadCommandArray
                        {ReadCommands=(ReadCommand*)chunk.commands.GetUnsafePtr(),CommandCount=chunk.count});
                    chunk.open=chunk.count;
                    flight.Enqueue(chunk);
                }
                catch
                {
                    for(int i=0;i<chunk.count;i++)
                    {
                        pack.pending.Remove(chunk.keys[i]);
                        Destroy(chunk.textures[i]);
                    }
                    chunk.commands.Dispose();
                    throw;
                }
            }

            public void Dispose()
            {
                if(stopped)return;
                stopped=true;
                while(flight.Count>0)pack.Drop(flight.Dequeue());
                pack.loads.Remove(this);
                front.TrySetResult(true);
                all.TrySetResult(true);
            }
        }
    }
}
