// Season strategy search: scores simple side-choosing rules for each market of
// a league on this season's games (and last season's, when collected with
// --suffix=-prev), at flat 1-unit stakes and the price the app grades at.
//   node search.js DATA_DIR LEAGUE [--basis=open|close] [--top=15] [--market=winner|spread|total]
//
// A rule returns the side to take for a game, or null to pass. "Every game"
// rules always pick; the others only pick in the spots they describe.
const fs = require('fs');
const path = require('path');
const { real, implied, load, markets, result, priceOf, usable, tally, fmt } = require('./lib');

const [dir, lg] = process.argv.slice(2);
const opt = (name, fallback) =>
  (process.argv.find((a) => a.startsWith(`--${name}=`)) || '').split('=')[1] || fallback;
const basis = opt('basis', lg === 'nba' ? 'open' : 'close');
const top = Number(opt('top', '15'));
const only = opt('market', null);

const other = (s) => ({ home: 'away', away: 'home', over: 'under', under: 'over' })[s];
const fav = (m) => (m.ml.home <= m.ml.away ? 'home' : 'away');
const dog = (m) => other(fav(m));
const lineFav = (m) => (m.spread.homeLine < 0 ? 'home' : m.spread.homeLine > 0 ? 'away' : fav(m));
// how much the market moved toward a side's win chance, open -> close
const mlMove = (m) =>
  real(m.ml.openHome) && real(m.ml.closeHome) ? implied(m.ml.closeHome) - implied(m.ml.openHome) : null;
const spreadMove = (m) =>
  Number.isFinite(m.spread.openHomeLine) && Number.isFinite(m.spread.closeHomeLine)
    ? m.spread.openHomeLine - m.spread.closeHomeLine // > 0: moved toward home
    : null;
const totalMove = (m) =>
  Number.isFinite(m.total.openLine) && Number.isFinite(m.total.closeLine) ? m.total.closeLine - m.total.openLine : null;
const modelHome = (row) => (row.predictor && Number.isFinite(row.predictor.home) ? row.predictor.home / 100 : null);
const restEdge = (row) => (row.rest ? row.rest.home - row.rest.away : null);
const seasoned = (row, n = 10) => row.scoring && row.scoring.homeGames >= n && row.scoring.awayGames >= n;
const projGap = (row, m) => (row.scoring && Number.isFinite(row.scoring.total) ? row.scoring.total - m.total.line : null);

const range = (a, b, step) => {
  const out = [];
  for (let x = a; x <= b + 1e-9; x += step) out.push(Math.round(x * 100) / 100);
  return out;
};

// ---------- rule families ----------
const RULES = { winner: [], spread: [], total: [] };
const add = (market, name, fn) => RULES[market].push({ name, fn });

