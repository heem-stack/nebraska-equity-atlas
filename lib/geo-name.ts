// Resolves raw geo IDs (FIPS, ZIP, 'NE') to human-readable location names.
import { KNOWN_ZCTAS, KNOWN_TRACTS } from './known-geo-ids';
import { pooledAreaKey, pooledAreaLabel } from './pooled-areas';
const COUNTY_NAMES: Record<string, string> = {
  '31001': 'Adams County, Nebraska',
  '31003': 'Antelope County, Nebraska',
  '31005': 'Arthur County, Nebraska',
  '31007': 'Banner County, Nebraska',
  '31009': 'Blaine County, Nebraska',
  '31011': 'Boone County, Nebraska',
  '31013': 'Box Butte County, Nebraska',
  '31015': 'Boyd County, Nebraska',
  '31017': 'Brown County, Nebraska',
  '31019': 'Buffalo County, Nebraska',
  '31021': 'Burt County, Nebraska',
  '31023': 'Butler County, Nebraska',
  '31025': 'Cass County, Nebraska',
  '31027': 'Cedar County, Nebraska',
  '31029': 'Chase County, Nebraska',
  '31031': 'Cherry County, Nebraska',
  '31033': 'Cheyenne County, Nebraska',
  '31035': 'Clay County, Nebraska',
  '31037': 'Colfax County, Nebraska',
  '31039': 'Cuming County, Nebraska',
  '31041': 'Custer County, Nebraska',
  '31043': 'Dakota County, Nebraska',
  '31045': 'Dawes County, Nebraska',
  '31047': 'Dawson County, Nebraska',
  '31049': 'Deuel County, Nebraska',
  '31051': 'Dixon County, Nebraska',
  '31053': 'Dodge County, Nebraska',
  '31055': 'Douglas County, Nebraska',
  '31057': 'Dundy County, Nebraska',
  '31059': 'Fillmore County, Nebraska',
  '31061': 'Franklin County, Nebraska',
  '31063': 'Frontier County, Nebraska',
  '31065': 'Furnas County, Nebraska',
  '31067': 'Gage County, Nebraska',
  '31069': 'Garden County, Nebraska',
  '31071': 'Garfield County, Nebraska',
  '31073': 'Gosper County, Nebraska',
  '31075': 'Grant County, Nebraska',
  '31077': 'Greeley County, Nebraska',
  '31079': 'Hall County, Nebraska',
  '31081': 'Hamilton County, Nebraska',
  '31083': 'Harlan County, Nebraska',
  '31085': 'Hayes County, Nebraska',
  '31087': 'Hitchcock County, Nebraska',
  '31089': 'Holt County, Nebraska',
  '31091': 'Hooker County, Nebraska',
  '31093': 'Howard County, Nebraska',
  '31095': 'Jefferson County, Nebraska',
  '31097': 'Johnson County, Nebraska',
  '31099': 'Kearney County, Nebraska',
  '31101': 'Keith County, Nebraska',
  '31103': 'Keya Paha County, Nebraska',
  '31105': 'Kimball County, Nebraska',
  '31107': 'Knox County, Nebraska',
  '31109': 'Lancaster County, Nebraska',
  '31111': 'Lincoln County, Nebraska',
  '31113': 'Logan County, Nebraska',
  '31115': 'Loup County, Nebraska',
  '31117': 'McPherson County, Nebraska',
  '31119': 'Madison County, Nebraska',
  '31121': 'Merrick County, Nebraska',
  '31123': 'Morrill County, Nebraska',
  '31125': 'Nance County, Nebraska',
  '31127': 'Nemaha County, Nebraska',
  '31129': 'Nuckolls County, Nebraska',
  '31131': 'Otoe County, Nebraska',
  '31133': 'Pawnee County, Nebraska',
  '31135': 'Perkins County, Nebraska',
  '31137': 'Phelps County, Nebraska',
  '31139': 'Pierce County, Nebraska',
  '31141': 'Platte County, Nebraska',
  '31143': 'Polk County, Nebraska',
  '31145': 'Red Willow County, Nebraska',
  '31147': 'Richardson County, Nebraska',
  '31149': 'Rock County, Nebraska',
  '31151': 'Saline County, Nebraska',
  '31153': 'Sarpy County, Nebraska',
  '31155': 'Saunders County, Nebraska',
  '31157': 'Scotts Bluff County, Nebraska',
  '31159': 'Seward County, Nebraska',
  '31161': 'Sheridan County, Nebraska',
  '31163': 'Sherman County, Nebraska',
  '31165': 'Sioux County, Nebraska',
  '31167': 'Stanton County, Nebraska',
  '31169': 'Thayer County, Nebraska',
  '31171': 'Thomas County, Nebraska',
  '31173': 'Thurston County, Nebraska',
  '31175': 'Valley County, Nebraska',
  '31177': 'Washington County, Nebraska',
  '31179': 'Wayne County, Nebraska',
  '31181': 'Webster County, Nebraska',
  '31183': 'Wheeler County, Nebraska',
  '31185': 'York County, Nebraska',
};

