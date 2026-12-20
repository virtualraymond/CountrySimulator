# Victoria 3 art direction and interaction reference

Ledger of Nations · Native Unity UI Toolkit · 19 December 2026

**Use Chrome to decide what the player sees and can do. Use Victoria 3 to decide how it looks.** Preserve the sequence of screens, tabs, filters, actions, values, units, timing and feedback in Ledger. A style pass leaves the simulation, saves, commands, pauses and world view untouched.

Frame the screen richly and keep the working surfaces quiet. The eye should go first to the title, then the important figure or portrait, then the decision.

## Reference shelf

These PNGs are visual references only. Use Ledger’s original paintings and native controls.

| Reference | What to inspect | Source size |
| --- | --- | --- |
| `victoria-hud.png` | Nation bar, clock, rank, rail, journal, outliner, dock, available space between them | 3838 × 2158 |
| `victoria-buildings.png` | Header, search, five filter rows, production methods, row actions, registry footer | 1116 × 2158 crop |
| `victoria-construction.png` | Compact header, valid states, quantity choices, row buttons and illustrated bottom picker | 3810 × 2158 |
| Population, Overview, scrolled to purchases | Three aligned purchase lists, tabs, active rail selection and census footer. Recorded from the running game below. | 2560 × 1440 observation |

On Raymond’s PC, the reference folder is `%USERPROFILE%\.codex\visualizations\2026\12\20\01a2918a-6a92-7782-933a-ac81c5dca19e`. Files named `week-0.png`, `workforce.png` and `budget.png` there are **Ledger renders**. Only files prefixed `victoria-` are supplied game references. The measurements and recipes below work without that folder.

## Page-specific references

Start with the corresponding page. The common title and materials unify the game. The composition, dominant artwork, control shapes and density change by task. When no direct counterpart exists, identify the nearest reference and record that choice. Keep Ledger’s controls and data. Record observations separately from adaptations.

### Politics, observed in the paused game at 2560 × 1440

The title spans the page beneath the national bar from y 96 to 199. Four clipped-corner tabs share a single gold baseline at y 253. The active tab opens into the warm grey body. The same frame encloses four distinct compositions.

- **Overview** has a horizontal band of coloured group shares. A gold rim encloses the governing coalition. Below, two roughly 600-pixel columns hold the ruler and public sentiment. Legitimacy sits above a bright, tall portrait with a translucent caption low on the right. Pair loyalist and radical counts with a brass-rimmed disk and paired green and red tracks. A darker, reddish assembly painting spans the movement area on the right. Blue entries sit over the painting. Election information sits underneath. Keep Ledger’s leaders and election data in their Chrome positions.
- **Government** splits about 60/40. Put a circular portrait beside the ruler’s details and a segmented legitimacy gauge. Wide translucent party strips carry a group emblem on the left, approval below the name, then clout and a leader portrait at the far right. Opposition has a chamber of coloured dots above its members. Ledger uses its one illustrative 100-seat chamber, with counts apportioned by clout. Retain the reform preview and confirmation.
- **Laws** uses three equal gold-edged columns about 790 pixels wide with 22-pixel gutters. A narrow steel heading sits above each column. Each blue card is about 112 pixels tall, with an 80-pixel bronze emblem, quiet group name and bright law title aligned left. Keep counts distinct from the title. Ledger uses its sort controls, effects, alternatives and interest group endorsements. Preserve the distinction between implemented and planned effects.
- **Institutions** starts with a shallow horizontal cost summary. Each institution fills a wide strip with a 40-pixel title bar and level on the right. A large round emblem anchors the left. Behind the effects, an illustration fades into the working surface at both ends. The investment track runs along the right with the current level picked out in gold and unavailable steps darkened. Use the levels and commands supported in Ledger, including the law link when locked.

These observations are text only. No game assets are needed from Victoria 3. The separate Interest Groups and Movements routes in Ledger are accessible from Politics. The observations above cover their overview entries only.

## Proportions at 4K

Approximate physical pixels. Divide by 2.667 on a 1440 × 810 canvas at 4K. Preserve Chrome dimensions when they differ. Ledger’s 440-unit panel spans about 1173 physical pixels.

| Element | Reference measurement | Design cue |
| --- | --- | --- |
| Nation bar | About 1250 wide × 145 high, flag about 200 wide | Large primary figures over tiny inset gauges. A quieter second line carries secondary figures. The bar tapers into the frame. |
| Date and clock | About 760 wide × 145 high | Month and date above the day track. Time controls form a brass instrument at the right. Keep Ledger’s week and day visible. |
| Left rail | 90–100 wide, circular controls about 76–84 across | Rank hangs below the flag. Closely spaced controls sit in a continuous metal spine. The selected rim catches the light. |
| Main side panel | About 1010 wide, 26–27% of the screen | Outer edge meets the rail. Header and footer frame a single vertically scrolling body. |
| Outliner | About 620 wide, 16% of the screen | Narrow section headers, right-aligned counts and pins, dense expandable entries. Give alerts their own visible grouping. |
| Buildings title | About 185 high for title and subtitle | Large centered title, smaller actionable construction count, round back and close buttons about 94 across. |
| Construction title | About 80 high | A subordinate step uses a short blue band and fine gold rules. The chosen building and cost carry the emphasis. |
| Building row | About 180 high, artwork about 170 square | Illustration occupies roughly one sixth of the panel. Name and productivity share the upper line. Methods and actions share the lower line. |
| Construction picker | Bottom 360 high, cards about 168 × 207 | Category tabs above a centered row of illustrated cards. Keep the selected type, availability and cost visible together. |

