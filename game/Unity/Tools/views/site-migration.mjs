export function siteMigrationInputs(world,tables) {
  const sites=[],known={},techs=tables?.techs?.rows;
  for (const [index,site] of (world.sites??[]).entries()) {
    if (site.done || site.abandoned || site.retool || !(site.crewWeeks>0) || !(site.size>0)) continue;
    const nation=String(world.states?.nation?.[site.state]??-1);
    if (techs && world.nations?.tech && !known[nation]) {
      const skills=known[nation]={},base=Number(nation)*techs.length;
      for (let i=0;i<techs.length;i++) if (world.nations.tech[base+i]===1) skills[techs[i].id]=true;
    }
    const row={index,nation,crewWeeks:site.crewWeeks};
    const build=tables?.buildings?.rows[tables.buildings.index.get(site.type)]?.build;
    if (build && site.rate==null) {
      row.type=site.type;
      row.build=build.crewWeeks;
      row.levels=site.sizeAll??site.size;
      row.workDone=site.workDone??0;
    }
    sites.push(row);
  }
  return sites.length?{sites,known}:null;
}

export function applySiteMigration(world,result) {
  for (const [index,fields] of result?.changes??[]) Object.assign(world.sites[index],fields);
}