/**
 * Nebraska place FIPS (7 digits: state 31 + 5-digit place code) -> place name, one entry per row of
 * public/data/geo_place_bridge.json (593 places). Embedded because this module also runs in the edge runtime
 * (generateMetadata), where the JSON cannot be read from disk. __tests__/results-place-fips-name.test.ts compares this
 * table with the bridge file row by row, so the two cannot drift apart unnoticed.
 */
const PLACE_NAMES: Record<string, string> = {
  '3100205': 'Abie',
  '3100240': 'Adams',
  '3100380': 'Agnew',
  '3100415': 'Ainsworth',
  '3100555': 'Albion',
  '3100625': 'Alda',
  '3100730': 'Alexandria',
  '3100870': 'Allen',
  '3100905': 'Alliance',
  '3100975': 'Alma',
  '3101150': 'Alvo',
  '3101220': 'Ames',
  '3101290': 'Amherst',
  '3101465': 'Anoka',
  '3101500': 'Anselmo',
  '3101535': 'Ansley',
  '3101780': 'Arapahoe',
  '3101850': 'Arcadia',
  '3101920': 'Archer',
  '3101990': 'Arlington',
  '3102095': 'Arnold',
  '3102200': 'Arthur',
  '3102305': 'Ashland',
  '3102375': 'Ashton',
  '3102480': 'Aten',
  '3102550': 'Atkinson',
  '3102620': 'Atlanta',
  '3102655': 'Auburn',
  '3102690': 'Aurora',
  '3102795': 'Avoca',
  '3102830': 'Axtell',
  '3102865': 'Ayr',
  '3103005': 'Bancroft',
  '3103040': 'Barada',
  '3103075': 'Barneston',
  '3103145': 'Bartlett',
  '3103180': 'Bartley',
  '3103215': 'Bassett',
  '3103250': 'Battle Creek',
  '3103285': 'Bayard',
  '3103355': 'Bazile Mills',
  '3103377': 'Beacon View CDP',
  '3103390': 'Beatrice',
  '3103495': 'Beaver City',
  '3103530': 'Beaver Crossing',
  '3103546': 'Beaver Lake',
  '3103600': 'Bee',
  '3103635': 'Beemer',
  '3103775': 'Belden',
  '3103810': 'Belgrade',
  '3103950': 'Bellevue',
  '3104020': 'Bellwood',
  '3104055': 'Belmar',
  '3104160': 'Belvidere',
  '3104195': 'Benedict',
  '3104230': 'Benkelman',
  '3104300': 'Bennet',
  '3104405': 'Bennington',
  '3104545': 'Berea CDP',
  '3104615': 'Bertrand',
  '3104650': 'Berwyn',
  '3104895': 'Big Springs',
  '3105140': 'Bladen',
  '3105350': 'Blair',
  '3105455': 'Bloomfield',
  '3105490': 'Bloomington',
  '3105560': 'Blue Hill',
  '3105630': 'Blue Springs',
  '3105980': 'Bow Valley',
  '3106015': 'Boys Town',
  '3106050': 'Bradshaw',
  '3106085': 'Brady',
  '3106120': 'Brainard',
  '3106260': 'Brewster',
  '3106295': 'Bridgeport',
  '3106400': 'Bristow',
  '3106470': 'Broadwater',
  '3106505': 'Brock',
  '3106610': 'Broken Bow',
  '3106680': 'Brownlee',
  '3106750': 'Brownville',
  '3106785': 'Brule',
  '3106820': 'Bruning',
  '3106855': 'Bruno',
  '3106890': 'Brunswick',
  '3106945': 'Buccaneer Bay',
  '3107065': 'Burchard',
  '3107205': 'Burr',
  '3107310': 'Burton',
  '3107345': 'Burwell',
  '3107415': 'Bushnell',
  '3107485': 'Butte',
  '3107555': 'Byron',
  '3107625': 'Cairo',
  '3107660': 'Callaway',
  '3107730': 'Cambridge',
  '3107870': 'Campbell',
  '3107975': 'Carleton',
  '3108010': 'Carroll',
  '3108150': 'Cedar Bluffs',
  '3108185': 'Cedar Creek',
  '3108220': 'Cedar Rapids',
  '3108360': 'Center',
  '3108535': 'Central City',
  '3108570': 'Ceresco',
  '3108605': 'Chadron',
  '3108640': 'Chalco',
  '3108675': 'Chambers',
  '3108745': 'Champion',
  '3108780': 'Chapman',
  '3108885': 'Chappell',
  '3108990': 'Cheney',
  '3109095': 'Chester',
  '3109165': 'Clarks',
  '3109200': 'Clarkson',
  '3109270': 'Clatonia',
  '3109375': 'Clay Center',
  '3109445': 'Clearwater',
  '3109655': 'Clinton',
  '3109760': 'Cody',
  '3109865': 'Coleridge',
  '3110005': 'Colon',
  '3110110': 'Columbus',
  '3110180': 'Comstock',
  '3110250': 'Concord',
  '3110390': 'Cook',
  '3110495': 'Cordova',
  '3110600': 'Cornlea',
  '3110635': 'Cortland',
  '3110740': 'Cotesfield',
  '3110985': 'Cowles',
  '3111020': 'Cozad',
  '3111055': 'Crab Orchard',
  '3111090': 'Craig',
  '3111195': 'Crawford',
  '3111230': 'Creighton',
  '3111300': 'Creston',
  '3111370': 'Crete',
  '3111440': 'Crofton',
  '3111475': 'Crookston',
  '3111615': 'Culbertson',
  '3111825': 'Curtis',
  '3111860': 'Cushing',
  '3112000': 'Dakota City',
  '3112070': 'Dalton',
  '3112105': 'Danbury',
  '3112140': 'Dannebrog',
  '3112245': 'Davenport',
  '3112280': 'Davey',
  '3112315': 'David City',
  '3112420': 'Dawson',
  '3112455': 'Daykin',
  '3112525': 'Decatur',
  '3112770': 'Denton',
  '3112840': 'Deshler',
  '3112945': 'Deweese',
  '3113015': 'De Witt',
  '3113085': 'Diller',
  '3113190': 'Dix',
  '3113225': 'Dixon',
  '3113295': 'Dodge',
  '3113365': 'Doniphan',
  '3113435': 'Dorchester',
  '3113505': 'Douglas',
  '3113750': 'Du Bois',
  '3113855': 'Dunbar',
  '3113890': 'Duncan',
  '3113960': 'Dunning',
  '3114065': 'Dwight',
  '3114100': 'Eagle',
  '3114380': 'Eddyville',
  '3114450': 'Edgar',
  '3114520': 'Edison',
  '3114555': 'Elba',
  '3114730': 'Elgin',
  '3114975': 'Elk Creek',
  '3115360': 'Elm Creek',
  '3115430': 'Elmwood',
  '3115500': 'Elsie',
  '3115570': 'Elwood',
  '3115605': 'Elyria',
  '3115675': 'Emerald',
  '3115710': 'Emerson',
  '3115815': 'Emmet',
  '3115885': 'Enders',
  '3115920': 'Endicott',
  '3116025': 'Ericson',
  '3116165': 'Eustis',
  '3116270': 'Ewing',
  '3116340': 'Exeter',
  '3116410': 'Fairbury',
  '3116445': 'Fairfield',
  '3116550': 'Fairmont',
  '3116655': 'Falls City',
  '3116725': 'Farnam',
  '3116760': 'Farwell',
  '3116830': 'Filley',
  '3116935': 'Firth',
  '3117040': 'Fontanelle',
  '3117110': 'Fordyce',
  '3117145': 'Fort Calhoun',
  '3117320': 'Foster',
  '3117530': 'Franklin',
  '3117670': 'Fremont',
  '3117775': 'Friend',
  '3117810': 'Fullerton',
  '3117880': 'Funk',
  '3117950': 'Gandy',
  '3118230': 'Garland',
  '3118300': 'Garrison',
  '3118405': 'Geneva',
  '3118475': 'Genoa',
  '3118580': 'Gering',
  '3118615': 'Gibbon',
  '3118720': 'Gilead',
  '3118825': 'Giltner',
  '3119070': 'Glenvil',
  '3119160': 'Glenwood',
  '3119245': 'Goehner',
  '3119350': 'Gordon',
  '3119385': 'Gothenburg',
  '3119455': 'Grafton',
  '3119595': 'Grand Island',
  '3119910': 'Grant',
  '3120050': 'Greeley Center',
  '3120190': 'Greenwood',
  '3120225': 'Gresham',
  '3120260': 'Gretna',
  '3120295': 'Gross',
  '3120365': 'Guide Rock',
  '3120435': 'Gurley',
  '3120470': 'Hadar',
  '3120540': 'Haigler',
  '3120610': 'Hallam',
  '3120680': 'Halsey',
  '3120750': 'Hamlet',
  '3120785': 'Hampton',
  '3120960': 'Harbine',
  '3120995': 'Hardy',
  '3121030': 'Harrisburg',
  '3121240': 'Harrison',
  '3121275': 'Hartington',
  '3121345': 'Harvard',
  '3121415': 'Hastings',
  '3121660': 'Hayes Center',
  '3121730': 'Hay Springs',
  '3121765': 'Hazard',
  '3121835': 'Heartwell',
  '3121905': 'Hebron',
  '3122045': 'Hemingford',
  '3122080': 'Henderson',
  '3122115': 'Hendley',
  '3122150': 'Henry',
  '3122185': 'Herman',
  '3122290': 'Hershey',
  '3122325': 'Hickman',
  '3122430': 'Hildreth',
  '3122605': 'Holbrook',
  '3122640': 'Holdrege',
  '3122780': 'Holmesville',
  '3122815': 'Holstein',
  '3122920': 'Homer',
  '3123025': 'Hooper',
  '3123200': 'Hordville',
  '3123235': 'Hoskins',
  '3123270': 'Howard City (Boelus)',
  '3123340': 'Howells',
  '3123375': 'Hubbard',
  '3123410': 'Hubbell',
  '3123445': 'Humboldt',
  '3123480': 'Humphrey',
  '3123550': 'Huntley',
  '3123655': 'Hyannis',
  '3123690': 'Imperial',
  '3123725': 'Inavale',
  '3123830': 'Indianola',
  '3123970': 'Inglewood',
  '3124005': 'Inland',
  '3124075': 'Inman',
  '3124285': 'Ithaca',
  '3124355': 'Jackson',
  '3124530': 'Jansen',
  '3124670': 'Johnson',
  '3124740': 'Johnstown',
  '3124915': 'Julian',
  '3124950': 'Juniata',
  '3125055': 'Kearney',
  '3125160': 'Kenesaw',
  '3125230': 'Kennard',
  '3125335': 'Keystone',
  '3125405': 'Kilgore',
  '3125475': 'Kimball',
  '3125510': 'King Lake',
  '3125720': 'Kramer',
  '3126150': 'Lakeview',
  '3126156': 'Lake Waconda',
  '3126175': 'Lamar',
  '3126315': 'La Platte CDP',
  '3126350': 'Laurel',
  '3126385': 'La Vista',
  '3126420': 'Lawrence',
  '3126455': 'Lebanon',
  '3126560': 'Leigh',
  '3126595': 'Lemoyne CDP',
  '3126630': 'Leshara',
  '3126805': 'Lewellen',
  '3126875': 'Lewiston',
  '3126910': 'Lexington',
  '3126980': 'Liberty',
  '3128000': 'Lincoln',
  '3128105': 'Lindsay',
  '3128140': 'Lindy',
  '3128165': 'Linoma Beach CDP',
  '3128245': 'Linwood',
  '3128315': 'Lisco',
  '3128350': 'Litchfield',
  '3128420': 'Lodgepole',
  '3129050': 'Long Pine',
  '3129085': 'Loomis',
  '3129120': 'Lorenzo',
  '3129155': 'Loretto CDP',
  '3129175': 'Lorton',
  '3129260': 'Louisville',
  '3129470': 'Loup City',
  '3129645': 'Lushton',
  '3129715': 'Lyman',
  '3129750': 'Lynch',
  '3129855': 'Lyons',
  '3129925': 'McCook',
  '3129960': 'McCool Junction',
  '3130030': 'McGrew',
  '3130065': 'McLean',
  '3130170': 'Macy',
  '3130240': 'Madison',
  '3130275': 'Madrid',
  '3130310': 'Magnet',
  '3130345': 'Malcolm',
  '3130380': 'Malmo',
  '3130415': 'Manley',
  '3130730': 'Marquette',
  '3130835': 'Martell',
  '3130905': 'Martin',
  '3130940': 'Martinsburg',
  '3131045': 'Maskell',
  '3131115': 'Mason City',
  '3131150': 'Max CDP',
  '3131220': 'Maxwell',
  '3131325': 'Maywood',
  '3131395': 'Mead',
  '3131465': 'Meadow Grove',
  '3131570': 'Melbeta',
  '3131605': 'Melia',
  '3131640': 'Memphis',
  '3131780': 'Merna',
  '3131815': 'Merriman',
  '3132060': 'Milford',
  '3132130': 'Miller',
  '3132200': 'Milligan',
  '3132305': 'Minatare',
  '3132340': 'Minden',
  '3132410': 'Mitchell',
  '3132550': 'Monowi',
  '3132585': 'Monroe',
  '3132760': 'Moorefield',
  '3132830': 'Morrill',
  '3132865': 'Morse Bluff',
  '3133250': 'Mullen',
  '3133320': 'Murdock',
  '3133425': 'Murray',
  '3133530': 'Naper',
  '3133565': 'Naponee',
  '3133705': 'Nebraska City',
  '3133740': 'Nehawka',
  '3133775': 'Neligh',
  '3133880': 'Nelson',
  '3133950': 'Nemaha',
  '3133985': 'Nenzel',
  '3134090': 'Newcastle',
  '3134230': 'Newman Grove',
  '3134265': 'Newport',
  '3134300': 'Nickerson',
  '3134370': 'Niobrara',
  '3134545': 'Nora',
  '3134615': 'Norfolk',
  '3134650': 'Norman',
  '3134720': 'North Bend',
  '3134825': 'North Loup',
  '3135000': 'North Platte',
  '3135245': 'Oak',
  '3135385': 'Oakdale',
  '3135490': 'Oakland',
  '3135560': 'Obert',
  '3135665': 'Oconto',
  '3135700': 'Octavia',
  '3135735': 'Odell',
  '3135770': 'Odessa',
  '3135875': 'Offutt AFB',
  '3135980': 'Ogallala',
  '3136015': 'Ohiowa',
  '3137000': 'Omaha',
  '3137105': 'O\'Neill',
  '3137140': 'Ong',
  '3137210': 'Orchard',
  '3137280': 'Ord',
  '3137420': 'Orleans',
  '3137525': 'Osceola',
  '3137560': 'Oshkosh',
  '3137595': 'Osmond',
  '3137630': 'Otoe',
  '3137735': 'Overland',
  '3137770': 'Overton',
  '3137910': 'Oxford',
  '3138085': 'Page',
  '3138130': 'Palisade',
  '3138160': 'Palmer',
  '3138190': 'Palmyra',
  '3138225': 'Panama',
  '3138295': 'Papillion',
  '3138365': 'Parks',
  '3138575': 'Pawnee City',
  '3138610': 'Paxton',
  '3138750': 'Pender',
  '3138960': 'Peru',
  '3138995': 'Petersburg',
  '3139030': 'Phillips',
  '3139065': 'Pickrell',
  '3139100': 'Pierce',
  '3139135': 'Pilger',
  '3139170': 'Plainview',
  '3139310': 'Platte Center',
  '3139345': 'Plattsmouth',
  '3139380': 'Pleasant Dale',
  '3139450': 'Pleasanton',
  '3139590': 'Plymouth',
  '3139660': 'Polk',
  '3139695': 'Ponca',
  '3139835': 'Poole',
  '3139870': 'Potter',
  '3139975': 'Prague',
  '3140255': 'Prairie Home',
  '3140325': 'Preston',
  '3140360': 'Primrose',
  '3140395': 'Princeton CDP',
  '3140430': 'Prosser',
  '3140535': 'Raeville',
  '3140570': 'Ragan',
  '3140605': 'Ralston',
  '3140675': 'Randolph',
  '3140710': 'Ravenna',
  '3140780': 'Raymond',
  '3140920': 'Red Cloud',
  '3141130': 'Republican City',
  '3141235': 'Reynolds',
  '3141340': 'Richfield',
  '3141375': 'Richland',
  '3141480': 'Rising City',
  '3141515': 'Riverdale',
  '3141760': 'Riverton',
  '3141830': 'Roca',
  '3142075': 'Rockville',
  '3142145': 'Rogers',
  '3142250': 'Rosalie',
  '3142285': 'Roscoe CDP',
  '3142355': 'Roseland',
  '3142495': 'Royal',
  '3142670': 'Rulo',
  '3142775': 'Rushville',
  '3142810': 'Ruskin',
  '3143055': 'St. Edward',
  '3143090': 'St. Helena',
  '3143160': 'St. Libory',
  '3143265': 'St. Paul',
  '3143370': 'Salem',
  '3143475': 'Santee',
  '3143650': 'Sarben',
  '3143685': 'Sargent',
  '3143755': 'Saronville',
  '3144035': 'Schuyler',
  '3144070': 'Scotia',
  '3144245': 'Scottsbluff',
  '3144280': 'Scribner',
  '3144385': 'Seneca CDP',
  '3144420': 'Seward',
  '3144595': 'Shelby',
  '3144700': 'Shelton',
  '3145085': 'Shickley',
  '3145190': 'Sholes',
  '3145225': 'Shubert',
  '3145295': 'Sidney',
  '3145400': 'Silver Creek',
  '3145575': 'Smithfield',
  '3145610': 'Snyder',
  '3145680': 'South Bend',
  '3146030': 'South Sioux City',
  '3146135': 'Spalding',
  '3146275': 'Spencer',
  '3146380': 'Sprague',
  '3146520': 'Springfield',
  '3146625': 'Springview',
  '3146695': 'Stamford',
  '3146800': 'Stanton',
  '3146835': 'Staplehurst',
  '3146870': 'Stapleton',
  '3147010': 'Steele City',
  '3147080': 'Steinauer',
  '3147115': 'Stella',
  '3147150': 'Sterling',
  '3147220': 'Stockham',
  '3147290': 'Stockville',
  '3147360': 'Strang',
  '3147395': 'Stratton',
  '3147465': 'Stromsburg',
  '3147500': 'Stuart',
  '3147675': 'Sumner',
  '3147745': 'Sunol CDP',
  '3147815': 'Superior',
  '3147850': 'Surprise',
  '3147920': 'Sutherland',
  '3147955': 'Sutton',
  '3148060': 'Swanton',
  '3148235': 'Syracuse',
  '3148270': 'Table Rock',
  '3148305': 'Talmage',
  '3148340': 'Tamora',
  '3148410': 'Tarnov',
  '3148445': 'Taylor',
  '3148480': 'Tecumseh',
  '3148515': 'Tekamah',
  '3148585': 'Terrytown',
  '3148690': 'Thayer',
  '3148760': 'Thedford',
  '3148900': 'Thurston',
  '3148935': 'Tilden',
  '3149005': 'Tobias',
  '3149145': 'Trenton',
  '3149285': 'Trumbull',
  '3149320': 'Tryon',
  '3149425': 'Uehling',
  '3149460': 'Ulysses',
  '3149530': 'Unadilla',
  '3149635': 'Union',
  '3149880': 'Upland',
  '3149915': 'Utica',
  '3149950': 'Valentine',
  '3150020': 'Valley',
  '3150125': 'Valparaiso',
  '3150230': 'Venango',
  '3150265': 'Venice',
  '3150335': 'Verdel',
  '3150370': 'Verdigre',
  '3150510': 'Verdon',
  '3150790': 'Virginia',
  '3150895': 'Waco',
  '3150965': 'Wahoo',
  '3151070': 'Wakefield',
  '3151175': 'Wallace',
  '3151245': 'Walthill',
  '3151280': 'Walton',
  '3151350': 'Wann',
  '3151595': 'Washington',
  '3151630': 'Waterbury',
  '3151665': 'Waterloo',
  '3151700': 'Wauneta',
  '3151735': 'Wausa',
  '3151770': 'Waverly',
  '3151840': 'Wayne',
  '3152015': 'Weeping Water',
  '3152085': 'Wellfleet',
  '3152295': 'Western',
  '3152330': 'Westerville',
  '3152540': 'Weston',
  '3152575': 'West Point',
  '3152855': 'White Clay',
  '3152925': 'Whitney',
  '3152960': 'Wilber',
  '3152995': 'Wilcox',
  '3153205': 'Willow Island',
  '3153240': 'Wilsonville',
  '3153275': 'Winnebago',
  '3153345': 'Winnetoon',
  '3153380': 'Winside',
  '3153415': 'Winslow',
  '3153450': 'Wisner',
  '3153520': 'Wolbach',
  '3153555': 'Wood Lake',
  '3153575': 'Woodland Hills',
  '3153580': 'Woodland Park',
  '3153660': 'Wood River',
  '3153835': 'Wymore',
  '3153905': 'Wynot',
  '3154020': 'Yankee Hill',
  '3154045': 'York',
  '3154115': 'Yutan',
};

