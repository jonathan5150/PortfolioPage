// DraftKings odds plumbing.
//   - Game lines come from ESPN's odds feed (which is DraftKings) and carry
//     DraftKings bet-slip links; parseBetslipLink / parlayUrl handle those.
//   - Anytime TD prices come from SportsGameOdds through the same-origin /sgo
//     proxy (key stays server-side): one cheap request for the whole slate.
//     DraftKings' TD links there are shared between players, so TD bets can't
//     be linked and are added in DraftKings by hand.
import { fetchJson } from './http';
import { hasStarted, frozenOdds, saveOddsSnapshot } from './oddsSnapshots';

const MINUTE = 60 * 1000;

export const BOOK = { id: 'draftkings', name: 'DraftKings' };

// "Kenneth Walker III" / "KENNETH_WALKER_1_NFL" -> "kenneth walker"
export const normalizeName = (name) =>
  String(name || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/_\d+_NFL$/i, '')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/[.'’]/g, '')
    .replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '')
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const toNumber = (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (/^even$/i.test(String(v).trim())) return 100;
  const n = Number(String(v).replace('+', ''));
  return Number.isFinite(n) ? n : null;
};

// https://sportsbook.draftkings.com/event/34118128?outcomes=0ML84695561_3 (possibly
// wrapped in an affiliate gateway link) -> { url, eventId, outcome }
export const parseBetslipLink = (href) => {
  if (!href) return null;
  let text = String(href);
  try {
    text = decodeURIComponent(text);
  } catch {
    // keep the raw link
  }
  const match = text.match(/draftkings\.com\/event\/(\d+)\?outcomes=([^&\s]+)/);
  if (!match) return null;
  const [, eventId, outcome] = match;
  return {
    url: `https://sportsbook.draftkings.com/event/${eventId}?outcomes=${encodeURIComponent(outcome)}`,
    eventId,
    outcome,
  };
};

// One DraftKings bet-slip link with every leg's outcome id, joined by '+'.
// Some ids contain '#', which must be escaped or the URL would end there.
export const parlayUrl = (legs) => {
  const linked = legs.map((l) => l.link).filter((l) => l?.eventId && l?.outcome);
  if (!linked.length) return null;
  const outcomes = linked.map((l) => encodeURIComponent(l.outcome)).join('+');
  return `https://sportsbook.draftkings.com/event/${linked[0].eventId}?outcomes=${outcomes}`;
};

const bookOf = (odd) => {
  const b = odd?.byBookmaker?.[BOOK.id];
  return b && b.available !== false ? b : null;
};

// ---------- parsing ----------

// Anytime TD price + link per player: the yes/no touchdowns market, or an over 0.5 line.
const parseTouchdowns = (event) => {
  const players = {};
  Object.values(event?.odds || {}).forEach((odd) => {
    if (odd.statID !== 'touchdowns' || odd.periodID !== 'game') return;
    const playerID = odd.playerID || (!['home', 'away', 'all'].includes(odd.statEntityID) ? odd.statEntityID : null);
    if (!playerID) return;
    const b = bookOf(odd);
    if (!b) return;
    const isYes = odd.betTypeID === 'yn' && odd.sideID === 'yes';
    const isOverHalf =
      odd.betTypeID === 'ou' && odd.sideID === 'over' && toNumber(b.overUnder ?? odd.bookOverUnder) === 0.5;
    if (!isYes && !isOverHalf) return;

    const key = normalizeName(event.players?.[playerID]?.name || playerID);
    if (players[key] && !isYes) return; // prefer the yes/no market
    players[key] = { anytimeTd: { yes: { price: toNumber(b.odds), link: parseBetslipLink(b.deeplink) } } };
  });

  // A link shared by several players points at a whole market, not one player: drop it.
  const counts = new Map();
  Object.values(players).forEach((p) => {
    const url = p.anytimeTd.yes.link?.url;
    if (url) counts.set(url, (counts.get(url) || 0) + 1);
  });
  Object.values(players).forEach((p) => {
    if (counts.get(p.anytimeTd.yes.link?.url) > 1) p.anytimeTd.yes.link = null;
  });
  return players;
};

