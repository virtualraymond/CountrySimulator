// Painted accents for small inventory symbols. All paths share the kit's 24-unit viewBox.
const gold = '#edb75d', cream = '#ffebbc', rust = '#ad5538', blue = '#79bdda', red = '#de5842', green = '#91be60';
const shape = (color, d) => `<path fill="${color}" d="${d}"/>`;
const line = (color, d, width = 1.6) => `<path fill="none" stroke="${color}" stroke-linecap="round" stroke-linejoin="round" stroke-width="${width}" d="${d}"/>`;
const disc = (x,y,r,color) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;
const bars = (light,mid,dark) => shape(dark,'M1 16l4-6h6l2-5h8l2 8-6 6H1z')
  + shape(mid,'M1 16l2-5h8l1 5zm11-5l2-5h6l1 5zm0 7l2-5h7l1 5z')
  + line(light,'M4 12h5m6-5h4m-4 7h5');
const hull = shape(rust,'M1 15h22l-5 6H5z')+line(gold,'M2 16h19');
const wheel = (x,y,r) => disc(x,y,r,'#39291c')+disc(x,y,r-1,gold)+disc(x,y,r-2,'#44321f')+disc(x,y,1,cream);
const podium = shape(rust,'M2 18h20v3H2z')+line(gold,'M2 18h20');

