export type MapId = 'kerrera' | 'fastnet' | 'stbarth' | 'solent';

export const FASTNET_ROCK_POS = { x: -215.1, z: 5663.0 } as const;

export const SOLENT_LANDMARKS = {
  arenaCenter: { x: -1411.8, z: -727.9 },
  spitheadStart: { x: 4714.2, z: 385.9 },
  spitbankFort: { x: 6745.3, z: -400.5 },
  nomanslandFort: { x: 7097.3, z: 2781.1 },
  horseSandFort: { x: 8632.3, z: 1657.6 },
  cowesRys: { x: -7389.5, z: -124.6, h: 1.75 },
  spinnakerTower: { x: 6154.1, z: -3456.6, h: 4.68 },
  southseaCastle: { x: 7560.7, z: -1502.9, h: 4.61 },
} as const;

export const CLYDE_LANDMARKS = {
  littleCumbraeLight: { x: 10570.4, z: 10477.1, h: 23.42 },
  towardPointLight: { x: 9732.3, z: -5266.4, h: 3.61 },
  fairlieFife: { x: 17469.3, z: 6346.4, h: 2.58 },
  largsHaven: { x: 17231.7, z: 4359.3, h: 1.55 },
  tarbertQuay: { x: -17347.8, z: -5550.1 },
  rothesayBay: { x: 5160.2, z: -2780.2 },
  portBannatyne: { x: 3539.3, z: -5283.3 },
} as const;

export interface CovePOI {
  id: string;
  name: string;
  nameEn: string;
  subtitle: string;
  subtitleEn: string;
  x: number;
  z: number;
  kind: 'anchorage' | 'lighthouse' | 'headland' | 'hazard' | 'harbor';
  idealDepth: number;
}

export interface StartLocation {
  id: string;
  name: string;
  nameEn: string;
  shortLabel: string;
  shortLabelEn: string;
  subtitle: string;
  subtitleEn: string;
  x: number;
  z: number;
  heading: number;
  sailHoist: number;
  anchorMode: 'UNDERWAY' | 'ANCHORED' | 'MOORED';
}

export interface ChannelBuoySpec {
  x: number;
  z: number;
  color: number;
  radius: number;
}

export interface HarborAABB {
  label: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  restitution: number;
}

export interface HarborCapsule {
  label: string;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  radius: number;
  restitution: number;
}

export interface MooringZone {
  name: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  pushX: number;
  pushZ: number;
}

export interface MapConfig {
  id: MapId;
  name: string;
  nameEn: string;
  shortName: string;
  shortNameEn: string;
  subtitle: string;
  subtitleEn: string;
  worldHalfSize: number;
  demRes: number;
  demMinH: number;
  demMaxH: number;
  demUrl: string;
  orthoUrl: string | null;
  isFreshwater: boolean;
  isTropical?: boolean;
  defaultStartId: string;
  obstacleBoundsCenter: { x: number; z: number; radius: number };
  startLocations: StartLocation[];
  pois: CovePOI[];
  buoys: readonly ChannelBuoySpec[];
  aabbs: readonly HarborAABB[];
  capsules: readonly HarborCapsule[];
  mooringZones: readonly MooringZone[];
}

export const HARBOR = {
  quayX: 460,
  quayZ: -960,
  quayHalfZ: 88,
  pontoonStartX: 460,
  pontoonEndX: 406,
  pontoonZ: -960,
  pontoonHalfWidth: 2.3,
  deckY: 1.05,
  berthX: 428,
  berthZ: -955.2,
  berthHeading: -Math.PI / 2,
} as const;