// PLAYER STATS' prices: DraftKings' over/under for each player prop
// (ESPN lists the NFL's lines with no prices). statIDs as SportsGameOdds
// names them.
export const NFL_PROP_STATS = [
  'passing_yards',
  'passing_touchdowns',
  'passing_completions',
  'passing_attempts',
  'passing_interceptions',
  'rushing_yards',
  'rushing_attempts',
  'receiving_yards',
  'receiving_receptions',
  'passing+rushing_yards',
  'rushing+receiving_yards',
];

// { playerKey: { statID: { line, over, under } } }
const parseProps = (event) => {
  const out = {};
  Object.values(event?.odds || {}).forEach((odd) => {
    if (odd.betTypeID !== 'ou' || odd.periodID !== 'game' || !NFL_PROP_STATS.includes(odd.statID)) return;
    if (odd.sideID !== 'over' && odd.sideID !== 'under') return;
    const playerID = odd.playerID || (!['home', 'away', 'all'].includes(odd.statEntityID) ? odd.statEntityID : null);
    if (!playerID) return;
    const b = bookOf(odd);
    const line = toNumber(b?.overUnder ?? odd.bookOverUnder);
    if (!b || line === null) return;
    const key = normalizeName(event.players?.[playerID]?.name || playerID);
    if (!out[key]) out[key] = {};
    const prop = out[key][odd.statID] || { line, over: null, under: null };
    if (prop.line !== line) return; // the two sides of one line only
    prop[odd.sideID] = toNumber(b.odds);
    out[key][odd.statID] = prop;
  });
  return out;
};

export const parseSgoEvent = (event) => {
  const players = parseTouchdowns(event);
  Object.entries(parseProps(event)).forEach(([key, props]) => {
    players[key] = { ...(players[key] || {}), props };
  });
  return { players };
};

export const findSgoEvent = (events, game) => {
  const home = game.home?.team?.displayName;
  const away = game.away?.team?.displayName;
  const kickoff = game.date ? new Date(game.date).getTime() : null;
  return (
    (events || []).find((e) => {
      if (e.teams?.home?.names?.long !== home || e.teams?.away?.names?.long !== away) return false;
      const starts = e.status?.startsAt || e.startsAt;
      return !kickoff || !starts || Math.abs(new Date(starts).getTime() - kickoff) < 36 * 60 * MINUTE;
    }) || null
  );
};

// ---------- fetching ----------

// The free SportsGameOdds plan has a monthly cap, so TD odds refresh at most
// once per 6-hour window (about 4 requests a day for the whole site, since the
// proxy caches each window's slate at the edge).
const HOUR = 60 * MINUTE;
const SLATE_WINDOW = 6 * HOUR;
const windowStart = (now = Date.now()) => Math.floor(now / SLATE_WINDOW) * SLATE_WINDOW;
const slateExpiry = () => windowStart() + SLATE_WINDOW;
const STORAGE_KEY = 'nflStatsWizard:sgoSlate:v4'; // v1: unfiltered 15 MB slate, v2: another book, v3: TD odds only
let slateCache = null;

// The free plan allows 10 requests a minute, so the slate is also kept in
// localStorage for 30 minutes: reloading the page doesn't spend a request.
const readStoredSlate = () => {
  try {
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null');
    return stored && stored.expires > Date.now() && stored.book === BOOK.id ? stored.events : null;
  } catch {
    return null;
  }
};
const storeSlate = (events) => {
  try {
    ['nflStatsWizard:sgoSlate', 'nflStatsWizard:sgoSlate:v2', 'nflStatsWizard:sgoSlate:v3'].forEach((k) =>
      window.localStorage.removeItem(k),
    );
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ book: BOOK.id, expires: slateExpiry(), events: events.map(slimEvent) }),
    );
  } catch {
    // storage full or blocked – the in-memory cache still works
  }
};

// Anytime TD odds and the player props PLAYER STATS shows. Without this
// filter the slate is ~15 MB (every prop the book offers). PLAYER_ID matches
// any player. More odds per game don't cost more of the free plan, which
// counts games.
export const SLATE_ODD_IDS = [
  'touchdowns-PLAYER_ID-game-yn-yes',
  ...NFL_PROP_STATS.flatMap((stat) => [`${stat}-PLAYER_ID-game-ou-over`, `${stat}-PLAYER_ID-game-ou-under`]),
];

