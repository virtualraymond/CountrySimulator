using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Browser saves store little-endian arrays. Large matrices omit all-zero pages.
    public static class SaveArrays
    {
        const int Page = 4096;
        const int Limit = 256 * 1024 * 1024;
        static readonly Dictionary<string, Type> Types = new Dictionary<string, Type>
        {
            ["Float64Array"] = typeof(double), ["Float32Array"] = typeof(float),
            ["Int32Array"] = typeof(int), ["Uint32Array"] = typeof(uint),
            ["Int16Array"] = typeof(short), ["Uint16Array"] = typeof(ushort),
            ["Int8Array"] = typeof(sbyte), ["Uint8Array"] = typeof(byte),
            ["Uint8ClampedArray"] = typeof(byte)
        };

        static void NativeOrder(byte[] bytes, int width)
        {
            if (!BitConverter.IsLittleEndian && width > 1)
                for (int i = 0; i < bytes.Length; i += width) Array.Reverse(bytes, i, width);
        }

        public static Array Decode(JObject data)
        {
            if (!Types.TryGetValue((string)data["$ta"] ?? "", out var type))
                throw new InvalidDataException("Unknown numeric array");
            int width = Buffer.ByteLength(Array.CreateInstance(type, 1));
            byte[] bytes;
            if (data["blocks"] is JArray blocks)
            {
                if (data["byteLength"]?.Type != JTokenType.Integer) throw new InvalidDataException("Missing matrix size");
                int length = (int)data["byteLength"];
                if (length < 0 || length > Limit || length % width != 0) throw new InvalidDataException("Bad matrix size");
                bytes = new byte[length];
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
                    Buffer.BlockCopy(decoded, 0, bytes, start, decoded.Length);
                    end = start + decoded.Length;
                }
            }
            else
            {
                if (data["b64"]?.Type != JTokenType.String) throw new InvalidDataException("Missing array data");
                bytes = Convert.FromBase64String((string)data["b64"]);
                if (bytes.Length % width != 0) throw new InvalidDataException("Broken array length");
            }
            NativeOrder(bytes, width);
            var result = Array.CreateInstance(type, bytes.Length / width);
            Buffer.BlockCopy(bytes, 0, result, 0, bytes.Length);
            return result;
        }

        public static JObject Encode(string name, Array values)
        {
            if (!Types.TryGetValue(name, out var type) || values.GetType() != type.MakeArrayType())
                throw new InvalidDataException("Array type mismatch");
            var data = new JObject { ["$ta"] = name };
            var bytes = new byte[Buffer.ByteLength(values)];
            Buffer.BlockCopy(values, 0, bytes, 0, bytes.Length);
            NativeOrder(bytes, Buffer.ByteLength(Array.CreateInstance(type, 1)));
            if (bytes.Length < 4 * 1024 * 1024) data["b64"] = Convert.ToBase64String(bytes);
            else
            {
                if (bytes.Length > Limit) throw new InvalidDataException("Matrix exceeds save format limit");
                var pages = new JArray();
                for (int i = 0; i < bytes.Length; i += Page)
                {
                    int count = Math.Min(Page, bytes.Length - i);
                    int j = i;
                    while (j < i + count && bytes[j] == 0) j++;
                    if (j < i + count) pages.Add(new JArray(i, Convert.ToBase64String(bytes, i, count)));
                }
                data["byteLength"] = bytes.Length;
                data["blocks"] = pages;
            }
            return data;
        }
    }
}