// moneyline
add('winner', 'every: home', () => 'home');
add('winner', 'every: away', () => 'away');
add('winner', 'every: favourite', (m) => fav(m));
add('winner', 'every: underdog', (m) => dog(m));
range(110, 200, 10).forEach((t) =>
  add('winner', `every: dog if dog <= +${t}, else fav`, (m) => (m.ml[dog(m)] <= t ? dog(m) : fav(m))),
);
range(-250, -130, 10).forEach((t) =>
  add('winner', `every: fav if fav >= ${t}, else dog`, (m) => (m.ml[fav(m)] >= t ? fav(m) : dog(m))),
);
add('winner', 'every: follow the move (else fav)', (m) => {
  const mv = mlMove(m);
  return mv === null || Math.abs(mv) < 0.005 ? fav(m) : mv > 0 ? 'home' : 'away';
});
add('winner', 'every: fade the move (else fav)', (m) => {
  const mv = mlMove(m);
  return mv === null || Math.abs(mv) < 0.005 ? fav(m) : mv > 0 ? 'away' : 'home';
});
range(0, 0.06, 0.01).forEach((e) =>
  add('winner', `every: model value side >= ${e} (else fav)`, (m, row) => {
    const p = modelHome(row);
    if (p === null) return fav(m);
    const evH = p * (1 + (m.ml.home > 0 ? m.ml.home / 100 : 100 / -m.ml.home)) - 1;
    const evA = (1 - p) * (1 + (m.ml.away > 0 ? m.ml.away / 100 : 100 / -m.ml.away)) - 1;
    if (Math.max(evH, evA) < e) return fav(m);
    return evH >= evA ? 'home' : 'away';
  }),
);
// selective moneyline spots
range(100, 240, 20).forEach((lo) =>
  [40, 80].forEach((w) => {
    add('winner', `only: dog priced +${lo}..+${lo + w}`, (m) => (m.ml[dog(m)] >= lo && m.ml[dog(m)] <= lo + w ? dog(m) : null));
    add('winner', `only: home dog +${lo}..+${lo + w}`, (m) =>
      dog(m) === 'home' && m.ml.home >= lo && m.ml.home <= lo + w ? 'home' : null,
    );
    add('winner', `only: away dog +${lo}..+${lo + w}`, (m) =>
      dog(m) === 'away' && m.ml.away >= lo && m.ml.away <= lo + w ? 'away' : null,
    );
  }),
);
range(-300, -110, 20).forEach((hi) =>
  [40, 80].forEach((w) => {
    add('winner', `only: fav priced ${hi - w}..${hi}`, (m) =>
      m.ml[fav(m)] >= hi - w && m.ml[fav(m)] <= hi ? fav(m) : null,
    );
    add('winner', `only: home fav ${hi - w}..${hi}`, (m) =>
      fav(m) === 'home' && m.ml.home >= hi - w && m.ml.home <= hi ? 'home' : null,
    );
    add('winner', `only: away fav ${hi - w}..${hi}`, (m) =>
      fav(m) === 'away' && m.ml.away >= hi - w && m.ml.away <= hi ? 'away' : null,
    );
  }),
);
range(0.01, 0.05, 0.01).forEach((t) => {
  add('winner', `only: follow a move of ${t}+`, (m) => {
    const mv = mlMove(m);
    return mv === null || Math.abs(mv) < t ? null : mv > 0 ? 'home' : 'away';
  });
  add('winner', `only: fade a move of ${t}+`, (m) => {
    const mv = mlMove(m);
    return mv === null || Math.abs(mv) < t ? null : mv > 0 ? 'away' : 'home';
  });
});
range(0.02, 0.1, 0.02).forEach((e) =>
  add('winner', `only: model value >= ${e}`, (m, row) => {
    const p = modelHome(row);
    if (p === null) return null;
    const evH = p * (1 + (m.ml.home > 0 ? m.ml.home / 100 : 100 / -m.ml.home)) - 1;
    const evA = (1 - p) * (1 + (m.ml.away > 0 ? m.ml.away / 100 : 100 / -m.ml.away)) - 1;
    if (Math.max(evH, evA) < e) return null;
    return evH >= evA ? 'home' : 'away';
  }),
);
[1, 2, 3].forEach((r) =>
  add('winner', `only: rest edge ${r}+ (NBA)`, (m, row) => {
    const e = restEdge(row);
    return e === null || Math.abs(e) < r ? null : e > 0 ? 'home' : 'away';
  }),
);

