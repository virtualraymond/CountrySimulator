# Phase 10 research notes: building equilibrium and employment (16 Dec 2026)

Owner decisions (Raymond, 16 Dec 2026, in the design bible):
1. Low prices from oversupply are fine. The economy is judged by **building equilibrium**: a problem is only when profitable buildings do not expand or unprofitable buildings expand. The warm-up's success test becomes that (plus sane unemployment and finance), NOT a price index near base.
2. **Per-building wages, Victoria 3 style, to avoid oscillation.** People gain or lose standard of living gradually and change their buying basket as they do.
3. **Per-building cash reserves**, filled from a share of profit up to a cap, drawn on when losing money.
4. **The jobless fall back to family plots** in rural states.

Reference behaviour (read from the installed game's defines, read-only; mechanics only, do not copy names or text; choose our own numbers where sensible and say why):

**Wages per building**
- No wage change in a building's first ~2 weeks; any wage moves at most ~10% a week; changes have a cooldown of some weeks between them.
- Lower wages when the profit margin is ≤ ~10% (and the workers' wealth is comfortably above their target, ~1.2× it).
- Raise wages when margin ≥ ~20% and either workers are poor vs target (≤ ~0.9×) or the building cannot fill jobs (only while employment < ~50%, so full buildings do not poach).
- Wage target is about 2/3 of the pop's expected standard of living. Highly productive buildings (vs the average of the same type) pay more, capped.
- Absolute minimum wage floor.

**Hiring**
- Hire only if margin ≥ ~15% (or reserves > ~75% full and employment < 50%) and hiring would not push yearly earnings per worker below a small floor.
- Weekly hiring is a share of full staffing, between ~1% and ~10%; the range adapts by ±1% a week depending on whether hiring succeeds; a failed hire waits ~4 weeks unless wages were raised.
- A worker changes job only for at least ~10% more wage.
- Small buildings (< ~10 workers) always try to hire.

**Lay-offs**
- Prefer lay-offs over wage cuts when workers are already poor (≤ ~0.66× target wealth): cut employment by ~5% of current per step; no hiring for ~4 weeks after.
- Empty levels: a building missing ≥ 1 level and ≥ 10% of its levels' staff for a while shrinks (auto-downsize).

**Cash reserves**
- Owners deposit 25–50% of weekly profit into reserves (more when return is high); the rest is paid out as dividends. Time to fill: ~26 weeks at high return (≥25%), ~52 at medium (15%), ~78 at low (≤5%), interpolated.
- When margin ≤ ~10%, the building draws on reserves to cover the shortfall.
- Above ~50% reserves, a losing building does not cut costs yet (it rides out a dip).
- Total building reserves count toward the nation's credit limit.

**Standard of living and baskets**
- Wealth moves in many small levels. A pop climbs a level when its income covers ~1.02× the next level's basket cost; it holds while it can still afford ~0.98× its current basket; otherwise it drops. Climbing is faster (~0.2 × the gap) than falling (~0.1 × the gap), with falling sped up ×5 when deeply in deficit.
- The basket is set by the wealth level, so spending moves gradually, not in jumps.

**Subsistence / plots**
- Subsistence work absorbs those without other jobs; its output counts toward the normal wage that market buildings compare against; subsistence buildings use much looser profit bands (raise at 70% margin, lower at 50%).

**Investment / equilibrium**
- Private construction is funded by an investment pool from owners' dividends and picks by expected return; low-productivity buildings stop being built and their empty levels shrink.
- Long-run equilibrium (Generalist Gaming's V3 equilibrium sheet): prices settle where the return per unit of construction is about equal across building types; e.g. wood ends ~34% below base, steel ~46% above. That is the target shape, not prices at base.

What we have today (v2, commit 78acc87): investment by expected profit vs hurdle (loan rate + 2–4 points) — keep; one national going wage per state × profession moving at most 1% a month toward a 0.75 wage share (core/labour/market.js) — replace; owners' pool covers all building losses — replace with per-building reserves; idle capacity decays 0.4% a month — keep; plots run at full output; four need levels per profession in core/households.js — make gradual.
