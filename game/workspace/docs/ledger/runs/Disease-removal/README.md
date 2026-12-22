# Disease removal and legacy saves

The Unity population model no longer runs outbreaks or quarantines ports. The former disease death column stays in the save layout because moving the following columns would corrupt migration totals. Older saves drop the retired fields, switches, alerts and orders on import. Ordinary mortality, housing and smoke effects on living standards remain. The [population rules](../../design/population-migration.md#health) describe the intended behavior.

## Reuse

- Change — The [Codex test skill](../../../../.agents/skills/ledger-test/SKILL.md) and [Claude test skill](../../../../.claude/skills/ledger-test/SKILL.md) point to a focused native save check. Use it when changing population columns, old commands or the midweek order boundary.
- Verification — The Aurelith fixture in `Unity/SaveReaderChecks/check.mjs` puts quarantine actions on both sides of the boundary, between which a tax and a construction order remain. The migrated save matched its clean control, retained the two orders with an opening count of one and matched again after a second import. The independent reference test in `tests/saves.test.js` checks the same boundary with stockpile orders. The city checks matched all 16 fixtures. Weekly population checks matched 43,064 Earth and 3,360 Aurelith groups.
- Limits — The focused check uses a constructed save. It does not demonstrate player UI behavior or long-term demographic balance. The broader reference comparisons already differed on the retired household field `fE` and the old hunger explanation on unchanged master. The focused test leaves those comparisons intact. Omit incomplete runs and reject a missing Aurelith catalog entry.
- Maintenance — The [native test map](../../map/code-tools-tests.md#unity) records both checks. CityChecks now selects Aurelith by ID because Earth appears first. Update the monthly stride of nine and the annual and flow strides of eight together with the loader and both fixtures if the schema changes.

## Reproduce

From the private game folder, follow [scheduling](../../SETUP.md#shared-schedule). Use Node 24, .NET 8 and an empty temporary output folder. The fixture builds the opening locally without accessing player saves. Stop on a nonzero exit. The focused native check prints `aurelith interim retiredDisease reimport` after all comparisons pass.

```powershell
$content = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
node Unity/Tools/content.mjs $content --simulation-only --interface-check
dotnet build Unity/SaveReaderChecks -c Release
node Unity/SaveReaderChecks/check.mjs $content --retired-disease
node --test --test-name-pattern "older saves discard disease data" tests/saves.test.js
node Unity/CityChecks/check.mjs $content
node Unity/WeeklyPopChecks/check.mjs $content
```