/**
 * 2026-12-18 (Census Tract / QCT page-title bug): an 11-digit tract FIPS (state+county+tract,
 * e.g. "31055000200") splits into a real, human-readable location -- state+county FIPS
 * ("31055" -> Douglas County) plus a tract number (the trailing 6 digits, conventionally an
 * implied 2-decimal number: "000200" -> tract "2", "094200" -> tract "942"). Resolving this
 * instead of just the county means a tract-specific search no longer looks like a countywide
 * one.
 */
function resolveTractName(fips11: string): string {
  const stateCounty = fips11.slice(0, 5);
  const tractCode = fips11.slice(5);
  const county = COUNTY_NAMES[stateCounty];
  const tractNumRaw = Number(tractCode);
  const tractLabel = Number.isFinite(tractNumRaw)
    ? (tractNumRaw % 100 === 0 ? String(tractNumRaw / 100) : (tractNumRaw / 100).toFixed(2))
    : tractCode;
  return county ? `Census Tract ${tractLabel}, ${county}` : `Census Tract ${tractLabel} (FIPS ${fips11})`;
}

/** The id the place shards, geo_crosswalk.json and /results use for a place name: "Omaha" -> city_omaha, "St. Libory CDP" -> city_st._libory_cdp
 *  (runs of whitespace or ':' -> '_', lower-cased; lib/geo-shard.ts placeSlug is the same rule). */
