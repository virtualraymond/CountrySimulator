"""Generate production-method icons (pm-<building>.<method>) with Codex image generation, several at once.
Usage: python tools/art/gen_pmicons.py [method id ...]   (no args = every method without a master yet)
Writes assets/masters/pmicons/pm-<id>.png; then add them to the masters manifest and run make_web.py.
"""
import concurrent.futures as cf, glob, json, os, re, shutil, subprocess, sys

MASTERS = r"C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom Simulator/assets/masters"
OUT = os.path.join(MASTERS, os.environ.get("PM_OUT", "pmicons"))
REF = os.path.join(os.environ.get("TEMP", "."), "v3pmref.png")   # style reference: V3 method icons, cropped from Raymond's screenshot
GEN = os.path.expanduser("~/.codex/generated_images")
CODEX = r"C:/Users/virtu.RAYMONDPC/AppData/Roaming/npm/codex.cmd"


def make_ref():
    from PIL import Image
    shot = r"C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom Simulator/design/v3-reference/6.webp"
    Image.open(shot).crop((10, 500, 390, 1090)).save(REF)


STYLE = ("STYLE (follow exactly): Victoria 3 style: make it look like the production method icons of the game Victoria 3 by Paradox "
         "(the attached image shows some: a sewing machine, a dress form, a hand loom, gears; match their look but make new content). "
         "ONE single object or small group centred, shown as a sculpted 3D emblem with soft rounded shading, like a small carved and "
         "enamelled figurine seen from the front or a slight 3/4 angle. TRANSPARENT background, no tile, no frame, no border, no text, no numbers. "
         "Bold simple silhouette that reads at 24 px; no tiny details, no scenery, no ground. COLOUR: vibrant and full of life: the main object "
         "in warm polished cream-ivory and brass-gold, with one or two rich clean accent colours where they help (red, blue, green, copper, "
         "glowing orange fire, white steam). Crisp, clean, cheerful; no sepia, no grime, no dark colour cast.")