// spread / run line / puck line
add('spread', 'every: home', () => 'home');
add('spread', 'every: away', () => 'away');
add('spread', 'every: line favourite', (m) => lineFav(m));
add('spread', 'every: line underdog', (m) => other(lineFav(m)));
add('spread', 'every: ML favourite', (m) => fav(m));
add('spread', 'every: ML underdog', (m) => dog(m));
add('spread', 'every: plus-money side', (m) => (m.spread.home >= m.spread.away ? 'home' : 'away'));
add('spread', 'every: minus-money side', (m) => (m.spread.home >= m.spread.away ? 'away' : 'home'));
add('spread', 'every: follow the line move (else line dog)', (m) => {
  const mv = spreadMove(m);
  return !mv ? other(lineFav(m)) : mv > 0 ? 'home' : 'away';
});
add('spread', 'every: fade the line move (else line dog)', (m) => {
  const mv = spreadMove(m);
  return !mv ? other(lineFav(m)) : mv > 0 ? 'away' : 'home';
});
add('spread', 'every: follow the ML move (else line dog)', (m) => {
  const mv = mlMove(m);
  return mv === null || Math.abs(mv) < 0.005 ? other(lineFav(m)) : mv > 0 ? 'home' : 'away';
});
add('spread', 'every: fade the ML move (else line dog)', (m) => {
  const mv = mlMove(m);
  return mv === null || Math.abs(mv) < 0.005 ? other(lineFav(m)) : mv > 0 ? 'away' : 'home';
});
range(1, 15, 1).forEach((t) => {
  add('spread', `only: line dog getting ${t}+`, (m) => (Math.abs(m.spread.homeLine) >= t ? other(lineFav(m)) : null));
  add('spread', `only: line fav laying ${t} or less`, (m) =>
    Math.abs(m.spread.homeLine) <= t && m.spread.homeLine !== 0 ? lineFav(m) : null,
  );
  add('spread', `only: home dog getting ${t}+`, (m) => (m.spread.homeLine >= t ? 'home' : null));
  add('spread', `only: away dog getting ${t}+`, (m) => (-m.spread.homeLine >= t ? 'away' : null));
});
range(0.5, 3, 0.5).forEach((t) => {
  add('spread', `only: follow a line move of ${t}+`, (m) => {
    const mv = spreadMove(m);
    return mv === null || Math.abs(mv) < t ? null : mv > 0 ? 'home' : 'away';
  });
  add('spread', `only: fade a line move of ${t}+`, (m) => {
    const mv = spreadMove(m);
    return mv === null || Math.abs(mv) < t ? null : mv > 0 ? 'away' : 'home';
  });
});
range(0.01, 0.05, 0.01).forEach((t) => {
  add('spread', `only: follow an ML move of ${t}+`, (m) => {
    const mv = mlMove(m);
    return mv === null || Math.abs(mv) < t ? null : mv > 0 ? 'home' : 'away';
  });
  add('spread', `only: fade an ML move of ${t}+`, (m) => {
    const mv = mlMove(m);
    return mv === null || Math.abs(mv) < t ? null : mv > 0 ? 'away' : 'home';
  });
});
range(100, 200, 20).forEach((t) => {
  add('spread', `only: plus-money side at +${t} or more`, (m) => {
    const s = m.spread.home >= m.spread.away ? 'home' : 'away';
    return m.spread[s] >= t ? s : null;
  });
  add('spread', `only: run/puck-line fav when its ML fav is -${t + 30}+`, (m) => {
    const f = fav(m);
    return m.ml[f] <= -(t + 30) && lineFav(m) === f ? f : null;
  });
});
[1, 2, 3].forEach((r) =>
  add('spread', `only: rest edge ${r}+ (NBA)`, (m, row) => {
    const e = restEdge(row);
    return e === null || Math.abs(e) < r ? null : e > 0 ? 'home' : 'away';
  }),
);