const placeIdOfName = (name: string): string => `city_${name.replace(/[\s:]+/g, '_').toLowerCase()}`;

/** A place whose reader name is not the name its shard / crosswalk id was built from: Boys Town (3106015) reads "Boys Town" but its machine key
 *  stays city_boys (geo_crosswalk.json name "Boys, NE", display_name "Boys Town, NE"), because 5,627 "City:Boys" rows and the shards are keyed on it. */
const PLACE_ID_BY_CODE: Record<string, string> = { '3106015': 'city_boys' };
const placeIdOfCode = (code: string, name: string): string => PLACE_ID_BY_CODE[code] ?? placeIdOfName(name);

/**
 * Census-designated places and other crosswalk places that have no Census place code in geo_place_bridge.json (28 CDPs and
 * the retired "Boys Town" twin id, city_boys_town; the village itself is 3106015 -> "Boys Town" and keeps the machine key city_boys), so PLACE_NAMES cannot name them. Spelled as geo_crosswalk.json spells them (without ", NE").
 * __tests__/results-place-fips-name.test.ts compares every crosswalk place with resolveGeoName, so a new place that is
 * missing here fails there instead of showing a title-cased slug.
 */
const UNCODED_PLACE_NAMES: string[] = [
  'Archer CDP', 'Aten CDP', 'Belmar CDP', 'Bow Valley CDP', 'Boys Town', 'Chalco CDP', 'Cheney CDP', 'Fontanelle CDP', 'Glenwood CDP',
  'Harrisburg CDP', 'Holmesville CDP', 'Inavale CDP', 'Keystone CDP', 'King Lake CDP', 'Lakeview CDP', 'Martell CDP', 'Martin CDP',
  'Melia CDP', 'Odessa CDP', 'Offutt AFB CDP', 'Overland CDP', 'St. Libory CDP', 'Tryon CDP', 'Venice CDP', 'Walton CDP', 'Wann CDP',
  'Woodland Hills CDP', 'Woodland Park CDP', 'Yankee Hill CDP',
];

