# Famine removal

Raymond approved retirement of the separate famine system. [Population design](../../design/population-migration.md#food-and-famine) owns the rule. The former thresholds were 40% and 20% of staples for households, 35% and 15% of people for states and 10% national exposure for an annual penalty. Ordinary purchases, subsistence, scarcity, prices and living standards still affect households. No replacement penalty or balancing adjustment was added.

## Delivery and verification

The native change reached master in f2cdb9495893a1a1f9626aa1741e5dfb64350c71. NativeWorld and SaveReader discard obsolete campaign fields while preserving packed positions. Two import rounds preserved unrelated alerts, scores, political windows and population. Vital checks covered 0%, 19%, 20%, 39%, 40% and 100% staple coverage at fixed living standards. Review of clout calculations uncovered a separate political participation multiplier during implementation. Trade comparisons account for the historical zero-weight reason in both events and AI history.

The integration suite reported 1,577 checks with six known failures. The overseas flood fixture and the separate industry report stateConstruction mismatch reproduced on unchanged source. Earlier development checks used a disposable USA campaign. One HUD control route advanced time and was discarded. The added living standards legend route and formal UI signoff were not verified.

## Matched Earth results

Compared 6f78bf64d8771f9620531a25c9e3b6e099e8522c with the simulation at 861054ec6735020e8e828e431717a9d9e1b71773. Both files contain 104 consecutive settled weeks. The same opening produced two declarations, one recovery, 100 declared state-weeks, two alerts in week six and one logged annual penalty on the baseline. All five candidate columns stayed zero. The older preliminary sample without the clout fix is excluded.

| Week 104 | Original | Candidate |
| --- | ---: | ---: |
| Population units | 1,214,993.53 | 1,214,950.87 |
| Living standards | 7.7537 | 7.7302 |
| Staple fill | 97.7142% | 97.7229% |
| Radical share | 9.6898% | 9.7023% |

Small differences in this opening do not establish long-term balance. The no-order run measures game outcomes only. No timing claim is made.

## Reuse

- Change — Compare two native simulations from one opening with the same driver. Use the migration probe to test old emergency flags, alert cleanup, mixed annual marks, unrelated political windows and a second load.
- Verification — Compare [baseline](reference.csv) and [candidate](candidate.csv) with the independent completeness check below. The saved pair passed and a truncated copy was rejected. Reject interrupted runs before interpreting differences.
- Limits — One Earth seed, 104 weeks without orders. Population is the sum of native population units. Living standards, staple fill and radical share are weighted by household heads. State and annual mark counts are snapshots and can repeat across weeks. Entries and recoveries count events. Old saves retain demographic history. Where an old save lacks provenance, matching relief and land expiry times identify the joint window and the tariff expiry protects coincident bread-riot relief. Only logged famine points can be identified for subtraction.
- Maintenance — [Performance index](../../reference/performance.md) and both test guides ([Codex](../../../../.agents/skills/ledger-test/SKILL.md), [Claude](../../../../.claude/skills/ledger-test/SKILL.md)) route here. Keep the NativeChecks driver, save importer and native content filters together. Historical browser fixtures retain the old data for comparison.

### Reproduce

From the game directory in a private checkout, follow [scheduling](../../SETUP.md) before each launch. Use a new temporary folder and a separate baseline export. The comparison uses the candidate driver in both builds. Only the candidate runs the migration assertions. Stop on any command failure. This procedure writes no campaign slots.

```powershell
$run = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
$content = "$run/content"
$dir = "$run/input"
New-Item -ItemType Directory $dir,"$run/base" -Force
git archive -o "$run/base.zip" 6f78bf64d8771f9620531a25c9e3b6e099e8522c -- Unity/Assets/Simulation Unity/NativeChecks
tar -xf "$run/base.zip" -C "$run/base"
Copy-Item Unity/NativeChecks/Program.cs "$run/base/Unity/NativeChecks/Program.cs"
node Unity/Tools/content.mjs $content --simulation-only --interface-check
python -c "import gzip,shutil,sys;shutil.copyfileobj(gzip.open(sys.argv[1]+'/earth1836.opening.gz'),open(sys.argv[2]+'/opening.json','wb'))" $content $dir
dotnet build Unity/NativeChecks -c Release
dotnet build "$run/base/Unity/NativeChecks" -c Release
$dll = 'Unity/NativeChecks/bin/Release/net8.0/NativeChecks.dll'
dotnet $dll $dir $content earth1836 --food-migration
dotnet $dll $dir $content earth1836 --food-balance 104 | Set-Content -Encoding ascii "$run/candidate.csv"
dotnet "$run/base/$dll" $dir $content earth1836 --food-balance 104 | Set-Content -Encoding ascii "$run/reference.csv"
```

Expect Earth 05fb044297f1738b, 130 nations and 769 states. Run this Python check in the folder containing both CSVs.

```python
import csv, math
from pathlib import Path
def read(name):
    with Path(name).open(encoding="utf-8-sig") as f:
        rows = list(csv.reader(f))
    assert rows.pop(0) == "week population living staples radicals states alerts entries recoveries marks".split()
    assert len(rows) == 104
    for week, row in enumerate(rows, 1):
        assert len(row) == 10 and int(row[0]) == week
        assert all(math.isfinite(float(cell)) for cell in row)
    return [list(map(float, row)) for row in rows]
old, new = read("reference.csv"), read("candidate.csv")
assert any(r[5] for r in old)
assert all(x == 0 for r in new for x in r[5:])
for rows in (old, new):
    print(rows[-1], sum(r[5] for r in rows), max(r[9] for r in rows))
```