// totals
add('total', 'every: over', () => 'over');
add('total', 'every: under', () => 'under');
add('total', 'every: plus-money / cheaper side', (m) => (m.total.over >= m.total.under ? 'over' : 'under'));
add('total', 'every: juiced side', (m) => (m.total.over >= m.total.under ? 'under' : 'over'));
add('total', 'every: follow the move (else under)', (m) => {
  const mv = totalMove(m);
  return !mv ? 'under' : mv > 0 ? 'over' : 'under';
});
add('total', 'every: fade the move (else under)', (m) => {
  const mv = totalMove(m);
  return !mv ? 'under' : mv > 0 ? 'under' : 'over';
});
add('total', 'every: follow the move (else over)', (m) => {
  const mv = totalMove(m);
  return !mv ? 'over' : mv > 0 ? 'over' : 'under';
});
const totalSteps = lg === 'nba' ? range(205, 245, 2.5) : lg === 'nfl' ? range(37, 52, 1) : range(5.5, 10, 0.5);
totalSteps.forEach((t) => {
  add('total', `every: under if total >= ${t}, else over`, (m) => (m.total.line >= t ? 'under' : 'over'));
  add('total', `every: over if total >= ${t}, else under`, (m) => (m.total.line >= t ? 'over' : 'under'));
  add('total', `only: under at ${t}+`, (m) => (m.total.line >= t ? 'under' : null));
  add('total', `only: over at ${t}+`, (m) => (m.total.line >= t ? 'over' : null));
  add('total', `only: under at ${t} or less`, (m) => (m.total.line <= t ? 'under' : null));
  add('total', `only: over at ${t} or less`, (m) => (m.total.line <= t ? 'over' : null));
});
(lg === 'nba' ? range(1, 6, 1) : range(0.5, 1.5, 0.5)).forEach((t) => {
  add('total', `only: follow a move of ${t}+`, (m) => {
    const mv = totalMove(m);
    return mv === null || Math.abs(mv) < t ? null : mv > 0 ? 'over' : 'under';
  });
  add('total', `only: fade a move of ${t}+`, (m) => {
    const mv = totalMove(m);
    return mv === null || Math.abs(mv) < t ? null : mv > 0 ? 'under' : 'over';
  });
});
range(100, 120, 5).forEach((t) => {
  add('total', `only: plus-money side at +${t}+`, (m) => {
    const s = m.total.over >= m.total.under ? 'over' : 'under';
    return m.total[s] >= t ? s : null;
  });
});
if (lg === 'nba') {
  range(0, 10, 1).forEach((g) => {
    add('total', `only: projection ${g}+ off the line, both 10+ games`, (m, row) => {
      const gap = projGap(row, m);
      return gap === null || !seasoned(row) || Math.abs(gap) < g ? null : gap > 0 ? 'over' : 'under';
    });
    add('total', `only: fade a projection ${g}+ off the line, both 10+ games`, (m, row) => {
      const gap = projGap(row, m);
      return gap === null || !seasoned(row) || Math.abs(gap) < g ? null : gap > 0 ? 'under' : 'over';
    });
  });
}

// ---------- scoring ----------
const score = (rows, market, fn) => {
  const bets = [];
  rows.forEach((row) => {
    const m = markets(row, basis);
    if (!m || !usable(m, market)) return;
    const side = fn(m, row);
    if (!side) return;
    bets.push({ price: priceOf(m, market, side), res: result(m, market, side) });
  });
  return tally(bets);
};

const current = load(dir, lg);
const prevFile = path.join(dir, `${lg}-prev.json`);
const prev = fs.existsSync(prevFile) ? load(dir, `${lg}-prev`) : null;
console.log(`${lg.toUpperCase()} at the ${basis} price: ${current.length} games this season${prev ? `, ${prev.length} last season` : ''}`);

['winner', 'spread', 'total']
  .filter((k) => !only || k === only)
  .forEach((market) => {
    const scored = RULES[market].map((r) => ({
      ...r,
      now: score(current, market, r.fn),
      before: prev ? score(prev, market, r.fn) : null,
    }));
    const show = (title, list) => {
      console.log(`\n${market.toUpperCase()} - ${title}`);
      list.slice(0, top).forEach((r) =>
        console.log(`  ${r.name.padEnd(52)} now ${fmt(r.now)}${r.before ? `   | last ${fmt(r.before)}` : ''}`),
      );
    };
    const every = scored.filter((r) => r.name.startsWith('every'));
    const spots = scored.filter((r) => !r.name.startsWith('every') && r.now.n >= Math.max(25, current.length * 0.06));
    show('every game, by units this season', [...every].sort((a, b) => b.now.units - a.now.units));
    show('spots (6%+ of games), by units this season', [...spots].sort((a, b) => b.now.units - a.now.units));
    if (prev) {
      // positive in both seasons, ranked by the worse of the two returns
      const both = scored
        .filter((r) => r.now.n >= 25 && r.before && r.before.n >= 25 && r.now.units > 0 && r.before.units > 0)
        .sort((a, b) => Math.min(b.now.roi, b.before.roi) - Math.min(a.now.roi, a.before.roi));
      show('positive in both seasons (25+ bets each), by the worse return', both);
    }
  });