export const GOODS_SVG = {
  'g-fruit':disc(8,14,7,red)+disc(15,14,7,red)+line(green,'M12 9Q12 2 20 3Q18 7 12 7',2)+line(cream,'M5 14l2-3'),
  'g-opium':line(green,'M12 23V9M12 21l7-4',2)+disc(12,9,7,rust)+line(gold,'M6 3h12M12 6v7M8 6v6M16 6v6'),
  'g-consumer_services':shape(rust,'M4 10H20V21H4z')+shape(gold,'M4 3H20L23 11H1z')+line(cream,'M7 5l-1 5m6-5v5m5-5l1 5M6 15h12',2),
  'g-transportation':shape(blue,'M3 5H21V17H3z')+line(cream,'M5 9h14M9 6v6m6-6v6')+wheel(6,18,4)+wheel(18,18,4),
  'g-radios':shape(rust,'M2 6H22V21H2z')+disc(9,13,5,gold)+disc(9,13,3,'#39291c')+line(cream,'M16 10h3M16 14h3M6 6l9-5'),
  'g-aeroplanes':shape(cream,'M11 2h2l1 7 9 4v3l-9-1-1 5 3 1v2H8v-2l3-1-1-5-9 1v-3l9-4z'),
  'g-luxury_clothes':shape('#ac6294','M9 2h6l1 7 6 12H2L8 9z')+line(gold,'M8 9h8M6 18h12M10 3l2 3 2-3',2),
  'g-fine_art':shape(gold,'M2 3H22V21H2z')+shape(blue,'M5 6H19V18H5z')+disc(15,9,2,cream)+shape(green,'M5 18v-3l5-5 9 8z'),
  'b-urban_centre':shape(gold,'M1 22V8h6v14M9 22V2h6v20M17 22V6h6v16z')+line(rust,'M4 10v9M12 5v14M20 9v10'),
  'b-arts_academy':podium+shape(cream,'M1 8L12 1l11 7z')+line(gold,'M5 9v8M12 9v8M19 9v8',3),
  'b-armory':podium+shape(rust,'M2 17V4h4v4h4V4h4v4h4V4h4v13z')+line(gold,'M9 18V12H15V18'),
  'b-orchard':line(rust,'M12 22V9',4)+disc(12,10,9,green)+disc(6,10,3,red)+disc(15,6,3,red)+disc(15,14,3,red),
  'b-opiump':line(green,'M5 21V9M12 21V4M19 21V9',2)+disc(5,9,4,red)+disc(12,5,4,red)+disc(19,9,4,red)+podium,

  'g-potatoes': shape('#ba763f','M3 17Q0 4 10 4T17 14Q15 22 3 17')+shape(gold,'M2 15Q1 6 8 6T10 16Q4 19 2 15M9 19Q8 14 16 10T22 17Q19 24 9 19')+line('#91532f','M5 11h.5m3 3h.5m7 2h.5m2-3h.5m-6 5h.5'),
  'g-meat': shape(cream,'M1 12C1 3 14 0 19 7s5 15-4 14S1 18 1 12')+shape(red,'M3 12C3 5 13 2 18 8s4 12-3 11S3 16 3 12')+disc(10,11,3,cream)+disc(10,11,1.5,rust),
  'g-wool': disc(12,12,10,'#bf9464')+line(cream,'M3 11Q9 7 14 3M4 15Q12 11 17 5M6 18Q11 16 14 13M9 4l2 1m-5 1 2 1m3 14q5-4 8-13m-3 12 5-8',2),
  'g-copper': bars('#ffd49c','#e58353','#853e29'),
  'g-silver': bars('#fff','#b1c5d7','#5a7087'),
  'g-lampoil': line(gold,'M8 9V6a4 4 0 0 1 8 0v3M5 8h14L17 19H7zM5 21h14',2)+shape('#ffc73e','M12 9Q21 19 12 19Q5 19 12 9')+disc(12,16,2,cream),
  'g-towngas': shape('#439cd6','M11 1Q24 12 19 18A9 9 0 0 1 4 10L8 12Q12 6 11 1')+shape('#c3faff','M13 10Q21 21 12 21Q6 21 13 10'),
  'g-explosives': line(cream,'M11 7Q9 1 19 4')+disc(20,4,2,gold)+line(red,'M6 8v12m5-13v12m5-11v12',4)+line(gold,'M4 12h14M4 16h14',2),
  'g-bricks': shape('#c95839','M1 5h10v6H1zm12 0h10v6H13zM1 13h5v6H1zm7 0h10v6H8zm12 0h3v6h-3z')+line('#ffab77','M2 6h8m4 0h8M9 14h8m-15 0h3'),
  'g-cement': shape('#c1b9a7','M4 2h16q-3 9 0 20H4Q7 12 4 2')+shape('#80796e','M6 8h12v9H6z')+line(cream,'M5 4h14M5 20h14M9 14l3-4 3 4z'),
  'g-glass': shape('#438fa7','M3 6h14v16H3z')+shape('#8fd9ea','M7 2h14v16H7z')+line('#e8ffff','M9 10l6-6m-4 10 8-8m-4 9 4-4'),
  'g-paper': shape('#c4a170','M3 5h15v17H3z')+shape(cream,'M6 2h10l5 5v12H6z')+shape(gold,'M16 2v5h5z')+line('#917452','M9 9h8m-8 3h8m-8 3h5'),
  'g-ships': line(gold,'M11 2v14')+shape(cream,'M9 4L2 13h7zm4-1q7 4 8 10h-8z')+hull,
  'g-clothes': shape(blue,'M2 6l6-4q4 5 8 0l6 4 1 6-5 1v9H6v-9l-5-1z')+line(cream,'M8 3l4 6 4-6m-4 6v11M6 11V9m12 2V9'),
  'g-sugar': [ [1,12],[13,12],[7,3] ].map(([x,y])=>`<g transform="translate(${x} ${y})">${shape('#c3bcae','M0 2l5-2 5 2v6l-5 2-5-2z')+shape('#fff','M0 2l5-2 5 2-5 2z')+shape('#f7eace','M0 2l5 2v6L0 8z')}</g>`).join(''),
  'g-tea': shape(green,'M1 3Q12 3 12 15Q1 15 1 3M13 13Q11 2 23 1Q22 12 13 13')+line('#d3ef98','M12 21v-6l-7-8m7 8 7-10',2),
  'g-coffee': shape('#bd7448','M3 15Q1 6 11 4T21 13Q16 24 6 20z')+line('#5b301d','M6 19C7 10 17 15 18 6',2.5)+line('#f4b676','M5 12Q6 7 11 7'),
  'g-tobacco': shape('#c59648','M3 21Q0 2 21 2Q22 22 3 21')+line('#80562a','M3 21L18 6m-7 7V8m-4 9h7'),
  'g-liquor': line(cream,'M16 8h5v8h-5',2)+shape('#e79b29','M3 6h14v16H3z')+line(cream,'M7 10v8m5-8v8M5 6Q6 3 9 5Q11 2 15 6',3),
  'g-wine': shape('#94b15e','M5 2h5v7l2 3v10H3V12l2-3z')+shape(cream,'M4 13h7v6H4z')+shape('#cc4660','M14 9h9q0 7-4.5 7T14 9')+line(cream,'M18.5 16v5m-3 0h6M5 3h5'),
  'g-silk': shape('#bd5887','M1 7Q6 0 12 6T23 5L20 19Q15 23 10 18T1 19z')+line('#ffc6db','M4 7Q8 3 13 9t8-1M4 14q4-4 9 2t7-1'),
  'g-spices': shape('#ff833f','M3 14l6-8 4 5 4-8 5 11z')+shape(rust,'M1 13h22l-5 8H6z')+line(gold,'M2 14h20M6 19h12'),
  'g-porcelain': shape('#fff6de','M7 2h10l-2 6Q24 13 17 22H7Q0 13 9 8z')+line('#4b89cb','M9 5h6m-9 8 3 3 3-3 3 3 3-3M8 20h8',2),
  'g-finefurniture': shape('#c04742','M5 17V7Q5 1 12 1T19 7v10z')+line(gold,'M5 21v-9m14 9v-9M5 17h14',2)+disc(4,12,3,gold)+disc(20,12,3,gold)+disc(12,7,1,cream),
  'g-bicycles': wheel(6,16,5)+wheel(18,16,5)+line(cream,'M6 16l4-7h6l-5 7-3-10m8-2 2 12M6 5h4m6-1h4'),
  'g-appliances': disc(12,10,9,blue)+disc(12,10,7,'#274457')+shape(cream,'M12 10Q5 3 13 4Q17 5 12 10Q22 7 17 14Q14 17 12 10Q9 20 6 12Q6 9 12 10')+disc(12,10,2,gold)+line(gold,'M12 19v2m-6 0h12',2),
  'g-arms': line('#c5d0dd','M9 15L21 3M8 13L18 3',2)+shape('#cd884d','M1 18l11-9 3 3-6 5-4 6z')+line(gold,'M10 17q4 2 4-3'),
  'g-ordnance': line(gold,'M3 20l8-6',3)+shape('#a2b3c3','M3 11L20 3l3 7L6 15z')+wheel(11,15,7)+line(gold,'M18 4l3 6',2),
  'g-munitions': [2,10,18].map(x=>shape(rust,`M${x} 10v-4l2-5 2 5v4z`)+line(gold,`M${x+2} 10v10`,5)+line(cream,`M${x} 19h4`)).join(''),
  'g-warships': shape('#97aabb','M1 14h22l-4 7H5zM5 10h13v4H5zM9 3h4v7H9z')+line(gold,'M2 15h20M16 11l6-4')+line('#35415a','M7 18h1m3 0h1m3 0h1',2),
  'g-haulage': shape('#bf864d','M1 6h17v10H3z')+line(gold,'M2 7h16M3 11h15l5-4')+wheel(6,17,4)+wheel(16,17,4),
  'g-construction': shape('#c25f43','M3 21V9h8v12z')+line(gold,'M14 21V3h7M14 6l7 0M18 6v6',2)+shape(cream,'M16 12h4v3h-4z')+line('#39291c','M2 21h20',2),
  'g-lodging': shape(rust,'M4 10l8-7 8 7v11H4z')+line(cream,'M2 11L12 2l10 9',2)+shape(gold,'M9 13h6v8H9z'),
  'g-railfreight': shape(blue,'M2 4h8v11H2zm8 5h10v7H10zM15 3h4v7h-4z')+shape('#233748','M4 6h4v5H4z')+line(gold,'M2 15h19')+wheel(6,17,4)+wheel(17,17,4),
  'g-service': disc(12,5,2,gold)+shape('#c4d2d9','M3 16Q4 7 12 7T21 16z')+line('#fff','M6 14q1-4 5-5')+podium,
  'g-shipping': shape(gold,'M2 7h8v7H2zm9-5h8v12h-8z')+line(rust,'M3 8l6 5m3-9 6 9m0-9-6 9')+hull,
  'g-engines': disc(12,12,9,'#8795a5')+disc(12,12,5,'#35415a')+line(gold,'M12 1v4m0 14v4M1 12h4m14 0h4M4 4l3 3m10 10l3 3M20 4l-3 3M7 17l-3 3',2)+disc(12,12,2,gold),
  'g-luxury_furniture': shape('#c04742','M5 17V7Q5 1 12 1T19 7v10z')+line(gold,'M5 21v-9m14 9v-9M5 17h14',2)+disc(4,12,3,gold)+disc(20,12,3,gold)+disc(12,7,1,cream),
  'g-groceries': shape('#c6965b','M3 10h18l-2 11H5z')+line(gold,'M7 10l3-7m7 7l-3-7',2)+disc(9,14,2,red)+disc(14,14,2,green)+disc(12,18,2,gold),
  'g-telephones': shape('#39291c','M3 14h18v7H3z')+line(gold,'M4 10Q12 2 20 10',3)+shape(cream,'M9 14h6v3H9z')+disc(7,18,1,gold)+disc(17,18,1,gold),
  'g-fabric': shape(blue,'M3 3h14l4 3v15H7l-4-3z')+line(cream,'M3 8h14M7 13h14M7 18h14M3 3v15',1.2)+shape(gold,'M17 3l4 3-4 0z'),
  'g-clippers': line(gold,'M11 2v14')+shape(cream,'M9 4L2 13h7zm4-1q7 4 8 10h-8z')+hull,
  'g-steamers': shape('#97aabb','M7 3h4v6H7zM13 5h4v4h-4z')+line('#35415a','M7 3h4M13 5h4')+shape('#c4d2d9','M4 9h16v5H4z')+hull+line('#ddd','M3 2q3-1 4 1',1.2),
};