# The technique each method stands for (what changes between methods of one building).
S = {
 "farm.open_fields": "a farmer's wooden scythe and a sheaf of wheat",
 "farm.crop_rotation": "a wooden plough with a clover sprig and a turnip",
 "farm.horse_machinery_new": "a horse-drawn mechanical reaper machine with a red reel",
 "farm.manured_fields": "a pitchfork stuck in a heap of manure next to a wheat sprout",
 "farm.steam_threshing_new": "a steam traction engine driving a threshing machine, puffing steam",
 "farm.beet_rows_new": "a big sugar beet with green leaves and a hoe",
 "farm.machine_estate": "a combine harvester machine with steam funnel",
 "potfarm.potato_plots": "a spade and a few potatoes",
 "potfarm.manured": "a potato plant with a sack of fertiliser",
 "stock.open_range": "a cowboy hat and a coiled lasso",
 "stock.fenced_pasture": "a wooden pasture fence with a gate and a sheep",
 "stock.fenced_range": "a roll of barbed wire on a fence post",
 "cottonp.hand_picked_rows": "a hand holding cotton bolls over a picking basket",
 "cottonp.ginned_bales": "a hand-cranked cotton gin with a tied cotton bale",
 "cottonp.steam_gin_and_fertiliser": "a steam-powered cotton gin with a smoking chimney",
 "sugarp.cane_and_boiling_house": "a big copper boiling cauldron of syrup over a fire",
 "sugarp.steam_mill": "a steam sugar cane crushing mill with iron rollers",
 "sugarp.central_factory": "a tall factory chimney with a crate of sugar loaves",
 "tobaccop.field_and_barn": "a wooden tobacco barn with leaves hanging in the doorway",
 "tobaccop.flue_curing": "a brick flue with heat waves curing golden tobacco leaves",
 "vineyard.terraces_and_press": "a wooden wine press with grapes",
 "vineyard.cellars_and_bottling": "a wine rack of green bottles with a cork",
 "rubberp.wild_tapping": "a machete and a latex cup on a wild jungle tree trunk",
 "rubberp.planted_groves": "a young rubber sapling with a tapping knife",
 "rubberp.groves_and_smoke_house": "sheets of smoked rubber hanging over smoke",
 "timbercamp.axe_and_saw": "a felling axe crossed with a two-man crosscut saw",
 "timbercamp.water_sawmill": "a wooden water wheel driving a saw blade",
 "timbercamp.steam_sawmill": "a circular saw blade with a steam engine",
 "fishery.sail_boats": "a small wooden fishing sailboat",
 "fishery.larger_decked_boats": "a two-masted decked fishing schooner",
 "fishery.steam_trawlers": "a steam trawler with a funnel and a trawl net",
 "coalmine.pick_and_basket": "a miner's pickaxe and a wicker coal basket",
 "coalmine.steam_pumping": "a beam engine steam pump with a brick engine house",
 "coalmine.blasted_galleries": "a mine tunnel entrance with timber props and a dynamite charge",
 "coalmine.electric_cutters": "an electric coal-cutting machine with a lightning spark",
 "ironmine.pick_and_basket": "a miner's pickaxe and a wicker basket of red ore",
 "ironmine.steam_pumping": "a beam engine steam pump with a brick engine house and red ore",
 "ironmine.blasted_galleries": "a dynamite charge in a rock face of red iron ore",
 "ironmine.electric_drills": "a pneumatic electric rock drill with a lightning spark",
 "goldmine.placer_panning": "a gold pan with bright nuggets",
 "goldmine.hydraulic_sluicing": "a water cannon nozzle blasting a jet of water",
 "goldmine.deep_lode_and_stamp_mill": "an iron stamp mill with heavy stamps",
 "goldmine.chemical_extraction": "a glass retort with green liquid and a gold bar",
 "silvermine.shaft_and_patio_refining": "a mule treading a stone patio of silver ore",
 "silvermine.steam_hoists": "a steam winding hoist wheel with a cage",
 "silvermine.blasting_and_smelting": "a small smelting furnace with a silver ingot",
 "sulfurpit.open_digging": "a shovel in a heap of yellow sulphur",
 "sulfurpit.steam_melting": "a steaming iron vat of molten yellow sulphur",
 "sulfurpit.hot_water_pumping": "a pipe pumping hot water with steam into the ground",
 "derrick.cable_tool_well": "a wooden derrick with a cable drill bit",
 "derrick.rotary_drilling_and_pipes": "a steel rotary drill bit and stacked pipes",
 "brickworks.clamp_kilns": "a stacked brick clamp kiln with a wood fire",
 "brickworks.coal_kilns": "a round brick kiln with coal fire glowing",
 "brickworks.ring_kilns": "a ring kiln with a tall chimney",
 "cementworks.shaft_kilns": "a vertical stone shaft kiln with fire at the bottom",
 "cementworks.rotary_kilns": "a long rotating steel kiln tube with fire",
 "coppermine.pick_and_basket": "a miner's pickaxe and a basket of green-blue copper ore",
 "coppermine.steam_pumping": "a beam engine steam pump with copper ore",
 "coppermine.blasted_galleries": "a dynamite charge in a rock face with green copper ore",
 "textile.water_frames_and_hand_looms": "a wooden hand loom with a water wheel",
 "textile.steam_spinning_power_looms": "an iron power loom driven by a steam belt",
 "textile.self_acting_spinning_new": "a spinning mule carriage with many spindles",
 "textile.ring_frames_and_dye_house": "a ring spinning frame with vats of bright red and blue dye",
 "textile.electric_mill": "an electric motor driving a loom, lightning spark",
 "woolmill.carding_and_hand_looms": "a pair of wool carding combs and a hand loom",
 "woolmill.steam_mules": "a steam spinning mule with wool spindles",
 "woolmill.combing_machines": "a wool combing machine with rotating combs",
 "garment.sewing_rooms": "a needle and thread with a pair of tailor's scissors",
 "garment.small_engine_workshop": "a treadle sewing machine",
 "garment.cutting_room_and_steam": "a dress form mannequin with a steam iron",
 "furniture.joiners_benches": "a joiner's workbench with a hand plane and chisels",
 "furniture.steam_saws_and_lathes": "a wood-turning lathe with a turned chair leg",
 "furniture.cabinet_makers_fine": "an ornate inlaid cabinet with gilded handles",
 "furniture.machine_made_sets": "a stack of identical simple chairs",
 "glasshouse.blown_glass": "a glassblower's pipe with a glowing glass bubble",
 "glasshouse.pressed_and_cast_glass": "an iron glass press mould with a pressed glass bowl",
 "glasshouse.gas_tank_furnace": "a furnace with blue gas flames and molten glass",
 "pottery.bottle_kilns": "a bottle-shaped brick pottery kiln",
 "pottery.steam_slip_and_jiggers": "a potter's jigger machine shaping a white plate",
 "brewery.malt_house_and_casks": "a wooden cask with a scoop of malted barley",
 "brewery.steam_brewing": "a copper brewing kettle with steam",
 "brewery.cold_lager_and_bottling": "a row of brown beer bottles with ice",
 "cannery.tinned_fish": "an open tin can of sardines",
 "cannery.tinned_meat": "an open tin can of corned beef",
 "cannery.machine_cans_and_retorts": "a can-sealing machine with a pressure retort",
 "steelworks.charcoal_forge": "a charcoal forge with bellows and a glowing iron bloom",
 "steelworks.coke_furnace_and_puddling": "a puddling furnace with a worker's iron rabble bar",
 "steelworks.hot_blast_furnace_new": "a blast furnace tower with hot air stoves and flames",
 "steelworks.converter_steel": "a tilting steel converter spewing a shower of sparks",
 "steelworks.hearth_steel": "an open-hearth furnace door glowing with molten steel",
 "toolworks.smithy_and_forge": "a blacksmith's anvil with a hammer",
 "toolworks.steam_hammers": "a big steam hammer pounding a glowing bar",
 "toolworks.machine_cut_tools": "a milling machine cutting a wrench",
 "machineworks.engine_shop": "a stationary steam engine with a flywheel",
 "machineworks.jig_and_gauge_parts": "a brass caliper gauge and identical machine parts",
 "machineworks.electric_shop": "an electric motor with copper windings",
 "chemworks.bone_and_acid_works": "a pile of bones with an acid bottle",
 "chemworks.superphosphate": "a sack of fertiliser with a chemistry flask",
 "chemworks.ammonia_soda": "a tall distillation tower with ammonia bottles",
 "chemworks.electrolysis": "an electrolysis cell with two electrodes and bubbles",
 "explosives.blasting_oil": "a glass bottle of yellow nitroglycerine with a warning tag",
 "explosives.smokeless_powders": "a powder keg with cordite strands",
 "papermill.rag_paper": "a bundle of cloth rags and a sheet of paper",
 "papermill.wood_pulp": "a log and a vat of wood pulp",
 "refinery.kettle_still": "a copper kettle still with a coil",
 "refinery.continuous_still_and_cracking": "a tall steel fractionating column with pipes",
 "powerstation.coal_dynamos": "a coal-fired dynamo generator",
 "powerstation.steam_turbines": "a steam turbine rotor with blades",
 "powerstation.water_turbines_river_sites": "a water turbine wheel in a river flow",
 "electrical.lamps_and_wire": "a light bulb and a coil of copper wire",
 "electrical.motors_and_apparatus": "an electric motor and a telephone",
 "motorworks.coach_built_motorcars": "an early open motor car",
 "motorworks.standard_parts_assembly": "an assembly line conveyor with car chassis",
 "motorworks.safety_bicycles": "a safety bicycle",
 "shipyard.wooden_sail": "a wooden three-masted sailing ship",
 "shipyard.iron_steamers": "an iron paddle steamer",
 "shipyard.steel_steamers": "a steel steamship with two funnels",
 "wagonyard.horse_wagons": "a horse pulling a wooden wagon",
 "wagonyard.sprung_wagons": "a wagon with leaf springs over the wheels",
 "wagonyard.motor_lorries": "an early motor lorry truck",
 "railway.iron_rails": "an iron rail on wooden sleepers",
 "railway.steel_rails": "a shiny steel rail section with a spike",
 "railway.heavy_trains": "a big heavy freight locomotive",
 "port.sailing_quays": "a wooden quay with a sailing ship's bow",
 "port.steam_berths": "a steamship moored at a stone berth with a crane",
 "port.deep_water_docks": "a big dockside crane lifting a crate",
 "port.steel_liners_new": "a large steel ocean liner",
 "shops.market_stalls_and_pedlars": "a market stall with a striped awning",
 "shops.high_street_shops": "a shop front with a glass window and gas lamp",
 "shops.department_stores": "a grand department store building with many windows",
 "tenements.timber_rows": "a row of small timber houses",
 "tenements.brick_terraces": "a row of brick terraced houses with chimneys",
 "tenements.model_dwellings": "a neat multi-storey model dwelling block",
 "gasworks.coal_gas_retorts": "a row of coal-gas retort doors glowing",
 "gasworks.regenerative_retorts": "a gas holder tank with a blue gas flame",
 # Methods renamed or added after the first batch (17 Dec).
 "cottonp.steam_gin": "a steam-powered cotton gin with a smoking chimney and a cotton bale",
 "sugarp.steam_cane_mill": "a steam sugar cane crushing mill with three iron rollers and cane stalks",
 "timbercamp.frame_saw_mill": "an upright wooden frame saw with several vertical blades cutting a log",
 "coalmine.pumped_workings": "a beam engine steam pump over a mine shaft with a lump of black coal",
 "coalmine.deep_shafts_and_safety_lamps": "a brass miner's safety lamp in front of a pithead winding wheel, with black coal",
 "coalmine.blasting_galleries": "a bundle of red dynamite sticks with a lit fuse against black coal",
 "ironmine.pumped_workings": "a beam engine steam pump over a mine shaft with a lump of red iron ore",
 "ironmine.deep_shafts_and_safety_lamps": "a brass miner's safety lamp in front of a pithead winding wheel, with red iron ore",
 "ironmine.blasting_galleries": "a bundle of red dynamite sticks with a lit fuse against red iron ore",
 "goldmine.hydraulic_jets": "a brass water cannon nozzle blasting a jet of water at a gold nugget",
 "goldmine.cyanide_leaching": "a large leaching vat of green liquid with a gold bar beside it",
 "silvermine.hoisted_shafts": "a steam winding hoist wheel with a mine cage and a silver ingot",
 "sulfurpit.melting_vats": "a brick melting kiln pouring molten yellow sulfur",
 "derrick.rotary_rigs": "a steel oil derrick with a rotary drill pipe and a black oil gusher",
 "coppermine.pumped_workings": "a beam engine steam pump over a mine shaft with green-blue copper ore",
 "coppermine.deep_shafts_and_safety_lamps": "a brass miner's safety lamp in front of a pithead winding wheel, with green-blue copper ore",
 "coppermine.blasting_galleries": "a bundle of red dynamite sticks with a lit fuse against green-blue copper ore",
 "textile.power_looms": "an iron power loom driven by a belt, weaving white cloth",
 "textile.ring_frames": "a ring spinning frame with a row of spindles and blue thread",
 "woolmill.mule_spinning": "a spinning mule carriage with many spindles of wool yarn and a puff of steam",
 "woolmill.combing_sheds": "a wool combing machine with a circular comb and a fleece",
 "garment.engine_workshop": "a treadle sewing machine driven by a belt from a small steam engine",
 "garment.band_knife_cutting_room": "a band-knife cutting machine slicing a tall stack of cloth",
 "pottery.jigger_machines": "a potter's jigger wheel shaping a white plate with a profile tool",
 "brewery.steam_mash_house": "a copper mash tun with a steam pipe and a stirring paddle",
 "cannery.retort_lines": "a steel pressure retort cooker with a stack of tin cans",
 "steelworks.bessemer_converters": "a tilted Bessemer converter pouring sparks and glowing steel",
 "steelworks.open_hearth_furnaces": "a brick open-hearth furnace door glowing orange with a steel ingot",
 "toolworks.machine_tool_shop": "a metal lathe turning a steel shaft, with a wrench",
 "machineworks.electric_machine_shop": "an electric motor driving a milling machine, with a lightning spark",
 "chemworks.electrolytic_works": "an electrolysis tank with two electrodes, bubbles and a lightning spark",
 "powerstation.compound_steam_sets": "a big compound steam engine with two cylinders driving a dynamo",
 "motorworks.standard_parts_line": "identical car wheels and engine parts on a moving conveyor belt",
 "shipyard.steel_hulls": "a steel ship hull on a slipway with rivets",
 "railway.block_signalling": "a railway semaphore signal post with a red arm and a lamp",
 "railway.compound_locomotives": "a large steam locomotive with big driving wheels, puffing steam",
 "port.steam_cranes": "a steam dockside crane lifting a cargo crate",
 "shops.co_operative_stores": "a shop counter with a balance scale and two clasped hands above it",
 "construction.timber_and_brick": "a stack of red bricks, a trowel and timber beams",
 "construction.iron_framing": "a cast-iron column and beam frame with rivets",
 "construction.steel_frame": "a tall steel girder skeleton frame of a building",
 "construction.reinforced_concrete": "a grey concrete block with steel reinforcing bars sticking out",
}