// Firth of Clyde, Scotland 1:1 (Origin: 55.8150° N, -5.1350° W, 42 km x 42 km)
// Keeps internal MapId 'kerrera' for seamless saved-session & multiplayer compatibility.
const KERRERA_CONFIG: MapConfig = {
  id: 'kerrera',
  name: 'Écosse — Firth of Clyde (Fairlie, Largs & Tarbert)',
  nameEn: 'Scotland — Firth of Clyde (Fairlie, Largs & Tarbert)',
  shortName: 'Écosse · Firth of Clyde',
  shortNameEn: 'Scotland · Firth of Clyde',
  subtitle: 'Échelle 1:1 — Fairlie (chantiers Fife), Largs, Bute, Kyles, Tarbert & Arran',
  subtitleEn: '1:1 Scale — Fairlie (Fife Yard), Largs, Bute, Kyles, Tarbert & Arran',
  worldHalfSize: 21000,
  demRes: 2048,
  demMinH: -90.0,
  demMaxH: 880.0,
  demUrl: './textures/clyde_dem.png?v=2',
  orthoUrl: './textures/clyde_ortho.jpg?v=2',
  isFreshwater: false,
  defaultStartId: 'fairlie-largs',
  obstacleBoundsCenter: { x: 0, z: 0, radius: 21000 },
  startLocations: [
    {
      id: 'fairlie-largs',
      name: 'Fairlie & Largs — Chantiers Fife (Sous voiles)',
      nameEn: 'Fairlie & Largs — Fife Yard (Under Sail)',
      shortLabel: 'Fairlie & Largs',
      shortLabelEn: 'Fairlie & Largs',
      subtitle: 'Chenal de Largs entre Fairlie (berceau William Fife) & Great Cumbrae',
      subtitleEn: 'Largs Channel between Fairlie (William Fife yard) & Great Cumbrae',
      x: 15706.4,
      z: 4565.2,
      heading: -0.25,
      sailHoist: 1.0,
      anchorMode: 'UNDERWAY',
    },
    {
      id: 'tarbert-loch-fyne',
      name: 'Tarbert · Loch Fyne (Scottish Series)',
      nameEn: 'Tarbert · Loch Fyne (Scottish Series)',
      shortLabel: 'Tarbert (Loch Fyne)',
      shortLabelEn: 'Tarbert (Loch Fyne)',
      subtitle: 'Devant la passe d’East Loch Tarbert, cœur des régates écossaises',
      subtitleEn: 'Off East Loch Tarbert entrance, heart of the Scottish Series',
      x: -15193.5,
      z: -5775.8,
      heading: 1.75,
      sailHoist: 1.0,
      anchorMode: 'UNDERWAY',
    },
    {
      id: 'rothesay-bannatyne',
      name: 'Rothesay & Port Bannatyne · Bute (Mouillage)',
      nameEn: 'Rothesay & Port Bannatyne · Bute (Anchorage)',
      shortLabel: 'Rothesay & Bute',
      shortLabelEn: 'Rothesay & Bute',
      subtitle: 'Baies de Rothesay & Kames Bay (chantier Silvers) face à Toward Point',
      subtitleEn: 'Rothesay & Kames Bay (Silvers yard) looking towards Toward Point',
      x: 5057.6,
      z: -4401.1,
      heading: 2.35,
      sailHoist: 0,
      anchorMode: 'ANCHORED',
    },
    {
      id: 'kyles-of-bute',
      name: 'Kyles of Bute · Tighnabruaich (Sous voiles)',
      nameEn: 'Kyles of Bute · Tighnabruaich (Under Sail)',
      shortLabel: 'Kyles of Bute',
      shortLabelEn: 'Kyles of Bute',
      subtitle: 'Navigation spectaculaire dans le détroit abrité entre Bute & Cowal',
      subtitleEn: 'Scenic sheltered strait sailing between Bute & the Cowal hills',
      x: -5119.2,
      z: -9345.9,
      heading: 2.75,
      sailHoist: 1.0,
      anchorMode: 'UNDERWAY',
    },
    {
      id: 'lochranza-arran',
      name: 'Lochranza · Île d’Arran (Mouillage)',
      nameEn: 'Lochranza · Isle of Arran (Anchorage)',
      shortLabel: 'Lochranza (Arran)',
      shortLabelEn: 'Lochranza (Arran)',
      subtitle: 'Mouillage au pied des sommets d’Arran (830 m) & du château de Lochranza',
      subtitleEn: 'Anchorage beneath North Arran peaks (830 m) & Lochranza Castle',
      x: -10392.3,
      z: 11295.1,
      heading: 0.45,
      sailHoist: 0,
      anchorMode: 'ANCHORED',
    },
  ],
  pois: [
    { id: 'fairlie-fife', name: 'Fairlie (Chantier William Fife)', nameEn: 'Fairlie (William Fife Yard)', subtitle: 'Berceau mythique de Mariquita, Moonbeam & Viola', subtitleEn: 'Historic birthplace of Mariquita, Moonbeam & Viola', x: 17419.3, z: 6346.4, kind: 'harbor', idealDepth: 7 },
    { id: 'largs-haven', name: 'Largs Yacht Haven', nameEn: 'Largs Yacht Haven', subtitle: 'Port d’attache des grands rassemblements classiques', subtitleEn: 'Home marina for classic Clyde yacht regattas', x: 17231.7, z: 4509.3, kind: 'harbor', idealDepth: 7 },
    { id: 'millport-cumbrae', name: 'Millport (Great Cumbrae)', nameEn: 'Millport (Great Cumbrae)', subtitle: 'Baie abritée au sud de Great Cumbrae', subtitleEn: 'Sheltered bay on the south shore of Great Cumbrae', x: 13041.1, z: 7181.4, kind: 'anchorage', idealDepth: 12 },
    { id: 'little-cumbrae-light', name: 'Phare de Little Cumbrae', nameEn: 'Little Cumbrae Lighthouse', subtitle: 'Phare historique gardant le grand chenal du Clyde', subtitleEn: 'Historic lighthouse guarding the main Clyde fairway', x: 10570.4, z: 10477.1, kind: 'lighthouse', idealDepth: 0 },
    { id: 'toward-point-light', name: 'Phare de Toward Point', nameEn: 'Toward Point Lighthouse', subtitle: 'Feu blanc à l’entrée de Rothesay & des Kyles of Bute', subtitleEn: 'Whitewashed lighthouse marking Rothesay & Kyles entrance', x: 9732.3, z: -5266.4, kind: 'lighthouse', idealDepth: 0 },
    { id: 'rothesay-bay', name: 'Rothesay Bay (Île de Bute)', nameEn: 'Rothesay Bay (Isle of Bute)', subtitle: 'Escale historique victorienne très prisée des voiliers en bois', subtitleEn: 'Historic Victorian harbour beloved by wooden yachts', x: 5160.1, z: -2783.5, kind: 'harbor', idealDepth: 11 },
    { id: 'port-bannatyne', name: 'Port Bannatyne (Kames Bay)', nameEn: 'Port Bannatyne (Kames Bay)', subtitle: 'Chantier traditionnel Silvers & baie abritée sur Bute', subtitleEn: 'Traditional Silvers boatyard & sheltered bay on Bute', x: 3533.9, z: -5288.6, kind: 'harbor', idealDepth: 12 },
    { id: 'kyles-colintraive', name: 'Kyles of Bute (Burnt Islands)', nameEn: 'Kyles of Bute (Burnt Islands)', subtitle: 'Passe spectaculaire entre l’île de Bute et Cowal', subtitleEn: 'Dramatic narrows between Isle of Bute and Cowal', x: -2283.0, z: -12303.1, kind: 'headland', idealDepth: 14 },
    { id: 'tarbert-loch-fyne', name: 'Tarbert (Loch Fyne, Argyll)', nameEn: 'Tarbert (Loch Fyne, Argyll)', subtitle: 'Crique abritée & cœur festif de la Scottish Series', subtitleEn: 'Sheltered fishing harbour & home of the Scottish Series', x: -17356.8, z: -5544.7, kind: 'harbor', idealDepth: 11 },
    { id: 'lochranza-arran', name: 'Lochranza (Île d’Arran)', nameEn: 'Lochranza (Isle of Arran)', subtitle: 'Baie encaissée au pied des montagnes du nord d’Arran', subtitleEn: 'Mountain-backed anchorage on North Arran', x: -9757.3, z: 12080.4, kind: 'anchorage', idealDepth: 9 },
  ],
  buoys: [
    // East Loch Tarbert harbour entrance channel
    { x: -16220, z: -5620, color: 0xb82924, radius: 1.35 },
    { x: -16260, z: -5785, color: 0x1e7a48, radius: 1.35 },
    // Largs Yacht Haven & Fairlie approach
    { x: 16820, z: 4430, color: 0x1e7a48, radius: 1.35 },
    { x: 16820, z: 4600, color: 0xb82924, radius: 1.35 },
    // Rothesay / Port Bannatyne fairway
    { x: 4720, z: -4880, color: 0xb82924, radius: 1.35 },
    { x: 5460, z: -3420, color: 0x1e7a48, radius: 1.35 },
    // Kyles of Bute (Burnt Islands narrows)
    { x: -2240, z: -12230, color: 0xb82924, radius: 1.35 },
    { x: -2340, z: -12365, color: 0x1e7a48, radius: 1.35 },
  ],
  aabbs: [],
  capsules: [],
  mooringZones: [],
};