let placeNameByIdCache: Map<string, string> | null = null;
/** Place name for a place id ("city_mccook" -> "McCook"), or undefined for an id the tables do not know. */
function placeNameById(id: string): string | undefined {
  if (!placeNameByIdCache) {
    placeNameByIdCache = new Map();
    for (const [code, name] of Object.entries(PLACE_NAMES)) placeNameByIdCache.set(placeIdOfCode(code, name), name);
    for (const name of UNCODED_PLACE_NAMES) placeNameByIdCache.set(placeIdOfName(name), name);
  }
  return placeNameByIdCache.get(id.toLowerCase());
}

/**
 * The place id (public/data/geo_shards/place/<id>.json, geo_crosswalk.json) for a 7-digit Nebraska place code, or null for
 * anything else, including a 7-digit code that is not a Nebraska place. geo_place_bridge.json (embedded as PLACE_NAMES)
 * is the authority: Omaha 3137000 -> city_omaha, Lincoln 3128000 -> city_lincoln.
 */
export function placeShardIdForFips(fips: string): string | null {
  const code = (fips ?? '').trim();
  if (!/^\d{7}$/.test(code)) return null;
  const name = PLACE_NAMES[code];
  return name ? placeIdOfCode(code, name) : null;
}

export function resolveGeoName(rawGeoId: string, geoType?: string): string {
  if (!rawGeoId) return '';
  // a pooled rural / urban area (shard level 'region'): its own name, never a place name
  const poolKey = pooledAreaKey(rawGeoId, geoType);
  if (poolKey) return pooledAreaLabel(poolKey) ?? '';
  // 2026-12-18 (Census Tract / QCT page-title bug): checked before the generic ">5-digit FIPS"
  // truncation below, which was built for a different purpose (search-sidebar.tsx's fixed
  // National/CBSA geo ids) and silently ate every tract/QCT id's trailing 6 digits, truncating
  // an 11-digit tract FIPS to its first 5 (the county) and showing just the county name --
  // confirmed live: a Census Tract or QCT search for one specific tract rendered the page title
  // "Douglas County, Nebraska", indistinguishable from an actual countywide search. Also strips
  // a literal "QCT:" prefix (the format public/data/geo_qct_crosswalk.json's own geography_id
  // field uses) so a QCT id copied from that file, rather than typed in the bare-FIPS format
  // search-sidebar.tsx's own placeholder asks for, still resolves to a real name instead of
  // rendering completely unresolved ("QCT:31043094200" verbatim, confirmed live) — the data
  // mismatch itself is handled separately in search-sidebar.tsx and components/results-client.tsx.
  if (geoType === 'census_tract' || geoType === 'tract' || geoType === 'qct') {
    const bareFips = rawGeoId.replace(/^QCT:/i, '');
    if (/^\d{11}$/.test(bareFips)) return resolveTractName(bareFips);
  }
  // 2026-12-17: added while wiring search-sidebar.tsx's new 'National (US)' and 'Metro Area
  // (CBSA)' Search options -- this function previously guessed the geography TYPE purely from
  // the shape of rawGeoId (digit count, prefix, etc.), with no access to the geoType URL param
  // at all. Their fixed geo ids (search-sidebar.tsx's FIXED_GEO_IDS) are all-digit and longer
  // than 5 chars, which the generic fallback below truncates to the first 5 digits and
  // misreads as a ZIP code -- confirmed live, geo=1000000000000000&geoType=us rendered the page
  // title "ZIP Code 10000, Nebraska" instead of "United States". Checking geoType first avoids
  // touching any of the existing shape-based heuristics for the geo types that already worked.
  // Only one real CBSA exists in this dataset (Omaha-Council Bluffs, confirmed by scanning every
  // wired file's geo_type=='3' rows), so this is a fixed name for now, same as 'NE' below.
  // an 11-digit Nebraska id with no geoType is a census tract (a county is 5 digits), so the title names the tract,
  // not the county its first five digits would truncate to
  if (!geoType && /^31\d{9}$/.test(rawGeoId)) return resolveTractName(rawGeoId);
  // RES-1: a 7-digit Nebraska place FIPS (e.g. 3137000 = Omaha) names the place. Must come before the IPUMS
  // truncation below: 97 place FIPS start with five digits that are a county FIPS (Agnew 3100380 starts 31003 =
  // Antelope County), so truncating would have named the place as that county.
  if (/^\d{7}$/.test(rawGeoId) && (!geoType || /^(place|city|cdp)$/i.test(geoType)) && PLACE_NAMES[rawGeoId]) {
    return `${PLACE_NAMES[rawGeoId]}, Nebraska`;
  }
  if (geoType === 'us' || geoType === 'national') return 'United States';
  if (geoType === 'cbsa') return 'Omaha-Council Bluffs, NE-IA Metro Area';
  if (rawGeoId === 'NE' || rawGeoId === '31') return 'Nebraska (Statewide)';
  // Normalize IPUMS long FIPS (>5 all-digit chars) to standard 5-char county FIPS
  // (only when those five digits really are a Nebraska county: an unrecognised 6-digit id such as 123456 must not
  // be renamed "ZIP Code 12345")
  const geoId = rawGeoId.length > 5 && /^\d+$/.test(rawGeoId) && COUNTY_NAMES[rawGeoId.substring(0, 5)] ? rawGeoId.substring(0, 5) : rawGeoId;
  const county = COUNTY_NAMES[geoId];
  if (county) return county;
  if (/^\d{5}$/.test(geoId)) return `ZIP Code ${geoId}, Nebraska`;
  if (geoId.startsWith('City:')) {
    const cityName = geoId.slice(5).trim();
    return `${cityName}, Nebraska`;
  }
  // city_omaha → "Omaha, Nebraska" (geo_crosswalk place IDs). The name comes from the tables, not from title-casing the
  // slug, which flattened "Archer CDP" to "Archer Cdp" and "McCook" to "Mccook".
  if (/^city_/i.test(geoId)) {
    const known = placeNameById(geoId);
    if (known) return `${known}, Nebraska`;
    const cityName = geoId.slice(5).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).replace(/\bCdp$/, 'CDP');
    return `${cityName}, Nebraska`;
  }
  // Plain-text geo params: lowercase city names (geo=omaha) or county names (geo=douglas).
  // These come from ?geo=omaha&geoType=city or ?geo=douglas&geoType=county URL patterns.
  if (/^[a-z][a-z\s'-]*$/i.test(geoId)) {
    const lowerGeoId = geoId.toLowerCase().trim();
    // Check Nebraska county names (e.g. "douglas" → "Douglas County, Nebraska")
    for (const countyFull of Object.values(COUNTY_NAMES)) {
      const countyNameOnly = countyFull.split(' County')[0].toLowerCase();
      if (
        lowerGeoId === countyNameOnly ||
        lowerGeoId === countyNameOnly + ' county' ||
        lowerGeoId === countyNameOnly + ' county, nebraska'
      ) {
        return countyFull;
      }
    }
    // Not a county — assume it is a city name, title-case it
    const titled = geoId.trim().replace(/\b\w/g, c => c.toUpperCase());
    return `${titled}, Nebraska`;
  }
  return rawGeoId;
}