## Light, material and colour

Light comes from above and slightly left. Put a short, bright reflection along the top of raised metal, a warm midtone on the face and a thin dark return below it. Reverse the order on wells, tracks and recessed fields. At 4K, a one- or two-physical-pixel highlight is enough. Reserve thicker ornament for the perimeter.

First seven rows sampled from Buildings in sRGB. Use as gradient anchors. Remaining rows are proposed Ledger colours.

| Role | Colours | Application |
| --- | --- | --- |
| Blue title enamel | `#43576B` → `#394C5A` → `#24303B` | Lit top, subdued center, deep lower lip. Fine horizontal brushing with gentle corner shading. |
| Working surface | `#33302A` → `#24231F` | Warm charcoal with subtle grain. Let long lists recede behind the figures. |
| Recess | `#21201B` | Search fields, empty progress tracks and inset control groups. |
| Section strip | `#403D39`, `#3B3734` | Quiet smoky brown across names and fold headers. Separate with a hairline. |
| Action surface | `#374051`, `#343C4C`, `#283647` | Blue steel on buttons and purchase rows. Keep the edge darker than the face. |
| Aged brass | `#7C6535` → `#D5C891` | Shadow and glint. Catch the light on a small part of the rim. |
| Porcelain ornament | `#838DA4` over pale warm ivory | Sparse blue leafwork on the title surround. Leave the title field clear. |
| Main and secondary text | `#F5EDD1`, `#CAC1AB` | Warm ivory for names and amounts. Muted stone for units, context and inactive labels. |
| Economic result | `#90D672`, `#FF7F6C`, `#D7B664` | Green for benefit, red for harm, amber for caution. Pair colour with a sign, icon or explicit word. |
| Price versus normal | `#FFA56D`, `#80CBD7` | Orange plus for dearer, teal minus for cheaper. A price movement alone does not establish who benefits. |

## Lettering and decoration

- Use tall serif small capitals with a prominent initial, restrained spacing and a dark offset shadow. The exact Victoria face is unverified. Ledger approximates it with Baskerville Old Face and Georgia fallback.
- Try 22–26 logical units for major titles, 15–18 for headings, 13–15 for body and 12–13 for secondary figures at 1440 wide. Align amounts right. Keep signs, decimals and units together.
- Surround the title with swept corners, blue and ivory insets, a centered crest and paired brass curves. Use gold back and close symbols on dark enamel. Decoration ignores pointer input.
- Give each building a sunlit painted tile, a product in front and a level in a free corner. Check silhouettes at 16 logical pixels. Use distinct pigments and polished gold filter symbols.
- Avoid framing every number or repeating a bright gradient down a long list. The selected action deserves the strongest glint.

## Screen recipes

### Population and Workforce

At 2560 wide the live panel spanned x=60–740. The header occupied y=96–222, tabs y=225–275. Three columns continued to a broad Census Data footer with a slim teal scrollbar. The active tab joined the body.

Keep Chrome’s six metrics, tabs and three side-by-side strata. Tint each column subtly. Frame each portrait above a shaded living-standard caption. Align income, taxes, needs, excess and the first purchase even when tax counts differ.

Within a purchase row place the painted good on the left, the signed price difference beside it and the ivory share of income against the right edge. The reference rows are about 45 physical pixels high at 1440p. Use blue-black insets, fine highlights and narrow dark gaps. **Check after one settled week.** Opening-week purchases can be unavailable. A missing observation is different from a measured zero.

Workforce leads with unemployment, three measures, tabs, a state picker and sorting. Use profession medallions. Make wages and living standards separate links inside expanding rows.

### Buildings and construction

Use a large title, search well, foldable filters, bulk actions, sorting strip, illustrated rows and registry footer. Light the selected filter’s inner rim. Dim locked choices without losing their silhouettes.

Separate square method plates from round actions. Put counts in corners and the main action last. In Construction emphasize building and cost. Keep state, workforce, upkeep and plus on one line. Pair eligible green washes with checks or crosses.

### Budget, Politics and Technology

Budget leads with the weekly balance. Keep Overview, States, Assets and Capital in Chrome order. Separate revenue and expenses with blue title strips. Align each tax name and rate, recessed selector and weekly amount. Distinguish the five positions by metal and stack height. Give the current one a bright rim and leave unavailable positions visible. Exact values belong with the expanded control.

Keep Politics, Technology and the Registry full width. Pair the ruler portrait with legitimacy and the power balance. Preserve research branches and shared icon families.

### Clock, navigation and outliner

The clock combines a red fan, engraved numerals, brass rims, ticks and a needle. Keep day progress, pause and step distinct. Give the active rail button a lit rim and shape cue. Outliner sections use restrained bands, aligned counts and painted goods with signed prices.

## Acceptance checks for another session

1. Compare the same country, date, state and expanded row in Chrome and Unity. Check values, units, sorting, controls and destinations.
2. Review the full 4K image, then a 1:1 crop for clipping, text edges, seams and disabled states.
3. Test long names, negative balances, locks, folds, scrolling, keyboard focus, tooltips and clicks through decoration.
4. Compare all three strata after settlement. Opening, sorting and expanding leave the simulation unchanged.
5. Use native UI Toolkit for rendering. Keep the supplied references outside runtime assets. The standing Ledger design topics on AI and UI and terminology govern game-specific behavior and names.