// Fastnet Rock & South-West Ireland 1:1 (Origin: 51.4400° N, -9.6000° W, 38 km x 38 km)
const FASTNET_CONFIG: MapConfig = {
  id: 'fastnet',
  name: 'Irlande — Fastnet Rock & West Cork',
  nameEn: 'Ireland — Fastnet Rock & West Cork',
  shortName: 'Irlande · Fastnet',
  shortNameEn: 'Ireland · Fastnet',
  subtitle: 'Échelle 1:1 — Fastnet Rock (54 m), Cape Clear, Mizen Head, Crookhaven & Baltimore',
  subtitleEn: '1:1 Scale — Fastnet Rock (54 m), Cape Clear, Mizen Head, Crookhaven & Baltimore',
  worldHalfSize: 19000,
  demRes: 2048,
  demMinH: -70.0,
  demMaxH: 440.0,
  demUrl: './textures/fastnet_dem.png',
  orthoUrl: './textures/fastnet_ortho.jpg',
  isFreshwater: false,
  defaultStartId: 'fastnet-approach',
  obstacleBoundsCenter: { x: 0, z: 0, radius: 19000 },
  startLocations: [
    {
      id: 'fastnet-approach',
      name: 'Approche du Fastnet (Sous voiles)',
      nameEn: 'Fastnet Approach (Under Sail)',
      shortLabel: 'Approche Fastnet',
      shortLabelEn: 'Fastnet Approach',
      subtitle: 'À 1.3 NM au SE du phare de Fastnet Rock, cap sur le rocher',
      subtitleEn: '1.3 NM SE of Fastnet Rock Lighthouse, standing in towards the Rock',
      x: 1434.9,
      z: 7413.0,
      heading: -0.73,
      sailHoist: 1.0,
      anchorMode: 'UNDERWAY',
    },
    {
      id: 'cape-clear-north',
      name: 'Cape Clear — North Harbour (Ponton)',
      nameEn: 'Cape Clear — North Harbour (Pontoon)',
      shortLabel: 'Cape Clear (Nord)',
      shortLabelEn: 'Cape Clear (North)',
      subtitle: 'Amarré au ponton de Trawkieran (~4 NM au NE du Fastnet)',
      subtitleEn: 'Moored at Trawkieran pontoon (~4 NM NE of the Fastnet)',
      x: 7114.0,
      z: -610.6,
      heading: -Math.PI / 2,
      sailHoist: 0,
      anchorMode: 'MOORED',
    },
    {
      id: 'cape-clear-south',
      name: 'Cape Clear — South Harbour (Mouillage)',
      nameEn: 'Cape Clear — South Harbour (Anchorage)',
      shortLabel: 'Cape Clear (Sud)',
      shortLabelEn: 'Cape Clear (South)',
      subtitle: 'Crique abritée face au Fastnet (~3.5 NM, 10 m)',
      subtitleEn: 'Sheltered anchorage overlooking the Fastnet (~3.5 NM, 10 m)',
      x: 6729.4,
      z: 1308.7,
      heading: 2.85,
      sailHoist: 0,
      anchorMode: 'ANCHORED',
    },
    {
      id: 'crookhaven',
      name: 'Crookhaven Bay (Péninsule de Mizen)',
      nameEn: 'Crookhaven Bay (Mizen Peninsula)',
      shortLabel: 'Crookhaven',
      shortLabelEn: 'Crookhaven',
      subtitle: 'Havre historique des coureurs du Fastnet (~7 NM NO, 9.5 m)',
      subtitleEn: 'Historic Fastnet Race haven (~7 NM NW, 9.5 m)',
      x: -8214.5,
      z: -3425.0,
      heading: 1.55,
      sailHoist: 0,
      anchorMode: 'ANCHORED',
    },
    {
      id: 'baltimore',
      name: 'Baltimore Sound & Beacon (Sous voiles)',
      nameEn: 'Baltimore Sound & Beacon (Under Sail)',
      shortLabel: 'Baltimore',
      shortLabelEn: 'Baltimore',
      subtitle: 'Devant Sherkin Island & le célèbre amer blanc de Baltimore',
      subtitleEn: 'Off Sherkin Island & the iconic white Baltimore Beacon',
      x: 14563.3,
      z: -3517.8,
      heading: 3.35,
      sailHoist: 1.0,
      anchorMode: 'UNDERWAY',
    },
  ],
  pois: [
    { id: 'fastnet-rock', name: 'Fastnet Rock (54 m)', nameEn: 'Fastnet Rock (54 m)', subtitle: 'The Teardrop of Ireland · Feu Fl W 5s', subtitleEn: 'The Teardrop of Ireland · Fl W 5s Light', x: FASTNET_ROCK_POS.x, z: FASTNET_ROCK_POS.z, kind: 'lighthouse', idealDepth: 0 },
    { id: 'pantaenius-mark', name: 'Bouée Pantaenius', nameEn: 'Pantaenius Mark', subtitle: 'Marque de dégagement du Fastnet', subtitleEn: 'Fastnet Race rounding buoy', x: 820.0, z: 6680.0, kind: 'hazard', idealDepth: 55 },
    { id: 'cape-clear-north', name: 'Cape Clear · North Harbour', nameEn: 'Cape Clear · North Harbour', subtitle: 'Port & ponton d’escale (9 m)', subtitleEn: 'Harbour & visitor pontoon (9 m)', x: 7114.0, z: -610.6, kind: 'harbor', idealDepth: 9 },
    { id: 'cape-clear-south', name: 'Cape Clear · South Harbour', nameEn: 'Cape Clear · South Harbour', subtitle: 'Mouillage calme de l’île (10 m)', subtitleEn: 'Calm island anchorage (10 m)', x: 6729.4, z: 1308.7, kind: 'anchorage', idealDepth: 10 },
    { id: 'mizen-head', name: 'Mizen Head', nameEn: 'Mizen Head', subtitle: 'Extrême pointe SO de l’Irlande · Station & pont', subtitleEn: 'SW extremity of Ireland · Signal station & bridge', x: -15231.0, z: -1201.6, kind: 'headland', idealDepth: 0 },
    { id: 'brow-head', name: 'Brow Head', nameEn: 'Brow Head', subtitle: 'Falaise d’ardoise à l’entrée de Crookhaven', subtitleEn: 'Slate cliffs off Crookhaven entrance', x: -11518.7, z: -534.0, kind: 'headland', idealDepth: 0 },
    { id: 'crookhaven', name: 'Crookhaven', nameEn: 'Crookhaven', subtitle: 'Mouillage abrité & phare du goulet (9.5 m)', subtitleEn: 'Sheltered anchorage & Alderman Rocks light (9.5 m)', x: -8214.5, z: -3425.0, kind: 'harbor', idealDepth: 9.5 },
    { id: 'calf-islands', name: 'Calf Islands', nameEn: 'Calf Islands', subtitle: 'Archipel de Roaringwater Bay', subtitleEn: 'Roaringwater Bay archipelago', x: 6383.8, z: -2892.7, kind: 'headland', idealDepth: 0 },
    { id: 'sherkin-island', name: 'Sherkin Island', nameEn: 'Sherkin Island', subtitle: 'Île verdoyante à l’entrée de Baltimore', subtitleEn: 'Green island guarding Baltimore Sound', x: 12490.1, z: -3337.7, kind: 'headland', idealDepth: 0 },
    { id: 'baltimore-beacon', name: 'Baltimore Beacon', nameEn: 'Baltimore Beacon', subtitle: 'Lot’s Wife · Amer conique blanc (15 m)', subtitleEn: 'Lot’s Wife · Conical white beacon (15 m)', x: 14814.5, z: -3827.4, kind: 'lighthouse', idealDepth: 0 },
    { id: 'baltimore-harbour', name: 'Baltimore · Port & Dún na Séad', nameEn: 'Baltimore Harbour & Dún na Séad', subtitle: 'North Pier, The Square & château O’Driscoll', subtitleEn: 'North Pier, The Square & Dún na Séad Castle', x: 15650.0, z: -4750.0, kind: 'harbor', idealDepth: 9 },
  ],
  buoys: [
    // Bouée Pantaenius (jaune régate) & chenaux West Cork
    { x: 820, z: 6680, color: 0xe6a119, radius: 1.45 },
    { x: 6990, z: -760, color: 0xb82924, radius: 1.25 },
    { x: 7075, z: -760, color: 0x1e7a48, radius: 1.25 },
    { x: 6820, z: 1510, color: 0xb82924, radius: 1.25 },
    { x: 6920, z: 1550, color: 0x1e7a48, radius: 1.25 },
    { x: -7920, z: -3440, color: 0xb82924, radius: 1.25 },
    { x: -7920, z: -3320, color: 0x1e7a48, radius: 1.25 },
    { x: 14560, z: -3800, color: 0xb82924, radius: 1.25 },
    { x: 14680, z: -3780, color: 0x1e7a48, radius: 1.25 },
  ],
  aabbs: [
    // Cape Clear North Harbour quay & pontoon
    { label: 'le quai de Cape Clear', minX: 7137.0, maxX: 7159.0, minZ: -651.5, maxZ: -568.5, restitution: 0.14 },
    { label: 'le ponton de Cape Clear', minX: 7088.0, maxX: 7140.0, minZ: -608.0, maxZ: -604.0, restitution: 0.22 },
  ],
  capsules: [
    // Fastnet Rock main pinnacle, spurs & Little Fastnet
    { label: 'le Fastnet Rock', ax: -248.0, az: 5674.0, bx: -182.0, bz: 5652.0, radius: 22.5, restitution: 0.12 },
    { label: 'Little Fastnet', ax: -256.1, az: 5687.0, bx: -256.1, bz: 5687.0, radius: 13.0, restitution: 0.12 },
    // Cape Clear west breakwater spur & moored boats
    { label: 'l’épi de Cape Clear', ax: 6970.5, az: -613.0, bx: 7001.5, bz: -623.0, radius: 6.2, restitution: 0.14 },
    { label: 'un bateau au port', ax: 7113.0, az: -600.8, bx: 7123.0, bz: -600.8, radius: 2.0, restitution: 0.22 },
    { label: 'un bateau au port', ax: 7093.5, az: -600.5, bx: 7102.5, bz: -600.5, radius: 1.9, restitution: 0.22 },
    { label: 'un bateau au port', ax: 7040.5, az: -667.0, bx: 7043.5, bz: -657.0, radius: 2.0, restitution: 0.22 },
    // Crookhaven & Baltimore piers, wooden pontoon, seawall, slipway, Sherkin pier, sea stacks & moored vessels
    { label: 'le quai de Crookhaven', ax: -8248.0, az: -3548.0, bx: -8201.0, bz: -3541.0, radius: 7.2, restitution: 0.14 },
    { label: 'le phare de Crookhaven', ax: -7620.0, az: -3495.0, bx: -7620.0, bz: -3495.0, radius: 5.5, restitution: 0.14 },
    { label: 'le quai de Baltimore', ax: 15566.0, az: -4843.8, bx: 15604.6, bz: -4812.0, radius: 12.2, restitution: 0.14 },
    { label: 'le quai de Baltimore', ax: 15614.6, az: -4841.2, bx: 15672.8, bz: -4819.9, radius: 7.2, restitution: 0.14 },
    { label: 'le vieux quai de Baltimore', ax: 15661.9, az: -4787.3, bx: 15692.8, bz: -4801.5, radius: 5.0, restitution: 0.14 },
    { label: 'le quai de Baltimore', ax: 15700.0, az: -4801.0, bx: 15739.5, bz: -4786.7, radius: 8.2, restitution: 0.14 },
    { label: 'le ponton en bois de Baltimore', ax: 15683.5, az: -4787.9, bx: 15713.6, bz: -4776.9, radius: 1.5, restitution: 0.22 },
    { label: 'le quai de Sherkin', ax: 14316.5, az: -3957.6, bx: 14339.5, bz: -3962.4, radius: 4.50, restitution: 0.14 },
    { label: 'un récif côtier', ax: 14704.0, az: -3838.0, bx: 14704.0, bz: -3838.0, radius: 9.8, restitution: 0.12 },
    { label: 'un récif côtier', ax: 14712.0, az: -3784.0, bx: 14712.0, bz: -3784.0, radius: 8.4, restitution: 0.12 },
    { label: 'un récif côtier', ax: 14736.0, az: -3724.0, bx: 14736.0, bz: -3724.0, radius: 8.2, restitution: 0.12 },
    { label: 'un récif côtier', ax: 14772.0, az: -3692.0, bx: 14772.0, bz: -3692.0, radius: 9.2, restitution: 0.12 },
    { label: 'un récif côtier', ax: 14430.0, az: -3588.0, bx: 14430.0, bz: -3588.0, radius: 7.6, restitution: 0.12 },
    { label: 'un récif côtier', ax: 14434.0, az: -3510.0, bx: 14434.0, bz: -3510.0, radius: 6.8, restitution: 0.12 },
    { label: 'un récif côtier', ax: 14402.0, az: -3650.0, bx: 14396.0, bz: -3470.0, radius: 13.0, restitution: 0.12 },
    { label: 'un bateau au port', ax: 15601.8, az: -4833.0, bx: 15608.8, bz: -4827.3, radius: 1.8, restitution: 0.22 },
    { label: 'un bateau au port', ax: 15611.1, az: -4825.4, bx: 15618.0, bz: -4819.7, radius: 1.8, restitution: 0.22 },
    { label: 'un bateau au port', ax: 15570.7, az: -4820.4, bx: 15577.7, bz: -4814.7, radius: 1.8, restitution: 0.22 },
    { label: 'un bateau au port', ax: 15685.4, az: -4781.3, bx: 15709.8, bz: -4772.4, radius: 4.2, restitution: 0.22 },
  ],
  mooringZones: [
    {
      name: 'Cape Clear — North Harbour',
      minX: 7082.0,
      maxX: 7140.0,
      minZ: -622.0,
      maxZ: -598.0,
      pushX: 0,
      pushZ: -0.28,
    },
    {
      name: 'Baltimore — Ponton en bois',
      minX: 15673.6,
      maxX: 15716.7,
      minZ: -4787.4,
      maxZ: -4758.6,
      pushX: -0.10,
      pushZ: 0.28,
    },
    {
      name: 'Baltimore — West Pier',
      minX: 15592.2,
      maxX: 15618.8,
      minZ: -4814.7,
      maxZ: -4771.0,
      pushX: 0.22,
      pushZ: 0.20,
    },
    {
      name: 'Baltimore — East Pier',
      minX: 15650.9,
      maxX: 15691.5,
      minZ: -4802.4,
      maxZ: -4775.9,
      pushX: -0.18,
      pushZ: 0.24,
    },
    {
      name: 'Crookhaven — Quai',
      minX: -8256.0,
      maxX: -8194.0,
      minZ: -3558.0,
      maxZ: -3522.0,
      pushX: 0.0,
      pushZ: 0.25,
    },
  ],
};