def run(t):
    dest = os.path.join(OUT, f"pm-{t}.png")
    if os.path.exists(dest):
        return t, "exists"
    prompt = (f"Use your image generation tool to make ONE game icon. Do not write any files; just generate it. "
              f"Icon: a production method icon for a 19th-century strategy game. SUBJECT: {S[t]}. {STYLE}")
    try:
        p = subprocess.run([CODEX, "exec", "-s", "read-only", "--skip-git-repo-check", "-C", MASTERS, "-i", REF, "-"], input=prompt,
                           capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=900)
    except subprocess.TimeoutExpired:
        return t, "timeout"
    out = p.stdout + p.stderr
    m = re.search(r"session id:\s*([0-9a-f-]{36})", out)
    folder = os.path.join(GEN, m.group(1)) if m else None
    paths = sorted(glob.glob(os.path.join(folder, "*.png")), key=os.path.getmtime) if folder else []
    if not paths:
        return t, "no image: " + out[-300:].replace("\n", " ")
    shutil.copyfile(paths[-1], dest)
    return t, "ok"


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    make_ref()
    todo = sys.argv[1:] or [t for t in S if not os.path.exists(os.path.join(OUT, f"pm-{t}.png"))]
    print("todo", len(todo), flush=True)
    with cf.ThreadPoolExecutor(6) as ex:
        for t, r in ex.map(run, todo):
            print(t, r, flush=True)