let countyNameKeys: Set<string> | null = null;
/** Lower-cased county names without the word County ("douglas", "keya paha"). */
function isCountyName(lower: string): boolean {
  if (!countyNameKeys) countyNameKeys = new Set(Object.values(COUNTY_NAMES).map((full) => full.split(' County')[0].toLowerCase()));
  return countyNameKeys.has(lower.replace(/ county$/, ''));
}

/**
 * Whether a /results geo value names a real place, as opposed to a value resolveGeoName would still dress up as a name (any plain word
 * becomes "<Word>, Nebraska", any five digits "ZIP Code <digits>, Nebraska"). True for: the state (NE or 31, or geoType state with those); the
 * fixed national / metro ids (geoType us, national, cbsa, msa); a Nebraska county FIPS or name; a Nebraska ZIP (geo_crosswalk.json ZCTAs plus
 * every ZIP with a data shard); an 11-digit census or QCT tract id that exists; a 7-digit Nebraska place code (geo_place_bridge.json); a place id
 * (city_omaha) or a place name typed in Search (Omaha, City:Omaha, Omaha, NE) that is a place of geo_crosswalk.json. Anything else, an empty
 * value, a very long one and markup included, is not a place: the page must not name it in the title or the heading.
 * Tables: COUNTY_NAMES and PLACE_NAMES above, KNOWN_ZCTAS and KNOWN_TRACTS (lib/known-geo-ids.ts), each checked against public/data by tests.
 */