// Saint-Barthélemy & Saint-Martin 1:1 (Origin: 17.9950° N, -62.9680° W, 44 km x 44 km)
const STBARTH_CONFIG: MapConfig = {
  id: 'stbarth',
  name: 'Antilles — Saint-Barthélemy & Saint-Martin',
  nameEn: 'Caribbean — Saint-Barthélemy & Saint-Martin',
  shortName: 'Caraïbes · St-Barth',
  shortNameEn: 'Caribbean · St. Barts',
  subtitle: 'Échelle 1:1 — Gustavia, aéroport Gustaf III, Colombier, Île Fourchue, Marigot, Pinel & Philipsburg',
  subtitleEn: '1:1 Scale — Gustavia, Gustaf III Airport, Colombier, Île Fourchue, Marigot, Pinel & Philipsburg',
  worldHalfSize: 22000,
  demRes: 2048,
  demMinH: -45.0,
  demMaxH: 440.0,
  demUrl: './textures/stbarth_dem.png',
  orthoUrl: './textures/stbarth_ortho.jpg',
  isFreshwater: false,
  isTropical: true,
  defaultStartId: 'gustavia-harbor',
  obstacleBoundsCenter: { x: 0, z: 0, radius: 22000 },
  startLocations: [
    {
      id: 'gustavia-harbor',
      name: 'Port de Gustavia (Ponton)',
      nameEn: 'Gustavia Harbour (Pontoon)',
      shortLabel: 'Gustavia (Port)',
      shortLabelEn: 'Gustavia (Port)',
      subtitle: 'Amarré au ponton sous le phare de Gustavia & les toits rouges (~8.5 m)',
      subtitleEn: 'Moored at the pontoon beneath Gustavia Lighthouse & red roofs (~8.5 m)',
      x: 12520.8,
      z: 10930.1,
      heading: -Math.PI / 2,
      sailHoist: 0,
      anchorMode: 'MOORED',
    },
    {
      id: 'stjean-airport',
      name: 'Baie de Saint-Jean · Aéroport TFFJ',
      nameEn: 'St. Jean Bay · Gustaf III Airport',
      shortLabel: 'Saint-Jean (Aéroport)',
      shortLabelEn: 'St. Jean (Airport)',
      subtitle: 'Lagon turquoise devant la piste 28, Col de la Tourmente & Eden Rock (~7 m)',
      subtitleEn: 'Turquoise bay off Runway 28, Col de la Tourmente & Eden Rock (~7 m)',
      x: 13660.0,
      z: 9769.4,
      heading: 2.85,
      sailHoist: 0,
      anchorMode: 'ANCHORED',
    },
    {
      id: 'colombier',
      name: 'Anse de Colombier (À l’ancre)',
      nameEn: 'Colombier Cove (At Anchor)',
      shortLabel: 'Colombier',
      shortLabelEn: 'Colombier',
      subtitle: 'Crique sauvage emblématique de Saint-Barth accessible par la mer (~8 m)',
      subtitleEn: 'Iconic sheltered St. Barts cove surrounded by palms & sea cliffs (~8 m)',
      x: 10134.8,
      z: 8200.3,
      heading: -1.1,
      sailHoist: 0,
      anchorMode: 'ANCHORED',
    },
    {
      id: 'ile-fourchue',
      name: 'Île Fourchue (Mouillage)',
      nameEn: 'Île Fourchue (Anchorage)',
      shortLabel: 'Île Fourchue',
      shortLabelEn: 'Île Fourchue',
      subtitle: 'Cirque volcanique désert entre Saint-Barth et Saint-Martin (~8 m)',
      subtitleEn: 'Uninhabited volcanic crescent between St. Barts & St. Martin (~8 m)',
      x: 7125.5,
      z: 4266.7,
      heading: 2.6,
      sailHoist: 0,
      anchorMode: 'ANCHORED',
    },
    {
      id: 'marigot-bay',
      name: 'Baie de Marigot & Fort Louis',
      nameEn: 'Marigot Bay & Fort Louis',
      shortLabel: 'Marigot (St-Martin)',
      shortLabelEn: 'Marigot (St-Martin)',
      subtitle: 'Sous voiles devant Fort Louis et la capitale française de Saint-Martin',
      subtitleEn: 'Under sail off Fort Louis & French Saint-Martin capital harbour',
      x: -13122.6,
      z: -8630.2,
      heading: 2.35,
      sailHoist: 1.0,
      anchorMode: 'UNDERWAY',
    },
    {
      id: 'philipsburg-greatbay',
      name: 'Philipsburg · Great Bay',
      nameEn: 'Philipsburg · Great Bay',
      shortLabel: 'Philipsburg',
      shortLabelEn: 'Philipsburg',
      subtitle: 'Au départ de Great Bay entre Fort Amsterdam et Pointe Blanche vers Saint-Barth',
      subtitleEn: 'Under sail out of Great Bay past Fort Amsterdam & Pointe Blanche',
      x: -8673.2,
      z: -2267.7,
      heading: 1.95,
      sailHoist: 1.0,
      anchorMode: 'UNDERWAY',
    },
  ],
  pois: [
    { id: 'sb-gustavia', name: 'Gustavia', nameEn: 'Gustavia Harbour', subtitle: 'Capitale aux toits rouges & port naturel (8.5 m)', subtitleEn: 'Red-roofed capital & natural deep harbour (8.5 m)', x: 12366.2, z: 10736.0, kind: 'harbor', idealDepth: 8.5 },
    { id: 'sb-phare', name: 'Phare de Gustavia & Fort Gustav', nameEn: 'Gustavia Lighthouse & Fort Gustav', subtitle: 'Feu rouge & blanc dominant la passe', subtitleEn: 'Red-and-white tower overlooking Gustavia entrance', x: 12433.2, z: 10392.9, kind: 'lighthouse', idealDepth: 0 },
    { id: 'sb-tffj', name: 'Aéroport Gustaf III · Saint-Jean', nameEn: 'Gustaf III Airport · St. Jean', subtitle: 'Approche célèbre sur le Col de la Tourmente & plage', subtitleEn: 'Iconic hillside dive runway to St. Jean Beach', x: 13139.0, z: 10027.6, kind: 'harbor', idealDepth: 0 },
    { id: 'sb-eden-rock', name: 'Eden Rock & Plage de Saint-Jean', nameEn: 'Eden Rock & St. Jean Bay', subtitle: 'Promontoire rocheux & récif corallien turquoise (7 m)', subtitleEn: 'Iconic rocky headland & turquoise coral bay (7 m)', x: 13660.0, z: 9769.4, kind: 'anchorage', idealDepth: 7 },
    { id: 'sb-shell-beach', name: 'Shell Beach & Fort Karl', nameEn: 'Shell Beach & Fort Karl', subtitle: 'Plage de coquillages au pied de Fort Karl', subtitleEn: 'Shell-carpeted cove beneath Fort Karl', x: 12556.7, z: 11245.1, kind: 'anchorage', idealDepth: 6 },
    { id: 'sb-corossol', name: 'Corossol', nameEn: 'Corossol', subtitle: 'Village de pêcheurs & anse abritée (7.5 m)', subtitleEn: 'Traditional fishing village & sheltered cove (7.5 m)', x: 11847.4, z: 9618.1, kind: 'anchorage', idealDepth: 7.5 },
    { id: 'sb-flamands', name: 'Anse des Flamands', nameEn: 'Flamands Beach', subtitle: 'Grande plage de sable blanc bordée de cocotiers', subtitleEn: 'Wide white coral-sand bay lined with coconut palms', x: 11519.2, z: 8422.7, kind: 'anchorage', idealDepth: 6 },
    { id: 'sb-colombier', name: 'Anse de Colombier', nameEn: 'Colombier Bay', subtitle: 'Mouillage sauvage cristallin à la pointe NO (8 m)', subtitleEn: 'Crystal-clear NW sanctuary anchorage (8 m)', x: 10134.8, z: 8200.3, kind: 'anchorage', idealDepth: 8 },
    { id: 'sb-lorient', name: 'Lorient & Grand Cul-de-Sac', nameEn: 'Lorient & Grand Cul-de-Sac', subtitle: 'Lagon corallien protégé & village côtier', subtitleEn: 'Protected coral lagoon & coastal village', x: 15605.9, z: 9717.7, kind: 'anchorage', idealDepth: 5 },
    { id: 'sb-gouverneur', name: 'Anse du Gouverneur & Saline', nameEn: 'Gouverneur & Saline Beaches', subtitle: 'Grandes plages blanches de la côte sud', subtitleEn: 'Wild white sandy beaches along the southern coast', x: 14875.4, z: 12174.8, kind: 'anchorage', idealDepth: 8 },
    { id: 'sb-fourchue', name: 'Île Fourchue', nameEn: 'Île Fourchue', subtitle: 'Réserve naturelle & mouillage dans le cratère (8 m)', subtitleEn: 'Nature reserve & volcanic crescent anchorage (8 m)', x: 7125.5, z: 4266.7, kind: 'anchorage', idealDepth: 8 },
    { id: 'sb-pain-sucre', name: 'Pain de Sucre & Gros Îlets', nameEn: 'Sugar Loaf & Gros Îlets', subtitle: 'Îlots volcaniques devant la passe de Gustavia', subtitleEn: 'Volcanic islets guarding Gustavia approaches', x: 9698.1, z: 10857.7, kind: 'hazard', idealDepth: 0 },
    { id: 'sb-coco', name: 'Île Coco', nameEn: 'Coco Island', subtitle: 'Îlot escarpé du sud de Saint-Barth', subtitleEn: 'Rugged southern satellite islet off Saline', x: 16452.9, z: 13425.5, kind: 'headland', idealDepth: 0 },
    { id: 'sm-marigot', name: 'Marigot & Fort Louis', nameEn: 'Marigot & Fort Louis', subtitle: 'Baie de Marigot, marina & fort historique (8 m)', subtitleEn: 'Marigot Bay, Marina Fort Louis & hilltop fort (8 m)', x: -12429.7, z: -8389.5, kind: 'harbor', idealDepth: 8 },
    { id: 'sm-grand-case', name: 'Grand-Case & Rocher Créole', nameEn: 'Grand-Case & Creole Rock', subtitle: 'Plage des lolos créoles, ponton & récif (7.5 m)', subtitleEn: 'Creole waterfront beach, pier & reef rock (7.5 m)', x: -8882.9, z: -11743.1, kind: 'anchorage', idealDepth: 7.5 },
    { id: 'sm-anse-marcel', name: 'Anse Marcel', nameEn: 'Anse Marcel', subtitle: 'Crique émeraude encaissée au nord de Saint-Martin', subtitleEn: 'Sheltered emerald cove on northern St. Martin', x: -7485.3, z: -12927.4, kind: 'harbor', idealDepth: 7 },
    { id: 'sm-pinel', name: 'Îlet Pinel & Baie Orientale', nameEn: 'Pinel Island & Orient Bay', subtitle: 'Banc de sable blanc, ponton & paillotes (5.5 m)', subtitleEn: 'White sandbar, wooden jetty & beach huts (5.5 m)', x: -5240.0, z: -12296.5, kind: 'anchorage', idealDepth: 5.5 },
    { id: 'sm-tintamarre', name: 'Île Tintamarre', nameEn: 'Tintamarre Island', subtitle: 'Baie Blanche déserte au NE de Saint-Martin (7.5 m)', subtitleEn: 'Deserted Baie Blanche off NE St. Martin (7.5 m)', x: -2060.0, z: -13768.6, kind: 'anchorage', idealDepth: 7.5 },
    { id: 'sm-oyster-pond', name: 'Oyster Pond', nameEn: 'Oyster Pond', subtitle: 'Passe abritée face au canal de Saint-Barth (6.2 m)', subtitleEn: 'Border lagoon marina facing St. Barts channel (6.2 m)', x: -5018.5, z: -6729.3, kind: 'harbor', idealDepth: 6.2 },
    { id: 'sm-philipsburg', name: 'Philipsburg · Great Bay & TNCM', nameEn: 'Philipsburg · Great Bay & TNCM', subtitle: 'Port de croisière, Fort Amsterdam & Maho Beach', subtitleEn: 'Cruise pier, Fort Amsterdam & Maho Beach jets', x: -8237.0, z: -3176.5, kind: 'harbor', idealDepth: 10 },
  ],
  buoys: [
    // Passe de Gustavia
    { x: 12310, z: 10720, color: 0xb82924, radius: 1.25 },
    { x: 12365, z: 10615, color: 0x1e7a48, radius: 1.25 },
    { x: 12190, z: 10580, color: 0xb82924, radius: 1.25 },
    { x: 12255, z: 10470, color: 0x1e7a48, radius: 1.25 },
    // Chenal de Marigot
    { x: -12850, z: -8520, color: 0xb82924, radius: 1.25 },
    { x: -12790, z: -8390, color: 0x1e7a48, radius: 1.25 },
    // Passe d'Oyster Pond
    { x: -4680, z: -6890, color: 0xb82924, radius: 1.25 },
    { x: -4660, z: -6740, color: 0x1e7a48, radius: 1.25 },
    // Great Bay / Philipsburg
    { x: -8620, z: -2060, color: 0xb82924, radius: 1.25 },
    { x: -8420, z: -1950, color: 0x1e7a48, radius: 1.25 },
  ],
  aabbs: [],
  capsules: [
    // Gustavia Quai du Général de Gaulle, Quai de la République & Quai du Yacht Club
    { label: 'le quai de Gustavia', ax: 12567.4, az: 10760.4, bx: 12622.6, bz: 11019.6, radius: 11.0, restitution: 0.14 },
    { label: 'le quai de Gustavia', ax: 12425.8, az: 11031.8, bx: 12594.2, bz: 11008.2, radius: 11.0, restitution: 0.14 },
    { label: 'le quai de Gustavia', ax: 12392.3, az: 10745.9, bx: 12471.7, bz: 10924.1, radius: 9.0, restitution: 0.14 },
    // Gustavia Main & Finger Pontoons
    { label: 'le ponton de Gustavia', ax: 12521.0, az: 10938.3, bx: 12588.7, bz: 10933.5, radius: 2.4, restitution: 0.22 },
    { label: 'le ponton de Gustavia', ax: 12531.6, az: 10936.0, bx: 12534.0, bz: 10902.1, radius: 2.1, restitution: 0.22 },
    // Moored Gustavia yachts & catamarans
    { label: 'un yacht à Gustavia', ax: 12529.0, az: 10847.7, bx: 12555.0, bz: 10842.3, radius: 3.4, restitution: 0.22 },
    { label: 'un yacht à Gustavia', ax: 12535.0, az: 10888.3, bx: 12557.0, bz: 10883.7, radius: 2.9, restitution: 0.22 },
    { label: 'un catamaran au port', ax: 12538.2, az: 10981.9, bx: 12533.8, bz: 10968.1, radius: 3.8, restitution: 0.22 },
    // Corossol & Marigot & Grand-Case & Pinel & Oyster Pond & Philipsburg piers
    { label: 'le ponton de Corossol', ax: 11829.0, az: 9626.1, bx: 11853.8, bz: 9618.1, radius: 2.1, restitution: 0.22 },
    { label: 'la digue de Marigot', ax: -12415.6, az: -8157.2, bx: -12326.2, bz: -8271.4, radius: 9.0, restitution: 0.14 },
    { label: 'le quai de Marigot', ax: -12189.6, az: -8123.5, bx: -12242.2, bz: -8285.1, radius: 10.0, restitution: 0.14 },
    { label: 'le quai de Marigot', ax: -12303.9, az: -8151.8, bx: -12247.9, bz: -8136.8, radius: 4.2, restitution: 0.16 },
    { label: 'le ponton de Grand-Case', ax: -8788.9, az: -11671.3, bx: -8747.0, bz: -11724.9, radius: 2.6, restitution: 0.22 },
    { label: 'le ponton d’Îlet Pinel', ax: -5000.9, az: -12273.1, bx: -4960.3, bz: -12283.9, radius: 2.0, restitution: 0.22 },
    { label: 'le quai de Philipsburg', ax: -8253.7, az: -3039.1, bx: -8264.3, bz: -2963.9, radius: 5.0, restitution: 0.16 },
    { label: 'le quai des paquebots de Pointe Blanche', ax: -8272.0, az: -1321.5, bx: -8056.2, bz: -1216.3, radius: 11.0, restitution: 0.14 },
    { label: 'le paquebot de croisière', ax: -8281.7, az: -1347.7, bx: -8106.5, bz: -1262.1, radius: 13.0, restitution: 0.16 },
  ],
  mooringZones: [
    {
      name: 'Port de Gustavia — Ponton',
      minX: 12505.0,
      maxX: 12592.0,
      minZ: 10918.0,
      maxZ: 10946.0,
      pushX: 0.0,
      pushZ: 0.26,
    },
  ],
};

