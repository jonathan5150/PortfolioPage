// The TV networks' logos (ESPN's media logos, the dark-background versions
// where ESPN has one; the coloured originals on white chips were tried and
// dropped, Dec 14), shown in place of the network's name in a game's info row. Only to say which channel has the game; keyed by the name ESPN
// gives (lower case), every sport. A name not here shows as its name.
const GUID = (id, dark = true) => `https://a.espncdn.com/guid/${id}/logos/default${dark ? '-dark' : ''}.png`;

// each with its height (px), so every logo's visible part is the same 8px
// tall (Jonathan, Dec 14): the image's height over the share of it the logo
// fills (NBC's and Fox's images have room above and below; measured from
// the images' own pixels)
// an entry's third item, if any: a CSS filter to tint it: CBS in a soft
// blue like its own (#3a8de6; Jonathan, Dec 18), the logo turned black first,
// then coloured
const LOGOS = {
  nbc: [GUID('682b31a2-7a3d-39fe-8d3f-f95358fbafdf'), 10.5],
  fox: [GUID('1567408b-ad27-3efd-94cb-b42a34de57e6'), 11],
  cbs: [
    GUID('1169b9b9-7729-3ebb-8928-06743f7ceecc'),
    10,
    'brightness(0) saturate(100%) invert(45%) sepia(96%) saturate(481%) hue-rotate(173deg) brightness(94%) contrast(91%)',
  ],
  abc: [GUID('2acff74d-269f-36ac-96eb-9c66f8ba52ff'), 8],
  espn: [GUID('335fd2d2-97b9-336b-81ee-573eb6bdcffc', false), 8],
  'prime video': [GUID('fa8ca25a-4924-31a8-a7d2-2de0549b5bef', false), 8.5],
  'nfl net': [GUID('8281947e-bd6c-3a8a-9b1d-6fc957d1709a'), 8.5],
  'nfl network': [GUID('8281947e-bd6c-3a8a-9b1d-6fc957d1709a'), 8.5],
  'disney+': [GUID('2f3d8704-2682-3195-9920-bb3e38d3e845'), 8],
  'apple tv': [GUID('70fc3161-b2bb-3d5e-bbf6-f084fb99c246'), 8.5],
  'apple tv+': [GUID('70fc3161-b2bb-3d5e-bbf6-f084fb99c246'), 8.5],
  // ESPN has no Netflix logo: Wikimedia Commons' (public domain, trademarked),
  // kept with the site (public/images/networks/)
  netflix: ['/images/networks/netflix.svg', 8],
  // the other leagues' national networks (NBA, MLB, NHL)
  'espn+': [GUID('322a7e47-3cdb-3b5c-ab1b-678e1f2c27e5'), 10.5],
  'espn unlmtd': [GUID('54bf758e-5371-31f9-bb3d-8059d58f785c'), 8],
  fs1: [GUID('75edea6f-e652-337c-9906-7eda86bbc683'), 8.5],
  hulu: [GUID('3a57a9d7-1fc8-3390-bd9c-770f3d9147eb', false), 8],
  'mlb net': [GUID('9e01bc96-32bd-31d7-a4c6-40597b0dbab6', false), 8],
  'mlb network': [GUID('9e01bc96-32bd-31d7-a4c6-40597b0dbab6', false), 8],
  'mlb.tv': [GUID('0db644c3-9f87-37e7-9884-858c2ed45218', false), 8.5],
  'nba tv': [GUID('4bce3453-e476-3711-bf97-8f38240b7b22', false), 8.5],
  tnt: [GUID('9ea03d18-1d7a-30ca-9fbf-c10edd81ecd5'), 8.5],
  trutv: [GUID('08c432b5-8d4c-38d0-97e2-45fecb898bf8'), 10],
};

// one network's logo, { src, height (px), filter (a tint, or undefined) }, or null
const networkLogo = (name) => {
  const hit = LOGOS[String(name || '').trim().toLowerCase()];
  return hit ? { src: hit[0], height: hit[1], filter: hit[2] } : null;
};

export default networkLogo;
