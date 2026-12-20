// Adapt only the packaged runtime. Fail at content generation if the browser
// moves a call site, instead of silently falling back to duplicate computation.
export function injectInventory(source) {
  function replace(before,after) {
    if (source.indexOf(before)<0 || source.indexOf(before)!==source.lastIndexOf(before))
      throw Error('Inventory adapter expected exactly one '+before);
    source=source.replace(before,()=>after);
  }
  replace('const ownOut = ownOutput(world, tables);','const ownOut = ctx.inventory?.own ?? ownOutput(world, tables);');
  replace('const shelf = shelvesOf(world, tables);','const shelf = ctx.inventory?.shelf ?? shelvesOf(world, tables);');
  replace('const spareAt = spareGoods(world, tables, ownOut, shelf)',
    'const spareAt = ctx.inventory?.spare ?? spareGoods(world, tables, ownOut, shelf)');
  replace('importGap(world.markets, ownOut, d * nG + g)',
    '(ctx.inventory?.gap?.[d * nG + g] ?? importGap(world.markets, ownOut, d * nG + g))');
  replace('!makerStates(world, ctx.tables)[src * nG + g]',
    '!(ctx.inventory?.makers ?? makerStates(world, ctx.tables))[src * nG + g]');
  replace('return { own: ownOut, shelf, spare: spareAt, inSlice };',
    'return { ...ctx.inventory, own: ownOut, shelf, spare: spareAt, inSlice };');
  // A skipped search still needs a snapshot. Routes have no fresh quote in
  // that case. importNeeds allocates spare in place, so use a private copy.
  replace('function* flowDays(ctx, inventory) {',`function* flowDays(ctx, inventory) {
  if (ctx.inventory) {
    inventory ??= { ...ctx.inventory, inSlice: () => false };
    inventory = { ...inventory, spare: inventory.spare.slice() };
  }`);
  replace('importGap(world.markets, own, c) - glut(c)',
    '(inventory?.gap?.[c] ?? importGap(world.markets, own, c)) - glut(c)');
  replace('maker = makerStates(world, tables);','maker = inventory?.makers ?? makerStates(world, tables);');
  return source;
}