const SOLENT_CONFIG: MapConfig = {
  id: 'solent',
  name: 'Angleterre — Le Solent (Cowes · Portsmouth)',
  nameEn: 'England — The Solent (Cowes · Portsmouth)',
  shortName: 'Angleterre · Solent (Régate)',
  shortNameEn: 'England · Solent (Regatta)',
  subtitle: 'Échelle 1:1 — Cowes, Île de Wight, Portsmouth & Forts du Solent (Mode Régate)',
  subtitleEn: '1:1 Scale — Cowes, Isle of Wight, Portsmouth & Solent Sea Forts (Regatta Mode)',
  worldHalfSize: 10000,
  demRes: 2048,
  demMinH: -45.0,
  demMaxH: 180.0,
  demUrl: './textures/solent_dem.png',
  orthoUrl: './textures/solent_ortho.jpg',
  isFreshwater: false,
  defaultStartId: 'solent-arena',
  obstacleBoundsCenter: { x: 0, z: 0, radius: 10000 },
  startLocations: [
    {
      id: 'solent-arena',
      name: 'Solent Central — Zone de Régates (Sous voiles)',
      nameEn: 'Central Solent — Regatta Arena (Under Sail)',
      shortLabel: 'Zone Régates',
      shortLabelEn: 'Regatta Arena',
      subtitle: 'Grand plan d’eau dégagé entre Cowes et Portsmouth (~25 m de fond)',
      subtitleEn: 'Wide open racing water between Cowes and Portsmouth (~25 m depth)',
      x: -1411.8,
      z: -727.9,
      heading: 1.45,
      sailHoist: 1.0,
      anchorMode: 'UNDERWAY',
    },
    {
      id: 'spithead-forts',
      name: 'Spithead — Ligne des Forts (Sous voiles)',
      nameEn: 'Spithead — Sea Forts Course (Under Sail)',
      shortLabel: 'Forts du Solent',
      shortLabelEn: 'Spithead Forts',
      subtitle: 'Face à Spitbank Fort, No Man’s Land Fort et Spinnaker Tower (~24 m)',
      subtitleEn: 'Facing Spitbank Fort, No Man’s Land Fort & Spinnaker Tower (~24 m)',
      x: 4714.2,
      z: 385.9,
      heading: 1.72,
      sailHoist: 1.0,
      anchorMode: 'UNDERWAY',
    },
    {
      id: 'cowes-rys',
      name: 'Cowes — Royal Yacht Squadron (Sous voiles)',
      nameEn: 'Cowes — Royal Yacht Squadron (Under Sail)',
      shortLabel: 'Cowes · RYS',
      shortLabelEn: 'Cowes · RYS',
      subtitle: 'Devant la ligne mythique du Royal Yacht Squadron, île de Wight (~24 m)',
      subtitleEn: 'Off the historic Royal Yacht Squadron line, Isle of Wight (~24 m)',
      x: -6746.5,
      z: -1177.3,
      heading: 1.55,
      sailHoist: 1.0,
      anchorMode: 'UNDERWAY',
    },
    {
      id: 'osborne-bay',
      name: 'Osborne Bay — Mouillage (À l’ancre)',
      nameEn: 'Osborne Bay — Anchorage (At Anchor)',
      shortLabel: 'Osborne Bay',
      shortLabelEn: 'Osborne Bay',
      subtitle: 'Baie abritée de l’île de Wight au mouillage calme (~16 m)',
      subtitleEn: 'Sheltered Isle of Wight bay at calm anchorage (~16 m)',
      x: -4176.8,
      z: 454.3,
      heading: 0.45,
      sailHoist: 0,
      anchorMode: 'ANCHORED',
    },
  ],
  pois: [
    { id: 'cowes-rys', name: 'Cowes · Royal Yacht Squadron', nameEn: 'Cowes · Royal Yacht Squadron', subtitle: 'Départ historique des grandes régates anglaises', subtitleEn: 'Historic starting line on the Isle of Wight', x: -7389.5, z: -124.6, kind: 'harbor', idealDepth: 12 },
    { id: 'spitbank-fort', name: 'Spitbank Fort', nameEn: 'Spitbank Fort', subtitle: 'Fort maritime circulaire de Spithead', subtitleEn: 'Victorian armoured circular sea fort', x: 6745.3, z: -400.5, kind: 'lighthouse', idealDepth: 22 },
    { id: 'nomansland-fort', name: "No Man's Land Fort", nameEn: "No Man's Land Fort", subtitle: 'Grand fort du chenal est du Solent', subtitleEn: 'Grand two-tier Spithead sea fort', x: 7097.3, z: 2781.1, kind: 'lighthouse', idealDepth: 24 },
    { id: 'horse-sand-fort', name: 'Horse Sand Fort', nameEn: 'Horse Sand Fort', subtitle: 'Fort est du barrage historique de Spithead', subtitleEn: 'Eastern Spithead armoured sea fort', x: 8632.3, z: 1657.6, kind: 'lighthouse', idealDepth: 24 },
    { id: 'spinnaker-tower', name: 'Portsmouth · Spinnaker Tower', nameEn: 'Portsmouth · Spinnaker Tower', subtitle: 'Entrée du port naval de Portsmouth (170 m)', subtitleEn: 'Portsmouth Harbour entrance & 170 m sail tower', x: 6154.1, z: -3456.6, kind: 'harbor', idealDepth: 12 },
    { id: 'osborne-bay', name: 'Osborne Bay', nameEn: 'Osborne Bay', subtitle: 'Mouillage abrité côte nord de Wight', subtitleEn: 'Sheltered anchorage on Isle of Wight shore', x: -4176.8, z: 454.3, kind: 'anchorage', idealDepth: 16 },
    { id: 'ryde-pier', name: 'Ryde Pier', nameEn: 'Ryde Pier', subtitle: 'Grande jetée historique sur Ryde Sands', subtitleEn: 'Historic Victorian promenade pier', x: 2393.9, z: 2836.7, kind: 'headland', idealDepth: 14 },
    { id: 'bramble-bank', name: 'Bramble Bank', nameEn: 'Bramble Bank', subtitle: 'Haut-fond central tactique (~3.6 m)', subtitleEn: 'Central Solent shoal (~3.6 m)', x: -6829.8, z: -3114.9, kind: 'hazard', idealDepth: 4 },
  ],
  buoys: [
    // Cowes & Medina fairway marks
    { x: -6920, z: -620, color: 0xb82924, radius: 1.35 },
    { x: -6580, z: -680, color: 0x1e7a48, radius: 1.35 },
    { x: -6950, z: -2650, color: 0xf4b41a, radius: 1.4 }, // Bramble Bank warning
    // Portsmouth harbour approach channel
    { x: 5840, z: -2420, color: 0xb82924, radius: 1.35 },
    { x: 6260, z: -2420, color: 0x1e7a48, radius: 1.35 },
    { x: 5860, z: -1580, color: 0xb82924, radius: 1.35 },
    { x: 6320, z: -1580, color: 0x1e7a48, radius: 1.35 },
  ],
  aabbs: [],
  capsules: [
    { label: 'Spitbank Fort', ax: 6745.3, az: -400.5, bx: 6745.3, bz: -400.5, radius: 26.5, restitution: 0.16 },
    { label: "No Man's Land Fort", ax: 7097.3, az: 2781.1, bx: 7097.3, bz: 2781.1, radius: 33.5, restitution: 0.16 },
    { label: 'Horse Sand Fort', ax: 8632.3, az: 1657.6, bx: 8632.3, bz: 1657.6, radius: 31.5, restitution: 0.16 },
    { label: 'Ryde Pier', ax: 2233.9, az: 3156.7, bx: 2440.0, bz: 2745.0, radius: 6.5, restitution: 0.18 },
  ],
  mooringZones: [],
};

export const MAP_CONFIGS: Record<MapId, MapConfig> = {
  fastnet: FASTNET_CONFIG,
  kerrera: KERRERA_CONFIG,
  stbarth: STBARTH_CONFIG,
  solent: SOLENT_CONFIG,
};
