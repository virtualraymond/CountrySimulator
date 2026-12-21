# Victoria 3 art direction and interaction reference

Ledger of Nations · Native Unity UI Toolkit · 19 December 2026

**Use Chrome to decide what the player sees and can do. Use Victoria 3 to decide how it looks.** Preserve the sequence of screens, tabs, filters, actions, values, units, timing and feedback in Ledger. A style pass leaves the simulation, saves, commands, pauses and world view untouched.

Frame the screen richly and keep the working surfaces quiet. The eye should go first to the title, then the important figure or portrait, then the decision.

## Reference shelf

The [complete illustrated guide](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/VICTORIA-3-UI.md) and [portable ZIP](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3-UI-guide.zip) include 238 live captures and three supplied PNGs. Open the [July 1836 state index](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/VICTORIA-3-UI.md#july-1836-state-index) for 92 additional views under `Victoria-3/23-*`, including Registry filters, Maryland buildings, Glassworks, queue controls, Census, Markets, Trade, government, diplomacy and menus. The USA campaign is paused with mods enabled. Ignore mod-specific elements. Pennsylvania Food Security shows hover only. The non-full reserves view cannot distinguish Empty from Partial.

Open the [screenshot atlas](#screenshot-atlas) for the full collection. The screenshots are visual references only. Use Ledger’s original paintings and native controls.

| Reference | What to inspect | Source size |
| --- | --- | --- |
| `victoria-hud.png` | Nation bar, clock, rank, rail, journal, outliner, dock, available space between them | 3838 × 2158 |
| `victoria-buildings.png` | Header, search, five filter rows, production methods, row actions, registry footer | 1116 × 2158 crop |
| `victoria-construction.png` | Compact header, valid states, quantity choices, row buttons and illustrated bottom picker | 3810 × 2158 |
| Population, Overview, scrolled to purchases | Three aligned purchase lists, tabs, active rail selection and census footer. Recorded from the running game below. | 2560 × 1440 observation |

On Raymond’s PC, the reference folder is `%USERPROFILE%\.codex\visualizations\2026\12\20\01a2918a-6a92-7782-933a-ac81c5dca19e`. Files named `week-0.png`, `workforce.png` and `budget.png` there are **Ledger renders**. The three supplied PNGs sit beside the guide. The Victoria-3 subfolder holds the live captures and their previews. The measurements and recipes below work without that folder.

## Negotiation and construction

**Negotiation** uses opposing columns. In the Declaration of Brandon capture, each delegation occupies an outer corner in front of a darkened assembly painting. Each side’s available articles sit on a dark panel beside the central sheet. Align the country flags and duration at the top of the parchment. Keep the offered terms directly under their respective countries, with acceptance and the proposal action below. The parchment should remain the brightest surface. Use Ledger’s own agreements and acceptance logic.

**Construction** starts with the bottom dock. Selecting a category raises the dock above the tray and groups illustrated choices below it. Selecting a type opens a compact cost-and-level panel at left. On the map, pale states recede and the eligible ones turn green. A warm rim singles out the hovered state. In the same paused campaign Ohio is unavailable for cotton, eligible for coal and eligible for textiles. Compare the three tooltips. A blocker calls for a short reason. A valid project shows the projected result, construction and maintenance costs, inputs, outputs, employment and local constraints. Hovering the plus in a row exposes the same decision at the cursor. The examples show the difference between one and five levels. Do not infer an order from hovering.

**Other bottom controls** change what the player can read from the same place. The political lens shows group strength. The diplomatic lens highlights a whole strategic region. Its action tabs change the map colouring and the options along the bottom. The final overlay examples show a separate production control covering part of the diplomacy tray. Leave the controls distinct and test hit areas. These are observations for future UI work. The world renderer is outside this port.

## Page-specific references

Start with the corresponding page. The common title and materials unify the game. The composition, dominant artwork, control shapes and density change by task. When no direct counterpart exists, identify the nearest reference and record that choice. Keep Ledger’s controls and data. Record observations separately from adaptations.

### Politics, observed in the paused game at 2560 × 1440

The title spans the page beneath the national bar from y 96 to 199. Four clipped-corner tabs share a single gold baseline at y 253. The active tab opens into the warm grey body. The same frame encloses four distinct compositions.

- **Overview** has a horizontal band of coloured group shares. A gold rim encloses the governing coalition. Below, two roughly 600-pixel columns hold the ruler and public sentiment. Legitimacy sits above a bright, tall portrait with a translucent caption low on the right. Pair loyalist and radical counts with a brass-rimmed disk and paired green and red tracks. A darker, reddish assembly painting spans the movement area on the right. Blue entries sit over the painting. Election information sits underneath. Keep Ledger’s leaders and election data in their Chrome positions.
- **Government** splits about 60/40. Put a circular portrait beside the ruler’s details and a segmented legitimacy gauge. Wide translucent party strips carry a group emblem on the left, approval below the name, then clout and a leader portrait at the far right. Opposition has a chamber of coloured dots above its members. Ledger uses its one illustrative 100-seat chamber, with counts apportioned by clout. Retain the reform preview and confirmation.
- **Laws** uses three equal gold-edged columns about 790 pixels wide with 22-pixel gutters. A narrow steel heading sits above each column. Each blue card is about 112 pixels tall, with an 80-pixel bronze emblem, quiet group name and bright law title aligned left. Keep counts distinct from the title. Ledger uses its sort controls, effects, alternatives and interest group endorsements. Preserve the distinction between implemented and planned effects.
- **Institutions** starts with a shallow horizontal cost summary. Each institution fills a wide strip with a 40-pixel title bar and level on the right. A large round emblem anchors the left. Behind the effects, an illustration fades into the working surface at both ends. The investment track runs along the right with the current level picked out in gold and unavailable steps darkened. Use the levels and commands supported in Ledger, including the law link when locked.

These observations are text only. No game assets are needed from Victoria 3. The separate Interest Groups and Movements routes in Ledger are accessible from Politics. The observations above cover their overview entries only.

### Market, observed at 2560 × 1440

The panel runs from x 64 to 817. In the title, a rectangular national flag precedes the serif market name. Five dark olive tabs sit above a subdued statistics ribbon. Gold chevrons open warm charcoal sections. A treemap pairs with a separately scrolling keyed legend. A centered search field and category medallions lead into 40-pixel blue rows. Concentrate category colour behind the goods, underline interactive numbers and center the bars. Price premiums are amber and discounts teal. Keep the footer separate from scrolling rows. Use Chrome’s market summary and filters where the controls differ.

### Technology, observed in the paused game

The background is an industrial mural under subtly alternating era bands. Connect nodes with muted brass lines and rounded turns. The dominant feature of a node is its large ringed medallion at the left. Brown, navy and near-black distinguish states. Tiny unlock icons run along the bottom. Keep the Chrome current research, six latest discoveries and innovation banner above three branch tabs. Preserve the right-hand queue and details, with sufficient room for five nodes across at 4K.

### Buildings detail and queue, observed at 2560 × 1440

The panel spans x 60–740. Title y 96–222, expanded filters y 275–605. Type art is about 118 pixels wide. Square 50-pixel method tiles and circular 44-pixel actions have different silhouettes. Expanded state entries run about 155 pixels high. Place status, productivity, levels and actions above the methods. Separate workforce and cash with teal and bronze tracks. The queue starts with a square construction-sector tile and teal capacity band. Show the project name inside its progress bar. Use numbered rows about 47 pixels high and circular ordering controls. Retain only actions implemented by Ledger.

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
| Action surface | `#374051`, `#343C4C`, `#283647` | Blue painted wood on buttons and purchase rows. Keep the edge darker than the face. |
| Aged brass | `#7C6535` → `#D5C891` | Shadow and glint. Catch the light on a small part of the rim. |
| Porcelain ornament | `#838DA4` over pale warm ivory | Sparse blue leafwork on the title surround. Leave the title field clear. |
| Main and secondary text | `#F5EDD1`, `#CAC1AB` | Warm ivory for names and amounts. Muted stone for units, context and inactive labels. |
| Economic result | `#90D672`, `#FF7F6C`, `#D7B664` | Green for benefit, red for harm, amber for caution. Pair colour with a sign, icon or explicit word. |
| Price versus normal | `#FFA56D`, `#80CBD7` | Orange plus for dearer, teal minus for cheaper. A price movement alone does not establish who benefits. |

### Documented art direction

[Paradox, Victoria 3 Dev Diary #30 — User Interface Overview](https://store.steampowered.com/news/posts/?enddate=1642698202&feed=steam_community_announcements) describes wood grain on buttons to suggest age. The original design used different emerald shades for navigation and action buttons, with a thin gold edge on actions. Panels combined faded fabric, decorative patterns and touches of gold. The richest detail belongs on frames, borders and headers so information stays legible.

### Buildings materials — visual interpretation

These are working interpretations of the Buildings directory and expanded rows in the screenshot atlas. Paradox did not identify these specific finishes in the diary. In particular, the painted buttons read as blue in these captures.

| Surface | Treatment for original artwork |
| --- | --- |
| Buttons and sort bars | Use fine blue painted wood grain on buttons. Give sort bars darker stained wood with a narrow bronze edge. |
| Building names | Lay a faded burgundy textile strip under each name, with a fine gold rule and subdued weave. |
| Search and filters | Recess the search field into dark leather. Set filter controls against near-black velvet with a soft nap. |
| Glyphs and round actions | Emboss polished brass and gold symbols. Seat each round painted wood button inside a brass ring with a narrow contact shadow. |
| Production methods | Recess each square slot in dark bronze. Shade the inner upper edge and catch a little light on the lower lip. |
| Frames and ornament | Let the gold frame tarnish in the recesses. Reserve porcelain insets and gilded ornaments for the header and corners. |
| Lettering | Set live ivory text over a short dark shadow. Keep the texture quiet behind small type. |

Keep saturation restrained. Distinguish directional wood grain, woven fabric and polished metal by how they catch light. Raised edges take an upper highlight and a lower shadow. Use small contact shadows where layers meet. Keep backgrounds, frames, ornaments, button bases, state treatments, glyphs and live text independent so each can scale or change without flattening the others.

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

## Screenshot atlas

This embedded selection contains 94 live captures at 2560 × 1440 and three supplied PNGs. Select a preview for the full image. The Ledger section is omitted by request. Some captures include game mods, tooltips or desktop notifications. Use only the game panel under study.

[Negotiation](#negotiation) · [Construction and state hover](#construction-and-state-hover) · [Political lens](#political-lens) · [Diplomatic lens](#diplomatic-lens) · [Campaign frame](#campaign-frame) · [Politics](#politics) · [Budget](#budget) · [Buildings](#buildings) · [Market](#market) · [Military](#military) · [Power blocs](#power-blocs) · [Diplomacy](#diplomacy) · [Technology](#technology) · [Society](#society) · [Population](#population) · [Journal](#journal) · [Companies](#companies)

### Supplied references

- [HUD](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/victoria-hud.png)
- [BUILDINGS](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/victoria-buildings.png)
- [CONSTRUCTION](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/victoria-construction.png)

### Negotiation

Treaty sheet and mirrored article lists.

**Declaration of Brandon**

[![Declaration of Brandon](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/17-negotiation.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/17-negotiation.jpg)


### Construction and state hover

Compare Ohio across three projects, then compare the same project across states.

**Before opening the dock**

[![Before opening the dock](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-dock-start.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-dock-start.jpg)

**Development tray**

[![Development tray](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-dock-construction.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-dock-construction.jpg)

**Development naval administration**

[![Development naval administration](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-development-naval-administration.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-development-naval-administration.jpg)

**Construction map**

[![Construction map](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-construction-map.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-construction-map.jpg)

**State hover new york**

[![State hover new york](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-state-hover-new-york.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-state-hover-new-york.jpg)

**State hover ohio**

[![State hover ohio](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-state-hover-ohio.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-state-hover-ohio.jpg)

**State hover foreign**

[![State hover foreign](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-state-hover-foreign.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-state-hover-foreign.jpg)

**State list hover**

[![State list hover](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-state-list-hover.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-state-list-hover.jpg)

**Dock agriculture**

[![Dock agriculture](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-dock-agriculture.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-dock-agriculture.jpg)

**Agriculture cotton**

[![Agriculture cotton](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-agriculture-cotton.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-agriculture-cotton.jpg)

**Cotton map**

[![Cotton map](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-cotton-map.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-cotton-map.jpg)

**North Carolina cotton, eligible**

[![North Carolina cotton, eligible](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-cotton-eligible.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-cotton-eligible.jpg)

**Ohio cotton, blocked**

[![Ohio cotton, blocked](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-cotton-ineligible.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-cotton-ineligible.jpg)

**Dock resources**

[![Dock resources](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-dock-resources.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-dock-resources.jpg)

**Resources coal**

[![Resources coal](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-resources-coal.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-resources-coal.jpg)

**Coal map**

[![Coal map](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-coal-map.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-coal-map.jpg)

**Coal one level**

[![Coal one level](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-coal-one-level.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-coal-one-level.jpg)

**Ohio coal, one level**

[![Ohio coal, one level](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-coal-ohio.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-coal-ohio.jpg)

**Coal five levels**

[![Coal five levels](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-coal-five-levels.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-coal-five-levels.jpg)

**Ohio coal, five levels**

[![Ohio coal, five levels](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-coal-ohio-five.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-coal-ohio-five.jpg)

**Dock urban**

[![Dock urban](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-dock-urban.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-dock-urban.jpg)

**Urban textiles**

[![Urban textiles](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-urban-textiles.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-urban-textiles.jpg)

**Ohio textiles, eligible**

[![Ohio textiles, eligible](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/14-textiles-ohio.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/14-textiles-ohio.jpg)


### Political lens

Decrees, state actions and political strength by group.

**Dock politics**

[![Dock politics](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/15-dock-politics.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/15-dock-politics.jpg)

**Politics actions**

[![Politics actions](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/15-politics-actions.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/15-politics-actions.jpg)

**Politics decrees state**

[![Politics decrees state](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/15-politics-decrees-state.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/15-politics-decrees-state.jpg)

**Politics state hover**

[![Politics state hover](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/15-politics-state-hover.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/15-politics-state-hover.jpg)


### Diplomatic lens

Regional boundaries, demands and action trays. The overlapping production control is a separate overlay.

**Diplomacy actions**

[![Diplomacy actions](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/16-diplomacy-actions.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/16-diplomacy-actions.jpg)

**Overlord actions without tooltip**

[![Overlord actions without tooltip](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/16-diplomacy-clear.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/16-diplomacy-clear.jpg)

**Overlord actions**

[![Overlord actions](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/16-diplomacy-declared.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/16-diplomacy-declared.jpg)

**Diplomacy demands**

[![Diplomacy demands](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/16-diplomacy-demands.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/16-diplomacy-demands.jpg)

**Toolbar overlap**

[![Toolbar overlap](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/16-diplomacy-last.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/16-diplomacy-last.jpg)

**Diplomacy region hover**

[![Diplomacy region hover](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/16-diplomacy-region-hover.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/16-diplomacy-region-hover.jpg)

**Overlapping production tooltip**

[![Overlapping production tooltip](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/16-diplomacy-toolbar-hover.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/16-diplomacy-toolbar-hover.jpg)

**Dock diplomacy**

[![Dock diplomacy](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/16-dock-diplomacy.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/16-dock-diplomacy.jpg)


### Campaign frame

National indicators, clock, rail and outliner.

**Paused campaign**

[![Paused campaign](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/00-world.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/00-world.jpg)


### Politics

Overview, government, laws and their detail states, and institutions.

**Politics government**

[![Politics government](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/01-politics-government.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/01-politics-government.jpg)

**Politics institutions**

[![Politics institutions](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/01-politics-institutions.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/01-politics-institutions.jpg)

**Politics law detail**

[![Politics law detail](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/01-politics-law-detail.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/01-politics-law-detail.jpg)

**Politics law options**

[![Politics law options](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/01-politics-law-options.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/01-politics-law-options.jpg)

**Politics laws**

[![Politics laws](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/01-politics-laws.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/01-politics-laws.jpg)

**Politics overview**

[![Politics overview](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/01-politics-overview.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/01-politics-overview.jpg)


### Budget

Balance, state accounts, reserves and capital.

**Budget assets**

[![Budget assets](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/02-budget-assets.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/02-budget-assets.jpg)

**Budget capital**

[![Budget capital](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/02-budget-capital.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/02-budget-capital.jpg)

**Budget overview**

[![Budget overview](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/02-budget-overview.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/02-budget-overview.jpg)

**Budget states**

[![Budget states](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/02-budget-states.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/02-budget-states.jpg)


### Buildings

Directory, expanded type, registry, national queue, foreign queue and shipbuilding.

**Buildings directory**

[![Buildings directory](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/03-buildings-directory.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/03-buildings-directory.jpg)

**Buildings expanded**

[![Buildings expanded](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/03-buildings-expanded.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/03-buildings-expanded.jpg)

**Buildings foreign**

[![Buildings foreign](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/03-buildings-foreign.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/03-buildings-foreign.jpg)

**Buildings queue**

[![Buildings queue](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/03-buildings-queue.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/03-buildings-queue.jpg)

**Buildings registry**

[![Buildings registry](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/03-buildings-registry.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/03-buildings-registry.jpg)

**Buildings ships**

[![Buildings ships](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/03-buildings-ships.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/03-buildings-ships.jpg)


### Market

Goods and trade summaries, straits, food, membership and world trade.

**Market food security**

[![Market food security](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/04-market-food-security.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/04-market-food-security.jpg)

**Market goods**

[![Market goods](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/04-market-goods.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/04-market-goods.jpg)

**Market members**

[![Market members](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/04-market-members.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/04-market-members.jpg)

**Market participants**

[![Market participants](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/04-market-participants.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/04-market-participants.jpg)

**Straits**

[![Straits](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/04-market-straits.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/04-market-straits.jpg)

**Market trade**

[![Market trade](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/04-market-trade.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/04-market-trade.jpg)

**Market world**

[![Market world](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/04-market-world.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/04-market-world.jpg)


### Military

Army and navy cards and the illustrated mobilization panel.

**Military army**

[![Military army](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/05-military-army.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/05-military-army.jpg)

**Military mobilization**

[![Military mobilization](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/05-military-mobilization.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/05-military-mobilization.jpg)

**Military navy**

[![Military navy](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/05-military-navy.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/05-military-navy.jpg)


### Power blocs

Bloc list, leaders, members and modifiers.

**Power bloc detail**

[![Power bloc detail](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/06-power-bloc-detail.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/06-power-bloc-detail.jpg)

**Power bloc members**

[![Power bloc members](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/06-power-bloc-members.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/06-power-bloc-members.jpg)

**Power bloc modifiers**

[![Power bloc modifiers](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/06-power-bloc-modifiers.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/06-power-bloc-modifiers.jpg)

**Power blocs**

[![Power blocs](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/06-power-blocs.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/06-power-blocs.jpg)


### Diplomacy

Subjects, country browser and individual country views.

**Diplomacy countries**

[![Diplomacy countries](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/07-diplomacy-countries.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/07-diplomacy-countries.jpg)

**Diplomacy country domestic**

[![Diplomacy country domestic](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/07-diplomacy-country-domestic.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/07-diplomacy-country-domestic.jpg)

**Diplomacy country interactions**

[![Diplomacy country interactions](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/07-diplomacy-country-interactions.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/07-diplomacy-country-interactions.jpg)

**Diplomacy country relations**

[![Diplomacy country relations](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/07-diplomacy-country-relations.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/07-diplomacy-country-relations.jpg)

**Diplomacy country**

[![Diplomacy country](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/07-diplomacy-country.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/07-diplomacy-country.jpg)

**Diplomacy nation formation**

[![Diplomacy nation formation](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/07-diplomacy-nation-formation.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/07-diplomacy-nation-formation.jpg)

**Diplomacy overview**

[![Diplomacy overview](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/07-diplomacy-overview.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/07-diplomacy-overview.jpg)

**Release subject**

[![Release subject](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/07-diplomacy-release-subject.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/07-diplomacy-release-subject.jpg)

**Diplomacy subjects**

[![Diplomacy subjects](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/07-diplomacy-subjects.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/07-diplomacy-subjects.jpg)


### Technology

Compare the three trees and their backgrounds.

**Technology military**

[![Technology military](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/08-technology-military.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/08-technology-military.jpg)

**Technology production**

[![Technology production](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/08-technology-production.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/08-technology-production.jpg)

**Technology society**

[![Technology society](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/08-technology-society.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/08-technology-society.jpg)


### Society

Status distributions, culture, religion and class breakdowns.

**Society classes**

[![Society classes](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/09-society-classes.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/09-society-classes.jpg)

**Society cultures**

[![Society cultures](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/09-society-cultures.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/09-society-cultures.jpg)

**Society overview**

[![Society overview](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/09-society-overview.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/09-society-overview.jpg)

**Society religion**

[![Society religion](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/09-society-religion.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/09-society-religion.jpg)


### Population

Overview and purchases, charts, detailed rows, national characters and census.

**Population census**

[![Population census](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/10-population-census.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/10-population-census.jpg)

**Population charts**

[![Population charts](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/10-population-charts.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/10-population-charts.jpg)

**Population detailed list**

[![Population detailed list](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/10-population-detailed-list.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/10-population-detailed-list.jpg)

**Population expanded**

[![Population expanded](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/10-population-expanded.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/10-population-expanded.jpg)

**Population national characters**

[![Population national characters](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/10-population-national-characters.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/10-population-national-characters.jpg)

**Population overview**

[![Population overview](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/10-population-overview.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/10-population-overview.jpg)


### Journal

Illustrated entries, decisions and nation formation.

**Journal decisions**

[![Journal decisions](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/11-journal-decisions.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/11-journal-decisions.jpg)

**Journal entries**

[![Journal entries](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/11-journal-entries.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/11-journal-entries.jpg)

**Journal nation formation**

[![Journal nation formation](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/11-journal-nation-formation.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/11-journal-nation-formation.jpg)


### Companies

National company card and global comparison.

**Companies global**

[![Companies global](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/12-companies-global.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/12-companies-global.jpg)

**Companies national**

[![Companies national](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/preview/12-companies-national.jpg)](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/12-companies-national.jpg)
