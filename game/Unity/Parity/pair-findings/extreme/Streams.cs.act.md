# Streams.cs (act)

- C# file: `Unity/Assets/Simulation/Native/Streams.cs`
- JavaScript reference: `core/rng.js`
- Model: claude-opus-5-5 (high effort); 2924 tokens in, 8241 out, about $0.18
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

This file is small and mostly runs at save, load and fork time. No algorithmic or structural improvement is available inside it. The main costs live in `Capture()`, `Stream` and the constructor, which are in other files of the partial class. The changes below are therefore constant-factor improvements on the JSON paths, ranked by expected gain. All speedup figures are unmeasured estimates.

1. **`CaptureWords`, per-word array building (allocations / hot path).**
   - The original `new JArray(pair.Value)` binds to `JArray(object)`, not `params object[]`, because `uint[]` is not covariant to `object[]`.
   - That path walks the array through the non-generic `IEnumerable`. `ArrayEnumerator.Current` uses a slow reflection-style element read, then boxes the value. Each element then goes through `IsMultiContent` and `CreateFromContent` again.
   - The new code uses a typed `foreach` and adds `new JValue((object)w)` directly. This is the exact token `CreateFromContent` would produce, holding a `uint` value of type `Integer`.
   - Estimated **~1.5–2.5× faster per saved stream** (unmeasured).
2. **`Restore`, word validation (hot path / specialise the common case).**
   - Parsed JSON integers are stored as a boxed `long`. The original converts them through `explicit operator double`, which calls `Convert.ToDouble(object, culture)` via `IConvertible`, and then range-checks the double.
   - The new fast path checks `0 <= l <= uint.MaxValue` on the `long` directly. This accepts and rejects exactly the same values, because double rounding is monotonic and exact below 2^53.
   - Every other representation falls back to the original double-based code: `Float`, `BigInteger`, `decimal`, `int`, and so on.
   - Estimated **~1.3–2× faster per word** (unmeasured).
3. **`Restore`, property iteration (allocations).**
   - `saved.Properties()` is replaced by a `First`/`Next` linked walk. This removes the `Cast<JProperty>` enumerator allocation and its interface calls. Iteration order is the same insertion order.
   - Estimated **small, ~1.1×** for this loop (unmeasured).
4. **`Restore`, repeated lookup (hot path, hoisting).**
   - The `"seed"` token is now looked up once instead of twice in the `JObject` dictionary. The same `(string)` conversion is still applied, so char-valued `JValue`s and similar cases behave as before.
   - Estimated **negligible, under 5%** (unmeasured).
5. **`CaptureState`, building the result object (micro).**
   - Uses `JObject.Add` on a fresh object instead of the collection-initialiser indexer. The indexer does a property lookup and raises change notifications first.
   - The result is the same: same tokens, same order, and the same `string → JToken` conversion of `Seed`.
   - Estimated **negligible** (unmeasured).

Considered and left out:
- **Dropping `new uint[4]` in `Restore`.** Without seeing `Stream`, it is unknown whether `Stream` keeps a reference to the array.
- **Creating `new JValue(long)` in `CaptureWords`.** This would change `JValue.Value` from `uint` to `long`. The serialized output would be identical, but code that inspects `.Value` could see a different type.
- **Changing `Capture()`'s return type, or making `Fork` copy states directly without materialising them.** Both need changes in other files. `Fork` could copy `uint[4]` states straight into a new dictionary if `Capture()` currently builds a sorted intermediate.

## Risks

- **Change 1 assumes the element type of `Capture()`'s values is `uint`, as in the JS `Uint32Array`.** If it were a `JToken` type, `new JValue((object)token)` would throw, whereas `CreateFromContent` would reuse the token. A `null` value array is handled explicitly and still produces `[null]`, matching `JArray(object null)`.
- **Changes 2–5:** none. Outputs, exception types, messages and evaluation order are identical.

## Optimised file

```csharp
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class RandomStreams
    {
        public RandomStreams Fork() => new RandomStreams(Seed, Capture());

        internal JObject CaptureWords()
        {
            var result = new JObject();
            foreach (var pair in Capture())
            {
                var words = pair.Value;
                var arr = new JArray();
                if (words == null)
                {
                    // Same as new JArray((object)null): a single null element.
                    arr.Add(null);
                }
                else
                {
                    // Typed iteration; identical tokens to JContainer.CreateFromContent(boxed word).
                    foreach (var w in words) arr.Add(new JValue((object)w));
                }
                result.Add(pair.Key, arr);
            }
            return result;
        }

        public JObject CaptureState()
        {
            var result = new JObject();
            result.Add("seed", (JToken)Seed);
            result.Add("streams", CaptureWords());
            return result;
        }

        public static RandomStreams Restore(JObject rng)
        {
            JToken seed = rng?["seed"];
            if (seed?.Type != JTokenType.String || !(rng["streams"] is JObject saved))
                throw new InvalidDataException("Invalid random streams");
            var result = new RandomStreams((string)seed);
            var streams = result.streams;
            for (JToken token = saved.First; token != null; token = token.Next)
            {
                var pair = (JProperty)token;
                if (!(pair.Value is JArray a) || a.Count != 4)
                    throw new InvalidDataException("Invalid stream " + pair.Name);
                var words = new uint[4];
                for (int i = 0; i < 4; i++)
                {
                    var word = a[i];
                    // Fast path: parsed JSON integers are stored as long.
                    // 0 <= l <= uint.MaxValue is exactly the set the double check accepts for longs.
                    if (word.Type == JTokenType.Integer && word is JValue v && v.Value is long l)
                    {
                        if (l < 0 || l > uint.MaxValue)
                            throw new InvalidDataException("Invalid stream " + pair.Name);
                        words[i] = (uint)l;
                        continue;
                    }
                    // JSON.parse reads both 1 and 1e0 as the same number.
                    double n = word.Type == JTokenType.Integer || word.Type == JTokenType.Float
                        ? (double)word : double.NaN;
                    if (!(n >= 0 && n <= uint.MaxValue && n == (uint)n))
                        throw new InvalidDataException("Invalid stream " + pair.Name);
                    words[i] = (uint)n;
                }
                // Saved words have already been warmed up.
                streams.Add(pair.Name, new Stream(words));
            }
            return result;
        }
    }
}
```