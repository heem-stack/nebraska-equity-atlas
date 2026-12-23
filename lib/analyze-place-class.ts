/**
 * The Census class of each Nebraska place the atlas lists (Round 15). geo_crosswalk.json types every one of them "place", and the place
 * shards drop the Census suffix, so the atlas itself cannot tell a city from a village from a census-designated place (CDP). The source
 * files can: geography_name in public/data/geo_indicators_*_place_*.json carries it ("McCook city", "Terrytown city", "Boys Town village",
 * "Chalco CDP"). The class below is that suffix in the newest year each place appears (2024), one entry per place id without the
 * "city_" prefix, ids ending "_cdp" left out (their name says CDP).
 *
 * STOPGAP: this table is code, not data. It goes away when geo_crosswalk.json carries a place_class field; regenerate it from the files
 * above if a place is added. 28 ids with a "_cdp" twin and "boys_town" have no class in the files (no rows): geoKind falls back to the
 * conservative population rule for them. Two places changed class over the years and carry their newest one: Preston (village until
 * 2023, CDP in 2024) and Seneca CDP.
 */
const CITY_IDS = [
  "ainsworth albion alliance alma arapahoe ashland atkinson auburn aurora bassett battle_creek bayard beatrice beaver_city bellevue benkelman ",
  "bennington blair bloomfield blue_hill blue_springs bridgeport broken_bow burwell cambridge central_city chadron chappell clarkson ",
  "clay_center columbus cozad crawford creighton crete crofton curtis dakota_city david_city deshler edgar elgin fairbury fairfield falls_city ",
  "fort_calhoun franklin fremont friend fullerton geneva genoa gering gibbon gordon gothenburg grand_island grant gretna hartington harvard ",
  "hastings hebron henderson hickman holdrege hooper humboldt humphrey imperial indianola kearney kimball la_vista laurel lexington lincoln ",
  "long_pine louisville loup_city lyons madison mccook milford minatare minden mitchell nebraska_city neligh nelson newman_grove norfolk ",
  "north_bend north_platte o'neill oakland ogallala omaha ord osceola oshkosh osmond papillion pawnee_city peru pierce plainview plattsmouth ",
  "ponca ralston randolph ravenna red_cloud rushville sargent schuyler scottsbluff scribner seward sidney south_sioux_city springfield ",
  "st._edward st._paul stanton stromsburg superior sutton syracuse tecumseh tekamah terrytown tilden valentine valley wahoo wakefield waverly ",
  "wayne weeping_water west_point wilber wisner wood_river wymore york yutan ",
].join('');

const VILLAGE_IDS = [
  "abie adams alda alexandria allen alvo amherst anoka anselmo ansley arcadia arlington arnold arthur ashton atlanta avoca axtell ayr bancroft ",
  "barada barneston bartlett bartley bazile_mills beaver_crossing bee beemer belden belgrade bellwood belvidere benedict bennet bertrand berwyn ",
  "big_springs bladen bloomington boys bradshaw brady brainard brewster bristow broadwater brock brownville brule bruning bruno brunswick ",
  "burchard burr burton bushnell butte byron cairo callaway campbell carleton carroll cedar_bluffs cedar_creek cedar_rapids center ceresco ",
  "chambers chapman chester clarks clatonia clearwater clinton cody coleridge colon comstock concord cook cordova cornlea cortland cotesfield ",
  "cowles crab_orchard craig creston crookston culbertson cushing dalton danbury dannebrog davenport davey dawson daykin de_witt decatur denton ",
  "deweese diller dix dixon dodge doniphan dorchester douglas du_bois dunbar duncan dunning dwight eagle eddyville edison elba elk_creek ",
  "elm_creek elmwood elsie elwood elyria emerson emmet endicott ericson eustis ewing exeter fairmont farnam farwell filley firth fordyce foster ",
  "funk gandy garland garrison gilead giltner glenvil goehner grafton greeley_center greenwood gresham gross guide_rock gurley hadar haigler ",
  "hallam halsey hamlet hampton harbine hardy harrison hay_springs hayes_center hazard heartwell hemingford hendley henry herman hershey ",
  "hildreth holbrook holstein homer hordville hoskins howard_city_(boelus) howells hubbard hubbell huntley hyannis inglewood inman ithaca ",
  "jackson jansen johnson johnstown julian juniata kenesaw kennard kilgore lamar lawrence lebanon leigh leshara lewellen lewiston liberty ",
  "lindsay linwood litchfield lodgepole loomis lorton lushton lyman lynch madrid magnet malcolm malmo manley marquette martinsburg maskell ",
  "mason_city maxwell maywood mccool_junction mcgrew mclean mead meadow_grove melbeta memphis merna merriman miller milligan monowi monroe ",
  "moorefield morrill morse_bluff mullen murdock murray naper naponee nehawka nemaha nenzel newcastle newport nickerson niobrara nora norman ",
  "north_loup oak oakdale obert oconto octavia odell ohiowa ong orchard orleans otoe overton oxford page palisade palmer palmyra panama paxton ",
  "pender petersburg phillips pickrell pilger platte_center pleasant_dale pleasanton plymouth polk potter prague primrose prosser ragan raymond ",
  "republican_city reynolds richland rising_city riverdale riverton roca rockville rogers rosalie roseland royal rulo ruskin salem santee ",
  "saronville scotia shelby shelton shickley sholes shubert silver_creek smithfield snyder south_bend spalding spencer sprague springview ",
  "st._helena stamford staplehurst stapleton steele_city steinauer stella sterling stockham stockville strang stratton stuart sumner surprise ",
  "sutherland swanton table_rock talmage tarnov taylor thayer thedford thurston tobias trenton trumbull uehling ulysses unadilla union upland ",
  "utica valparaiso venango verdel verdigre verdon virginia waco wallace walthill washington waterbury waterloo wauneta wausa wellfleet western ",
  "weston whitney wilcox wilsonville winnebago winnetoon winside winslow wolbach wood_lake wynot ",
].join('');

const CDP_IDS = [
  "agnew ames archer aten beaver_lake belmar bow_valley brownlee buccaneer_bay chalco champion cheney emerald enders fontanelle glenwood ",
  "harrisburg holmesville inavale inland keystone king_lake kramer lake_waconda lakeview lindy lisco lorenzo macy martell martin melia odessa ",
  "offutt_afb overland parks poole prairie_home preston raeville richfield sarben st._libory tamora tryon venice walton wann westerville ",
  "white_clay willow_island woodland_hills woodland_park yankee_hill ",
].join('');

const classOf = new Map<string, 'city' | 'village' | 'CDP'>();
for (const [ids, cls] of [[CITY_IDS, 'city'], [VILLAGE_IDS, 'village'], [CDP_IDS, 'CDP']] as const) {
  for (const id of ids.trim().split(/\s+/)) if (id) classOf.set(`city_${id}`, cls);
}

/** the Census class of a place id ("city_mccook" is a city), or null when the source files do not say */
export function censusPlaceClass(placeId: string): 'city' | 'village' | 'CDP' | null {
  return classOf.get(placeId) ?? null;
}