// Only what the page reads, so a week of props fits in localStorage.
const slimEvent = (e) => ({
  eventID: e.eventID,
  startsAt: e.startsAt,
  status: e.status ? { startsAt: e.status.startsAt } : undefined,
  teams: {
    home: { names: { long: e.teams?.home?.names?.long } },
    away: { names: { long: e.teams?.away?.names?.long } },
  },
  players: Object.fromEntries(Object.entries(e.players || {}).map(([id, p]) => [id, { name: p?.name }])),
  odds: Object.fromEntries(
    Object.entries(e.odds || {}).map(([id, o]) => {
      const b = o?.byBookmaker?.[BOOK.id];
      return [
        id,
        {
          statID: o.statID,
          statEntityID: o.statEntityID,
          playerID: o.playerID,
          periodID: o.periodID,
          betTypeID: o.betTypeID,
          sideID: o.sideID,
          bookOverUnder: o.bookOverUnder,
          byBookmaker: b
            ? {
                [BOOK.id]: {
                  odds: b.odds,
                  overUnder: b.overUnder,
                  spread: b.spread,
                  available: b.available,
                  deeplink: b.deeplink,
                },
              }
            : {},
        },
      ];
    }),
  ),
});

const requestSlate = async () => {
  // Rounded to the 6-hour window so everyone in that window sends the identical
  // URL and the proxy's edge cache answers instead of spending the quota.
  const start = windowStart();
  const query = new URLSearchParams({
    leagueID: 'NFL',
    oddsAvailable: 'true',
    bookmakerID: BOOK.id,
    startsAfter: new Date(start - SLATE_WINDOW).toISOString(),
    startsBefore: new Date(start + 6 * 24 * HOUR + SLATE_WINDOW).toISOString(),
    limit: '50',
    oddID: SLATE_ODD_IDS.join(','),
  });
  const url = `/sgo/events?${query}`;
  try {
    return (await fetchJson(url, { ttlMs: 0, timeoutMs: 20000 }))?.data || [];
  } catch (error) {
    // One retry for rate limits and hiccups; a missing key won't fix itself.
    if (error.status === 503) throw error;
    await new Promise((resolve) => setTimeout(resolve, error.status === 429 ? 6000 : 1500));
    return (await fetchJson(url, { ttlMs: 0, timeoutMs: 20000 }))?.data || [];
  }
};

// This week's NFL games with anytime TD odds, in one request (~1 object per game).
const getSgoSlate = async () => {
  if (slateCache && slateCache.expires > Date.now()) return slateCache.value;
  const stored = readStoredSlate();
  if (stored) {
    slateCache = { value: Promise.resolve(stored), expires: slateExpiry() };
    return stored;
  }
  const promise = requestSlate().then((events) => {
    storeSlate(events);
    return events;
  });
  slateCache = { value: promise, expires: slateExpiry() };
  try {
    return await promise;
  } catch (error) {
    slateCache = null; // never cache a failure
    throw error;
  }
};

// { odds: { players } | null, problem, frozen } for one game. problem says why
// odds are missing: null (fine), 'nokey', 'ratelimit', 'offline', 'notlisted'
// or 'started' (kicked off before this device saved its pre-game odds).
// Once a game starts, its odds are the ones saved about 30 minutes before kickoff.
export const getBookOdds = async (game) => {
  if (hasStarted(game)) {
    const saved = frozenOdds(game, 'td');
    return saved ? { odds: saved, problem: null, frozen: true } : { odds: null, problem: 'started' };
  }
  try {
    const event = findSgoEvent(await getSgoSlate(), game);
    if (!event) return { odds: null, problem: 'notlisted' };
    const odds = parseSgoEvent(event);
    saveOddsSnapshot(game, 'td', odds);
    return { odds, problem: null };
  } catch (error) {
    // The proxy answers 503 when SGO_API_KEY isn't configured.
    const problem = error.status === 503 ? 'nokey' : error.status === 429 ? 'ratelimit' : 'offline';
    console.warn(`${BOOK.name} odds unavailable:`, error.message);
    return { odds: null, problem };
  }
};