export function isKnownGeo(rawGeo: string, geoType?: string): boolean {
  // a repeated query parameter (?geo=a&geo=b) arrives as an array: that is no place either
  const g = (typeof rawGeo === 'string' ? rawGeo : '').trim().replace(/\s+/g, ' ');
  const t = (typeof geoType === 'string' ? geoType : '').trim().toLowerCase();
  if (!g || g.length > 80) return false;
  if (/^(NE|31)$/i.test(g)) return true;
  if (t === 'state') return false;
  // a pooled rural / urban area is a geography /results can show (lib/pooled-areas.ts); its id is never a place or a name
  if (/^rural_pool[_:]/i.test(g)) return pooledAreaKey(g, t) !== null;
  const bare = g.replace(/^QCT:/i, '');
  if (/^\d+$/.test(bare)) {
    if (/^(us|national|cbsa|msa)$/.test(t)) return true;
    if (bare !== g && !/^\d{11}$/.test(bare)) return false;
    if (/^\d{5}$/.test(bare)) return COUNTY_NAMES[bare] !== undefined || KNOWN_ZCTAS.has(bare);
    if (/^\d{7}$/.test(bare)) return placeShardIdForFips(bare) !== null;
    if (/^\d{11}$/.test(bare)) return KNOWN_TRACTS.has(bare);
    return false;
  }
  // parentheses: the place id city_howard_city_(boelus) is in the crosswalk
  if (!/^[A-Za-z][A-Za-z0-9 .:'_,()-]*$/.test(g)) return false;
  if (/^city_/i.test(g)) return placeNameById(g) !== undefined;
  const name = g.replace(/^city:\s*/i, '').replace(/,\s*(NE|Nebraska)$/i, '').trim();
  if (!name) return false;
  return placeNameById(placeIdOfName(name)) !== undefined || isCountyName(name.toLowerCase());
}
