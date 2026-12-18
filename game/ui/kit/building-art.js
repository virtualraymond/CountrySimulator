/** Painted art per building type (art/buildings): exact b-<type> first, else the nearest painting. */
export const BUILDING_ART = Object.freeze({
  farm: 'b-farm', potfarm: 'b-farm', stock: 'b-farm', vineyard: 'b-farm', sugarp: 'b-cotton', tobaccop: 'b-cotton', teap: 'b-cotton', coffeep: 'b-cotton', silkp: 'b-cotton', spicep: 'b-cotton', cottonp: 'b-cotton',
  rubberp: 'b-rubber', timbercamp: 'b-log', fishery: 'b-fish', plots: 'b-farm', grain_elevator: 'b-farm',
  coalmine: 'b-coal', ironmine: 'b-iron', coppermine: 'b-iron', goldmine: 'b-gold', silvermine: 'b-gold', sulfurpit: 'b-sulfur', derrick: 'b-oil',
  brickworks: 'b-tools', cementworks: 'b-chem', textile: 'b-textile', woolmill: 'b-textile', garment: 'b-textile', furniture: 'b-furn',
  pottery: 'b-furn', glasshouse: 'b-chem', brewery: 'b-cannery', cannery: 'b-cannery', steelworks: 'b-steel', toolworks: 'b-tools',
  machineworks: 'b-machine', chemworks: 'b-chem', explosives: 'b-chem', papermill: 'b-log', refinery: 'b-oil', powerstation: 'b-power',
  electrical: 'b-power', motorworks: 'b-autos', shipyard: 'b-port', wagonyard: 'b-rail', construction: 'b-tools', railway: 'b-rail', tramway: 'b-rail', port: 'b-port',
  cable_station: 'b-port', shops: 'b-exchange', tenements: 'b-exchange', gasworks: 'b-power', school: 'b-university', trade_school: 'b-university',
  university: 'b-university', research_laboratory: 'b-university', hospital: 'b-hospital', sanitation_works: 'b-levee', tax_offices: 'b-exchange',
  government_offices: 'b-exchange', telegraph_office: 'b-power', telephone_exchange: 'b-power', trade_centre: 'b-exchange', stock_exchange: 'b-exchange',
});