export const playerMarketsFor = (bookOdds, playerName) => bookOdds?.players?.[normalizeName(playerName)] || null;

// ---------- live game lines (backup for ESPN) ----------

// ESPN sometimes posts no in-game line for an NFL game (its DraftKings line
// just sits at the pregame close). LIVE then asks SportsGameOdds for
// DraftKings' live moneyline, spread and total, for that one game only: the
// free plan counts every game returned, so it's never a whole-slate request.
export const LIVE_ODD_IDS = [
  'points-away-game-ml-away',
  'points-home-game-ml-home',
  'points-away-game-sp-away',
  'points-home-game-sp-home',
  'points-all-game-ou-over',
  'points-all-game-ou-under',
];

// One SportsGameOdds event -> the same shape as ESPN's lines (parseEventOdds),
// or null when DraftKings has nothing open for it.
export const parseSgoMainLines = (event) => {
  const line = (oddID) => bookOf(event?.odds?.[oddID]);
  const awayMl = line('points-away-game-ml-away');
  const homeMl = line('points-home-game-ml-home');
  const awaySp = line('points-away-game-sp-away');
  const homeSp = line('points-home-game-sp-home');
  const over = line('points-all-game-ou-over');
  const under = line('points-all-game-ou-under');
  if (!awayMl && !homeMl && !homeSp && !over) return null;
  const side = (ml, sp) => ({
    favorite: (toNumber(ml?.odds) ?? 0) < 0,
    moneyLine: toNumber(ml?.odds),
    openMoneyLine: null,
    spreadLine: toNumber(sp?.spread),
    openSpreadLine: null,
    spreadOdds: toNumber(sp?.odds),
  });
  const links = {};
  [
    ['awayMl', awayMl],
    ['homeMl', homeMl],
    ['awaySpread', awaySp],
    ['homeSpread', homeSp],
    ['over', over],
    ['under', under],
  ].forEach(([key, b]) => {
    const parsed = parseBetslipLink(b?.deeplink);
    if (parsed) links[key] = parsed;
  });
  const homeSpread = toNumber(homeSp?.spread);
  return {
    provider: `${BOOK.name} (live)`,
    details: '',
    homeSpread,
    away: side(awayMl, awaySp),
    home: side(homeMl, homeSp),
    total: {
      line: toNumber(over?.overUnder ?? under?.overUnder),
      openLine: null,
      overOdds: toNumber(over?.odds),
      underOdds: toNumber(under?.odds),
    },
    links,
  };
};

// SportsGameOdds' id for each game, once found ({ gameId: eventID }).
const sgoEventIds = {};

// DraftKings' live lines for one NFL game from SportsGameOdds, or null.
// The game's id comes from the TD-odds slate this page loads anyway; failing
// that, one request for the NFL games live right now. The proxy shares each
// answer for a minute, so a refresh every 20 seconds still costs at most one
// game a minute while LIVE is open.
export const getSgoLiveLines = async (game) => {
  let eventID = sgoEventIds[game.id];
  if (!eventID) {
    const fromSlate = findSgoEvent(await getSgoSlate().catch(() => []), game);
    if (fromSlate?.eventID) eventID = fromSlate.eventID;
  }
  const oddID = LIVE_ODD_IDS.join(',');
  let event;
  if (eventID) {
    const query = new URLSearchParams({ eventIDs: eventID, bookmakerID: BOOK.id, oddID });
    event = (await fetchJson(`/sgo/events?${query}`, { ttlMs: MINUTE, timeoutMs: 15000 }))?.data?.[0];
  } else {
    const query = new URLSearchParams({ leagueID: 'NFL', live: 'true', bookmakerID: BOOK.id, oddID, limit: '20' });
    const live = (await fetchJson(`/sgo/events?${query}`, { ttlMs: MINUTE, timeoutMs: 15000 }))?.data || [];
    event = findSgoEvent(live, game);
  }
  if (!event) return null;
  sgoEventIds[game.id] = event.eventID;
  return parseSgoMainLines(event);
};
