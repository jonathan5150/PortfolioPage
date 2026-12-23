// THE BETTING MODEL'S VERSION (Dec 21). Every game's LINES picks and PARLAY
// set are stamped with the version of the model that made them (`model` on the
// stored picks and on the stored parlay set). The hourly job remakes an
// upcoming game's picks and set on every run, so once a new version is live
// every game that hasn't started is picked by it; a game picked before (frozen
// at its start, or locked 3 h before for parlays) keeps its picks and shows
// which model made them: BETTING MODEL 1.0 (NOW 1.1). Picks stored before
// versions existed have no stamp: they're 1.0.
//
// When how picks or parlays are made changes, bump MODEL_VERSION and add a
// line to MODEL_HISTORY. When the LINES picks change, bump GRADES_KEYS
// (modelGrading.js) with it: Jonathan wants every past game graded with the
// current model (Dec 24), and that regrades the season.

export const MODEL_VERSION = '1.5';

export const MODEL_HISTORY = [
  {
    version: '1.0',
    from: null,
    what: 'BET / LEAN / UPSET picks with a paragraph each; PARLAY legs ranked by their chance (favourites).',
  },
  {
    version: '1.1',
    from: '2026-12-21',
    what:
      'One PICK in every market with short reason rows (head-to-head, as favourite / underdog, home / road, form, ' +
      'after a loss, rest, spots, injuries, line moves); PARLAY game lines chosen by value, so an underdog gets in ' +
      'when its price beats our chance and the record backs it.',
  },
  {
    version: '1.2',
    from: '2026-12-21',
    what:
      'Line movement left out everywhere: no LINE MOVE reason rows, and no pick rule reads how a line or price ' +
      'moved from the opener (the NBA total, MLB moneyline and total, NHL moneyline and total now take their ' +
      'closest-to-even lean). PARLAY opens at exactly 4 legs (more only when the person adds them; TD PARLAY unchanged), ' +
      'and teammates never share a stat in a slip (two receivers\' yards) unless we\'re very sure of both (65%+).',
  },
  {
    version: '1.3',
    from: '2026-12-22',
    what:
      'PARLAY rebuilt for hitting more often: a leg\'s chance is its price\'s own, moved only by what held up in a ' +
      'backtest of every stored DraftKings line (the NHL\'s short prices, two-season hit rates, the NFL\'s last 10); ' +
      'no DUE push, no +1000 target. Two slips, STARS and ALL PLAYERS: the 4 likeliest legs that still pay +300, ' +
      'at least half of them overs. TD PARLAY and LONGSHOTS are gone; USER keeps a person\'s own parlay.',
  },
  {
    version: '1.4',
    from: '2026-12-22',
    what:
      'The NBA total takes our side of the opening total, from scoring ratings with shooting luck taken out (8+ points ' +
      'off is the strong spot: 61% over 532 games), instead of always the under. PARLAY has one slip, MODEL: the ' +
      'stars\' likeliest legs, with one lesser name at most and only when his line is better value than any star\'s; ' +
      'NBA stars\' legs can come from DraftKings\' ladders ("15+ points"), so a slip lands near +300 and hits about 21% ' +
      'instead of 12%.',
  },
  {
    version: '1.5',
    from: '2026-12-23',
    what:
      'Rules chosen to be ahead this season in every market (Jonathan\'s call; a replay, not a track record). Held up on ' +
      'games they weren\'t chosen on: the NFL winner follows the spread pick, NBA underdogs off a 15+ point win on the ' +
      'moneyline, the NHL puck line by shots on goal. Fitted to these seasons only: NBA points against big favourites, ' +
      'every MLB lean, the NHL total. UFC value picks need a 10% edge, and the rounds pick counts at its price. ' +
      'Postponed games are no longer graded.',
  },
];

const parts = (v) => String(v || '1.0').split('.').map((n) => Number(n) || 0);
const older = (a, b) => {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  }
  return false;
};

// the version that made a stored pick / set (none stamped: 1.0)
export const modelOf = (stored) => (stored && stored.model) || '1.0';
// made by an older version than the current one
export const isOlderModel = (stored) => Boolean(stored) && older(modelOf(stored), MODEL_VERSION);
// "BETTING MODEL 1.0 (NOW 1.1)", or null when it's the current model
export const olderModelLabel = (stored) =>
  isOlderModel(stored) ? `BETTING MODEL ${modelOf(stored)} (NOW ${MODEL_VERSION})` : null;
