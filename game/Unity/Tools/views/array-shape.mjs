// Projection shared by the packaged base-world schema and a restored world.
export function arrayShape(world) {
  const arrays={};
  for(const [section,value] of Object.entries(world)) {
    if(!value||typeof value!=='object'||Array.isArray(value))continue;
    for(const [key,a] of Object.entries(value))if(ArrayBuffer.isView(a))
      arrays[section+'.'+key]=[a.constructor.name,a.length];
  }
  return arrays;
}
