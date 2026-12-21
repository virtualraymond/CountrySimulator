using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Native callers resolve existing columns in place. File and comparison
    // callers use the same calculations with encoded browser array markers.
    internal readonly struct ColumnAccess
    {
        readonly Func<JToken,Array> resolve;
        internal ColumnAccess(Func<JToken,Array> resolve) => this.resolve=resolve;
        internal Array Read(JToken marker) => resolve==null ? SaveArrays.Decode((JObject)marker) : resolve(marker);
        internal void Write(JToken owner,string key,string kind,Array values)
        {
            if (resolve==null) owner[key]=SaveArrays.Encode(kind,values);
            else
            {
                var destination=resolve(owner[key]);
                if (!ReferenceEquals(values,destination)) values.CopyTo(destination,0);
            }
        }
    }

    // Browser saves store little-endian arrays. Large matrices omit all-zero pages.
    public static class SaveArrays
    {
        const int Page = 4096;
        const int Limit = 256 * 1024 * 1024;
        static readonly byte[] ZeroPage = new byte[Page];
        static readonly Dictionary<string, (Type Element, int Width)> Types =
            new Dictionary<string, (Type, int)>(StringComparer.Ordinal)
        {
            ["Float64Array"] = (typeof(double), 8), ["Float32Array"] = (typeof(float), 4),
            ["Int32Array"] = (typeof(int), 4), ["Uint32Array"] = (typeof(uint), 4),
            ["Int16Array"] = (typeof(short), 2), ["Uint16Array"] = (typeof(ushort), 2),
            ["Int8Array"] = (typeof(sbyte), 1), ["Uint8Array"] = (typeof(byte), 1),
            ["Uint8ClampedArray"] = (typeof(byte), 1)
        };

        internal static string NameOf(Array values, string name)
        {
            if (name == null && values?.GetType() == typeof(byte[])) return "Uint8Array";
            foreach (var pair in Types)
                if ((name == null || name == pair.Key) && values?.GetType() == pair.Value.Element.MakeArrayType())
                    return pair.Key;
            throw new InvalidDataException("Unsupported column type");
        }

        internal static int Width(string name)
        {
            if (name == null || !Types.TryGetValue(name, out var type))
                throw new InvalidDataException("Unknown numeric array");
            return type.Width;
        }

        static void NativeOrder(byte[] bytes, int width)
        {
            if (!BitConverter.IsLittleEndian && width > 1)
                for (int i = 0; i < bytes.Length; i += width) Array.Reverse(bytes, i, width);
        }

        // A new game's sales history is entirely -1. Match canonical
        // little-endian base64 in whole groups of three doubles. Anything
        // else, including whitespace or a partial group, uses normal Decode.
        internal static bool EmptySalesHistory(string text, out int count)
        {
            count=0;
            if(text==null || text.Length<4096 || text.Length%4!=0)return false;
            long size=(long)text.Length/4*3;
            if(text[text.Length-1]=='=')size--;
            if(text[text.Length-2]=='=')size--;
            if(size>Limit || size%8!=0)return false;
            const int chunk=3*8192;
            var pattern=new byte[chunk];
            for(int i=0;i<chunk;i+=8)
            {
                pattern[i+6]=0xf0;
                pattern[i+7]=0xbf;
            }
            var full=Convert.ToBase64String(pattern);
            int pos=0;
            while(text.Length-pos>=full.Length)
            {
                if(string.CompareOrdinal(text,pos,full,0,full.Length)!=0)return false;
                pos+=full.Length;
            }
            var tail=Convert.ToBase64String(pattern,0,(int)size%chunk);
            if(text.Length-pos!=tail.Length || string.CompareOrdinal(text,pos,tail,0,tail.Length)!=0)return false;
            count=(int)size/8;
            return true;
        }

        internal static int MatrixBytes(JObject data, int width)
        {
            if (data["byteLength"]?.Type != JTokenType.Integer) throw new InvalidDataException("Missing matrix size");
            int length = (int)data["byteLength"];
            if (length < 0 || length > Limit || length % width != 0) throw new InvalidDataException("Bad matrix size");
            return length;
        }

        public static Array Decode(JObject data)
        {
            if (!Types.TryGetValue((string)data["$ta"] ?? "", out var type))
                throw new InvalidDataException("Unknown numeric array");
            int width = type.Width;
            byte[] bytes;
            if (data["blocks"] is JArray blocks)
            {
                int length = MatrixBytes(data, width);
                var matrix = Array.CreateInstance(type.Element, length / width);
                int end = 0;
                foreach (var block in blocks)
                {
                    if (!(block is JArray pair) || pair.Count != 2 || pair[0].Type != JTokenType.Integer ||
                        pair[1].Type != JTokenType.String || ((string)pair[1]).Length > 5464)
                        throw new InvalidDataException("Invalid matrix page");
                    int start = (int)pair[0];
                    if (start % Page != 0 || start < end || start >= length) throw new InvalidDataException("Bad matrix offset");
                    byte[] decoded = Convert.FromBase64String((string)pair[1]);
                    if (decoded.Length != Math.Min(Page, length - start)) throw new InvalidDataException("Incomplete matrix");
                    NativeOrder(decoded, width);
                    Buffer.BlockCopy(decoded, 0, matrix, start, decoded.Length);
                    end = start + decoded.Length;
                }
                return matrix;
            }
            else
            {
                if (data["b64"]?.Type != JTokenType.String) throw new InvalidDataException("Missing array data");
                bytes = Convert.FromBase64String((string)data["b64"]);
                if (bytes.Length % width != 0) throw new InvalidDataException("Broken array length");
            }
            NativeOrder(bytes, width);
            var result = Array.CreateInstance(type.Element, bytes.Length / width);
            Buffer.BlockCopy(bytes, 0, result, 0, bytes.Length);
            return result;
        }

        internal static JObject SparsePages(int length,int[] keys,Func<int,double> read)
        {
            int bytes=checked(length*sizeof(double));
            const int cells=Page/sizeof(double);
            int pages=0,previous=-1;
            foreach(int key in keys)
                if(key/cells!=previous) { previous=key/cells; pages++; }
            if((long)pages*Page*4>=(long)bytes*3) return null;
            if(bytes>Limit) throw new InvalidDataException("Matrix exceeds save format limit");
            var blocks=new JArray();
            var page=new byte[Page];
            for(int i=0;i<keys.Length;)
            {
                Array.Clear(page,0,Page);
                int index=keys[i]/cells;
                do
                {
                    int key=keys[i++];
                    long bits=BitConverter.DoubleToInt64Bits(read(key));
                    int at=(key%cells)*sizeof(double);
                    for(int b=0;b<8;b++) page[at+b]=unchecked((byte)(bits>>(8*b)));
                } while(i<keys.Length && keys[i]/cells==index);
                int offset=index*Page;
                blocks.Add(new JArray(offset,Convert.ToBase64String(page,0,Math.Min(Page,bytes-offset))));
            }
            return new JObject { ["$ta"]="Float64Array", ["byteLength"]=bytes, ["blocks"]=blocks };
        }

        public static JObject Encode(string name, Array values)
        {
            int width = Width(name);
            if (values == null || values.GetType() != Types[name].Element.MakeArrayType())
                throw new InvalidDataException("Array type mismatch");
            var bytes = new byte[Buffer.ByteLength(values)];
            Buffer.BlockCopy(values, 0, bytes, 0, bytes.Length);
            NativeOrder(bytes, width);
            return EncodeBytes(name, bytes);
        }

        // The caller already supplied little-endian bytes. Compare raw pages
        // so that negative zero and every NaN payload count as nonzero.
        internal static JObject EncodeBytes(string name, byte[] bytes)
        {
            int width = Width(name);
            if (bytes == null || bytes.Length % width != 0)
                throw new InvalidDataException("Broken array length");
            var data = new JObject { ["$ta"] = name };
            if (bytes.Length >= 4 * 1024 * 1024)
            {
                // Count a partial final page at full price. The browser uses
                // dense encoding at exactly 75%. Delay Base64 until we know.
                var offsets = new List<int>();
                for (int i = 0; i < bytes.Length; )
                {
                    int count = Math.Min(Page, bytes.Length - i);
                    if (!bytes.AsSpan(i, count).SequenceEqual(ZeroPage.AsSpan(0, count)))
                    {
                        offsets.Add(i);
                        if ((long)offsets.Count * Page * 4 >= (long)bytes.Length * 3) break;
                    }
                    i += count;
                }
                if ((long)offsets.Count * Page * 4 < (long)bytes.Length * 3)
                {
                    if (bytes.Length > Limit) throw new InvalidDataException("Matrix exceeds save format limit");
                    var pages = new JArray();
                    foreach (int offset in offsets)
                        pages.Add(new JArray(offset, Convert.ToBase64String(bytes, offset, Math.Min(Page, bytes.Length - offset))));
                    data["byteLength"] = bytes.Length;
                    data["blocks"] = pages;
                    return data;
                }
            }
            data["b64"] = Convert.ToBase64String(bytes);
            return data;
        }
    }
}
