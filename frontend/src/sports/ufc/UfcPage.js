import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { onOverlay } from '../shared/utils/overlay';
import FitText from '../shared/components/FitText';
import SportSwitcher from '../shared/components/SportSwitcher';
import DayCalendar from '../shared/components/DayCalendar';
import SlideOpen from '../shared/components/SlideOpen';
import { PANEL_TRANSITION } from '../shared/utils/detailsTiming';
import LastUpdated from '../shared/components/LastUpdated';
import LoadingField from '../shared/components/LoadingField';
import useSwapPhase, { useHeld } from '../shared/hooks/useSwapPhase';
import TitleText from '../shared/components/TitleText';
import { Holdable, ParlayProvider } from '../shared/components/ParlayContext';
import ParlayBar from '../shared/components/ParlayBar';
import { fightLeg } from '../shared/utils/parlayLegs';
import TeamCell from '../shared/components/TeamCell';
import useAsyncData from '../shared/hooks/useAsyncData';
import usePersistentState from '../shared/hooks/usePersistentState';
import { fmtOdds } from '../shared/api/betting';
import { loadUfcModel, gradeUfcPicks, decimalPrice, METHOD_LABEL } from './api/ufcModel';
import ModelPanel from '../shared/components/ModelPanel';
import GamesFilter from '../shared/components/GamesFilter';
import SectionCount from '../shared/components/SectionCount';
import UfcModelResults, { UFC_MARKET_OPTIONS } from './UfcModelResults';
import PicksStamp from '../shared/components/PicksStamp';
import ModelTag from '../shared/components/ModelTag';
import { FactRows } from '../shared/components/Parlay';
import { picksForGame } from '../shared/api/modelGrading';
import SettingsPanel from '../shared/components/SettingsPanel';
import { useModelResultMark } from '../shared/utils/showResults';
import { peekOdds, preloadOdds } from '../shared/utils/preloadOdds';
import useGameFocus, { lineColorFrom } from '../shared/hooks/useGameFocus';
import useBackgroundPrefetch, { byPriority } from '../shared/hooks/useBackgroundPrefetch';
import {
  etDay,
  getUfcFightDetails,
  getUfcFighter,
  getUfcOdds,
  getUfcEventDays,
  getUfcScoreboard,
  headshotUrl,
} from './api/ufcApi';
import '../shared/styles/sports.scss';
import '../shared/league/TeamSport.scss';
import { timeSlots } from '../shared/utils/dayGroups';
import SlotTime from '../shared/components/SlotTime';
import './styles/Ufc.scss';
import '../shared/styles/SportTitles.scss';

// red and blue corners stand in for team colours
const RED = '#b3262b';
const BLUE = '#2a5aa8';
const SEGMENTS = [
  { key: 'main', label: 'MAIN CARD' },
  { key: 'prelims', label: 'PRELIMS' },
  { key: 'early', label: 'EARLY PRELIMS' },
];
const segmentKey = (details) => {
  const s = `${details?.segmentKey || ''} ${details?.segment || ''}`.toLowerCase();
  if (s.includes('early')) return 'early';
  if (s.includes('prelim')) return 'prelims';
  return 'main';
};
const timeLabel = (iso) =>
  iso
    ? new Date(iso)
        .toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
        .toUpperCase()
    : '';

// A fighter shown in a team cell: last name, record, headshot, corner colour.
const asCompetitor = (fighter, color) =>
  fighter && {
    record: fighter.record,
    winner: fighter.winner,
    team: {
      league: 'ufc',
      abbreviation: (fighter.lastName || fighter.name).toUpperCase(),
      displayName: fighter.name,
      logo: headshotUrl(fighter.id),
      color,
    },
  };

// ---------- picks: the backtested UFC model (see ufcModel.js) ----------

const pct = (p) => `${Math.round(p * 100)}%`;
const ResultCorner = ({ grade }) =>
  grade === 'W' || grade === 'L' ? <span className={`pick-result ${grade === 'W' ? 'right' : 'wrong'}`} /> : null;

// why the model likes the winner pick: one row an edge (green for him, red
// against), the chance against the price, then what the pick goes on
const winnerRows = (w) => {
  const me = w.profile || {};
  const op = w.opp || {};
  const rows = [];
  const add = (cat, text, tone) => rows.push({ cat, text, tone });
  const needs = 1 / decimalPrice(w.price);
  if (me.known && op.known) {
    const age = op.ageNow - me.ageNow;
    if (age >= 3) add('AGE', `${Math.round(age)} years younger`, 'for');
    else if (age <= -3) add('AGE', `${Math.round(-age)} years older`, 'against');
    const reach = me.reachCm && op.reachCm ? me.reachCm - op.reachCm : 0;
    if (reach >= 7) add('REACH', `${Math.round(reach / 2.54)} in. longer reach`, 'for');
    else if (reach <= -7) add('REACH', `${Math.round(-reach / 2.54)} in. shorter reach`, 'against');
    if (op.ko_w * me.ko_l < me.ko_w * op.ko_l - 0.03) add('POWER', 'More knockout power against a shakier chin', 'for');
    else if (me.ko_w * op.ko_l < op.ko_w * me.ko_l - 0.03) add('POWER', 'Less knockout power, the shakier chin', 'against');
    if (me.tdpm - op.tdpm > 0.05) add('WRESTLING', 'Lands more takedowns', 'for');
    else if (op.tdpm - me.tdpm > 0.05) add('WRESTLING', 'Lands fewer takedowns', 'against');
    const strike = me.slpm - me.sapm - (op.slpm - op.sapm);
    if (strike > 1) add('STRIKING', 'Out-strikes opponents by more a minute', 'for');
    else if (strike < -1) add('STRIKING', 'Out-struck by more a minute', 'against');
  } else if (!op.known && me.known) add('EXPERIENCE', 'Facing a UFC newcomer', 'for');
  add('OUR CHANCE', `${pct(w.chance)} to win; ${fmtOdds(w.price)} needs ${pct(needs)}`, w.chance > needs ? 'for' : null);
  add('BASIS', w.bet ? 'Value picks: about even over 900 fights (2018-25)' : 'The likelier fighter', null);
  return rows;
};

// every pick is just our PICK (betting model 1.1)
const WinnerPick = ({ w, leg, grade }) => {
  const name = w.fighter?.name || '';
  return (
    <Holdable className="pick-line" leg={leg}>
      <span className="pick-title-row">
        <span className="pick-kind pick">PICK</span>
        <span className="pick-headline">{`${name.toUpperCase()} TO WIN`}</span>
      </span>
      <span className="pick-rows">
        <FactRows rows={winnerRows(w)} />
      </span>
      <span className="pick-odds">ML {fmtOdds(w.price)}</span>
      <ResultCorner grade={grade} />
    </Holdable>
  );
};

const RoundsPick = ({ r, grade }) => {
  const word = r.side === 'over' ? 'OVER' : 'UNDER';
  const price = r.side === 'over' ? r.overOdds : r.underOdds;
  const rows = [
    {
      cat: 'OUR CHANCE',
      text: r.side === 'over' ? `${pct(r.chance)} to go past ${r.line} rounds` : `${pct(r.chance)} to end before ${r.line} rounds`,
      tone: r.chance >= 0.6 ? 'for' : null,
    },
    { cat: 'RECORD', text: 'Right 60% on the last year of fights (64% at 60%+)', tone: null },
    ...(r.posted ? [] : [{ cat: 'LINE', text: 'None posted yet: against the usual line', tone: null }]),
  ];
  return (
    <div className="pick-line">
      <span className="pick-title-row">
        <span className="pick-kind pick">PICK</span>
        <span className="pick-headline">
          {word} {r.line} ROUNDS
        </span>
      </span>
      <span className="pick-rows">
        <FactRows rows={rows} />
      </span>
      {price !== null && price !== undefined && Math.abs(price) >= 100 && (
        <span className="pick-odds">{fmtOdds(price)}</span>
      )}
      <ResultCorner grade={grade} />
    </div>
  );
};

const MethodPick = ({ m, grade }) => (
  <div className="pick-line">
    <span className="pick-title-row">
      <span className="pick-kind pick">PICK</span>
      <span className="pick-headline">ENDS BY {METHOD_LABEL[m.method]}</span>
    </span>
    <span className="pick-rows">
      <FactRows
        rows={[
          {
            cat: 'OUR CHANCES',
            text: `KO/TKO ${pct(m.probs.KO || 0)} · sub ${pct(m.probs.SUB || 0)} · decision ${pct(m.probs.DEC || 0)}`,
            tone: null,
          },
          { cat: 'RECORD', text: 'Right 49% on the last year (always a decision: 42%)', tone: null },
        ]}
      />
    </span>
    <ResultCorner grade={grade} />
  </div>
);

// ---------- fight card ----------

const TaleRow = ({ label, red, blue }) => (
  <div className="ufc-tape-row">
    <span className="ufc-tape-red">{red || '—'}</span>
    <span className="ufc-tape-label">{label}</span>
    <span className="ufc-tape-blue">{blue || '—'}</span>
  </div>
);

const FightPanel = ({ eventId, fight, details }) => {
  const final = fight.status.state === 'post';
  const data = useAsyncData(async () => {
    const [red, blue, odds] = await Promise.all([
      fight.red ? getUfcFighter(fight.red.id).catch(() => null) : null,
      fight.blue ? getUfcFighter(fight.blue.id).catch(() => null) : null,
      getUfcOdds(eventId, fight.id, { final }).catch(() => null),
    ]);
    return { red, blue, odds };
  }, [eventId, fight.id, final]);
  // the picks come from the site's server (made hourly, locked once the fight
  // starts), the same ones every visitor and the MODEL results see
  const modelPicks = useAsyncData(
    () => picksForGame('ufc', { ...fight, eventId }),
    [eventId, fight.id, fight.status.state],
    { keepPrevious: true },
  );
  if (data.loading && !data.data) return <div className="bet-message">Loading the tale of the tape…</div>;
  const { red, blue, odds } = data.data || {};
  const found = modelPicks.data?.picks ? modelPicks.data : null;
  const picks = found?.picks || null;
  const grades = picks && final ? gradeUfcPicks(picks, fight, details?.result) : null;
  return (
    <div className="ufc-panel">
      <div className="ufc-tape">
        <div className="ufc-tape-head">
          <span className="ufc-tape-red">{fight.red?.name}</span>
          <span className="ufc-tape-label">TALE OF THE TAPE</span>
          <span className="ufc-tape-blue">{fight.blue?.name}</span>
        </div>
        {(red?.nickname || blue?.nickname) && (
          <TaleRow
            label="NICKNAME"
            red={red?.nickname && `"${red.nickname}"`}
            blue={blue?.nickname && `"${blue.nickname}"`}
          />
        )}
        <TaleRow label="RECORD" red={red?.record || fight.red?.record} blue={blue?.record || fight.blue?.record} />
        <TaleRow label="KO WINS" red={red?.koWins} blue={blue?.koWins} />
        <TaleRow label="SUB WINS" red={red?.subWins} blue={blue?.subWins} />
        <TaleRow label="AGE" red={red?.age} blue={blue?.age} />
        <TaleRow label="HEIGHT" red={red?.height} blue={blue?.height} />
        <TaleRow label="REACH" red={red?.reach} blue={blue?.reach} />
        <TaleRow label="WEIGHT" red={red?.weight} blue={blue?.weight} />
        <TaleRow label="STANCE" red={red?.stance} blue={blue?.stance} />
        <TaleRow label="STYLE" red={red?.style} blue={blue?.style} />
        <TaleRow label="FROM" red={red?.country || fight.red?.country} blue={blue?.country || fight.blue?.country} />
      </div>

      {odds ? (
        <>
          <div className="ufc-odds">
            <Holdable
              className="ufc-odds-cell"
              style={{ borderColor: RED }}
              leg={!final && odds.byId[fight.red?.id] ? fightLeg(eventId, fight, fight.red, odds) : null}
            >
              <span className="ufc-odds-name">{fight.red?.shortName}</span>
              <span className="ufc-odds-price">{fmtOdds(odds.byId[fight.red?.id])}</span>
            </Holdable>
            <Holdable
              className="ufc-odds-cell"
              style={{ borderColor: BLUE }}
              leg={!final && odds.byId[fight.blue?.id] ? fightLeg(eventId, fight, fight.blue, odds) : null}
            >
              <span className="ufc-odds-name">{fight.blue?.shortName}</span>
              <span className="ufc-odds-price">{fmtOdds(odds.byId[fight.blue?.id])}</span>
            </Holdable>
            {odds.rounds !== null && (
              <div className="ufc-odds-cell">
                <span className="ufc-odds-name">ROUNDS O/U</span>
                <span className="ufc-odds-price">{odds.rounds}</span>
              </div>
            )}
          </div>
          {picks && (
            <div className="pick-lines">
              <ModelTag of={found} />
              <WinnerPick
                w={picks.winner}
                grade={grades?.winner}
                leg={!final ? fightLeg(eventId, fight, picks.winner.fighter, odds) : null}
              />
              <RoundsPick r={picks.rounds} grade={grades?.rounds} />
              <MethodPick m={picks.method} grade={grades?.method} />
            </div>
          )}
          {!picks && (
            <div className="bet-message small">
              {modelPicks.loading
                ? 'Loading the picks…'
                : final
                  ? 'No model pick for this fight.'
                  : 'No picks yet: the server makes them hourly once odds are posted.'}
            </div>
          )}
          <PicksStamp found={found} />
        </>
      ) : (
        <div className="bet-message small">No odds posted for this fight.</div>
      )}
    </div>
  );
};

const FightCard = ({ eventId, fight, details, sectionsReady, isOpen, onToggle, hideMode, hidden, onToggleHidden }) => {
  const { state } = fight.status;
  // SETTINGS > SHOW RESULTS: the model's winner pick, right or wrong
  const mark = useModelResultMark(
    'ufc',
    { id: fight.id, status: { state } },
    fight.red?.winner ? 'away' : fight.blue?.winner ? 'home' : null,
  );
  // the win chances need this fight's odds - fetched only once the card is on
  // screen in its real section (card segments loaded) and only before the
  // result is in
  const odds = useAsyncData(() => getUfcOdds(eventId, fight.id).catch(() => null), [eventId, fight.id], {
    enabled: state !== 'post' && sectionsReady,
    initial: state !== 'post' ? peekOdds(`ufc:${eventId}:${fight.id}`) : undefined,
  }).data;
  const [hasOpened, setHasOpened] = useState(false);
  useEffect(() => {
    if (isOpen) {
      setHasOpened(true);
      return undefined;
    }
    // the closed game's panel is let go only after the list has glided back
    // (letting it go mid-glide made the glide stutter on a slow phone)
    const t = setTimeout(() => setHasOpened(false), 2000);
    return () => clearTimeout(t);
  }, [isOpen]);
  const innerRef = useRef(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    if (!isOpen) {
      setHeight(0);
      return undefined;
    }
    const inner = innerRef.current;
    if (!inner) return undefined;
    setHeight(inner.scrollHeight);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const o = new ResizeObserver(() => setHeight(inner.scrollHeight));
    o.observe(inner);
    return () => o.disconnect();
  }, [isOpen, hasOpened]);

  const result = details?.result;
  const right =
    state === 'post'
      ? result
        ? `${result.method}${result.round ? ` · R${result.round} ${result.clock}` : ''}`
        : 'Final'
      : state === 'in'
        ? `● R${fight.status.period || 1} ${fight.status.displayClock || ''}`
        : timeLabel(fight.date);
  const score = (f) =>
    state === 'post' ? (f?.winner ? 'W' : fight.red?.winner || fight.blue?.winner ? 'L' : 'D') : '';

  return (
    <div
      className={`game-slot ufc-fight ${isOpen ? 'open' : ''} ${hideMode ? 'hide-mode' : ''} ${hidden ? 'hidden-game' : ''}`}
      style={{ '--ring-away': RED, '--ring-home': BLUE }}
    >
      {hideMode && (
        <label className="hide-check">
          {/* ticked: shown; unticked: hidden */}
          <input
            type="checkbox"
            checked={!hidden}
            onChange={() => onToggleHidden(fight.id)}
            aria-label={`Show ${fight.red?.name || ''} vs ${fight.blue?.name || ''}`}
          />
        </label>
      )}
      <span className="game-ring" aria-hidden="true" />
      <div
        className="game-slot-body"
        onClickCapture={(e) => {
          if (!hideMode) return;
          e.preventDefault();
          e.stopPropagation();
          onToggleHidden(fight.id);
        }}
      >
        {hidden && <div className="hidden-overlay">HIDDEN</div>}
        <div className="game-slot-content">
          <div className="score-grid ufc-grid" onClick={onToggle}>
            <TeamCell
              side="away"
              competitor={asCompetitor(fight.red, RED)}
              score={score(fight.red)}
              showOdds={state !== 'post'}
              moneyLine={odds?.byId[fight.red?.id]}
              isWinner={fight.red?.winner}
              isLoser={state === 'post' && fight.blue?.winner}
              result={fight.red?.winner ? mark : null}
              corner="top"
              expanded={isOpen}
            />
            <TeamCell
              side="home"
              competitor={asCompetitor(fight.blue, BLUE)}
              score={score(fight.blue)}
              showOdds={state !== 'post'}
              moneyLine={odds?.byId[fight.blue?.id]}
              isWinner={fight.blue?.winner}
              isLoser={state === 'post' && fight.red?.winner}
              result={fight.blue?.winner ? mark : null}
              corner="top"
              expanded={isOpen}
            />
            <div className="ufc-fight-row">
              <span className="ufc-fight-class">
                {fight.weightClass.toUpperCase()} · {fight.rounds} RDS
              </span>
              <span className={`ufc-fight-result ${state}`}>{right}</span>
            </div>
          </div>
          <div
            className="game-data-container stat-toggle-container"
            style={{
              overflow: 'hidden',
              height: isOpen ? `${height}px` : '0px',
              opacity: isOpen ? 1 : 0,
              padding: isOpen ? '5px' : '0 5px',
              marginBottom: isOpen ? '2.5px' : '0', // the same gap inside the ring as at the top and sides
              borderWidth: isOpen ? '2px' : '0px',
              pointerEvents: isOpen ? 'auto' : 'none',
              transition: PANEL_TRANSITION,
              boxSizing: 'content-box',
            }}
          >
            <div ref={innerRef}>{hasOpened && <FightPanel eventId={eventId} fight={fight} details={details} />}</div>
          </div>
        </div>
      </div>
    </div>
  );
};

// ---------- the event's model results ----------

// ---------- page ----------

const UfcPage = () => {
  const [day, setDay] = useState(null); // the event's US Eastern date, YYYYMMDD
  const [board, setBoard] = useState(null);
  // the card's fight details (which section each fight is in, results),
  // fetched with the board during the loading screen: { eventId, data }
  const [firstDetails, setFirstDetails] = useState(null);
  // another card was picked and isn't in yet: the loading screen shows under
  // the header, with everything else hidden
  const [switching, setSwitching] = useState(false);
  // the old card fades out to the loading screen, the new one fades in
  const swap = useSwapPhase(switching);
  const showLoader = swap === 'loader';
  const [error, setError] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [calendar, setCalendar] = useState([]);

  // the first load asks ESPN for "the current event" and learns its day from
  // that; setting the day must not download the same board a second time
  const seededDay = useRef(null);
  useEffect(() => {
    if (day && seededDay.current === day) {
      seededDay.current = null;
      return undefined;
    }
    seededDay.current = null;
    let active = true;
    getUfcScoreboard(day, { live: refresh > 0 })
      // the loading screen stays up until the card's moneylines are in and each
      // fight is known to be on the MAIN CARD, PRELIMS or EARLY PRELIMS (at most
      // a few seconds; anything slower fills in after, as before)
      .then((data) => {
        if (refresh > 0 || !data.event) return { data, details: null };
        const { id, fights } = data.event;
        const live = fights.some((f) => f.status.state === 'in');
        const details = Promise.race([
          getUfcFightDetails(id, fights, { live }).catch(() => null),
          new Promise((resolve) => setTimeout(() => resolve(null), 6000)),
        ]);
        const odds = preloadOdds(
          fights
            .filter((f) => f.status.state !== 'post')
            .map((f) => ({
              key: `ufc:${id}:${f.id}`,
              load: () => getUfcOdds(id, f.id).catch(() => null),
            })),
        );
        return Promise.all([details, odds]).then(([d]) => ({ data, details: d }));
      })
      .then(({ data, details: firstData }) => {
        if (!active) return;
        setSwitching(false);
        if (firstData && data.event) setFirstDetails({ eventId: data.event.id, data: firstData });
        setBoard(data);
        setError(null);
        if (data.calendar.length) setCalendar(data.calendar);
        if (!day && data.event?.date) {
          seededDay.current = etDay(data.event.date);
          setDay(seededDay.current);
        }
      })
      .catch((e) => {
        if (!active) return;
        setSwitching(false);
        setError(e);
      });
    return () => {
      active = false;
    };
  }, [day, refresh]);

  // the old card stays while it fades out, even if the new one is in
  const event = useHeld(board, swap === 'out')?.event;
  const live = Boolean(event?.fights.some((f) => f.status.state === 'in'));
  useEffect(() => {
    const id = setInterval(
      () => document.visibilityState !== 'hidden' && setRefresh((r) => r + 1),
      live ? 20000 : 300000,
    );
    return () => clearInterval(id);
  }, [live]);

  const details = useAsyncData(
    () => (event ? getUfcFightDetails(event.id, event.fights, { live }) : null),
    [event?.id, live, live ? refresh : 0],
    { enabled: Boolean(event) },
  );
  // until that answers, the details fetched during the loading screen, so the
  // fights are in their right sections from the first frame
  const cardDetails = details.data || (firstDetails && firstDetails.eventId === event?.id ? firstDetails.data : null);

  // ---- FILTER > FIGHTS: hide fights you don't care about (saved) ----
  const [hiddenIds, setHiddenIds] = usePersistentState('hiddenFights', []);
  const hiddenSet = useMemo(() => new Set(hiddenIds), [hiddenIds]);
  const showFights = useCallback(
    (list) => {
      const ids = new Set(list.map((f) => f.id));
      setHiddenIds((prev) => prev.filter((id) => !ids.has(id)));
    },
    [setHiddenIds],
  );
  const hideFights = useCallback(
    (list) => setHiddenIds((prev) => [...new Set([...prev, ...list.map((f) => f.id)])]),
    [setHiddenIds],
  );
  const shownFights = useMemo(
    () => (!event ? [] : event.fights.filter((f) => !hiddenSet.has(f.id))),
    [event, hiddenSet],
  );
  const visibleCount = shownFights.length;
  // the card's fights for the FILTER list, main event first
  const cardFights = useMemo(() => (event ? [...event.fights].sort((a, b) => b.order - a.order) : []), [event]);

  const [openId, setOpenId] = useState(null);
  // around the open fight: everything else fades (.game-focus), the lines turn
  // the red and blue corners' colours, tap outside to close, the slide up to the
  // top of the scrolling box and back (see useGameFocus)
  const panelRef = useRef(null);
  const openFight = openId && shownFights.some((f) => f.id === openId) ? openId : null;
  // each fight's panel (tale of the tape, odds, picks) loaded quietly in the
  // background (see useBackgroundPrefetch); with fights live it waits while
  // one is open, otherwise it keeps going even then
  const fightsLive = shownFights.some((f) => f.status.state === 'in');
  useBackgroundPrefetch(
    event
      ? [
          { key: 'ufc:model', run: () => loadUfcModel() },
          ...byPriority(shownFights).flatMap((f) => [
            ...[f.red, f.blue]
              .filter(Boolean)
              .map((c) => ({ key: `ufc:fighter:${c.id}`, run: () => getUfcFighter(c.id) })),
            {
              key: `ufc:odds:${event.id}:${f.id}`,
              run: () => getUfcOdds(event.id, f.id, { final: f.status.state === 'post' }),
            },
          ]),
          // every fight's picks, asked for together (one request)
          ...(shownFights.length
            ? [
                {
                  key: `ufc:picks:${event.id}:${shownFights.map((f) => f.id).join(',')}`,
                  run: () => Promise.all(shownFights.map((f) => picksForGame('ufc', { ...f, eventId: event.id }))),
                },
              ]
            : []),
        ]
      : [],
    { paused: fightsLive && Boolean(openFight) },
  );
  const { focusSpace } = useGameFocus({
    openKey: openFight,
    lineA: lineColorFrom(RED),
    lineB: lineColorFrom(BLUE),
    onClose: () => setOpenId(null),
    panelRef,
  });
  // each part of the card with its shown fights and how many the FILTER hides
  const sections = useMemo(() => {
    if (!event) return [];
    const by = { main: [], prelims: [], early: [] };
    const hidden = { main: 0, prelims: 0, early: 0 };
    [...event.fights]
      .sort((a, b) => b.order - a.order) // main event first
      .forEach((f) => {
        const key = segmentKey(cardDetails?.[f.id]);
        if (hiddenSet.has(f.id)) hidden[key] += 1;
        else by[key].push(f);
      });
    return SEGMENTS.map((s) => ({ ...s, fights: by[s.key], hidden: hidden[s.key] })).filter(
      (s) => s.fights.length || s.hidden,
    );
  }, [event, hiddenSet, cardDetails]);

  const cookieName = event ? `ufcCollapsed_${event.id}` : null;
  const [savedCollapsed, setSavedCollapsed] = useState(null);
  // not saved anywhere: every event starts from the default view
  useEffect(() => setSavedCollapsed(null), [cookieName]);
  const collapsed = savedCollapsed || new Set(sections.map((s) => s.key).filter((k) => k !== 'main'));
  const toggleSection = (key, fights) => {
    const next = new Set(collapsed);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSavedCollapsed(next);
    if (fights.some((f) => f.id === openId)) setOpenId(null);
  };

  // previous / next event on the calendar
  // where the shown event sits on the calendar: the entry nearest its start
  const index = useMemo(() => {
    if (!event?.date || !calendar.length) return -1;
    const t = new Date(event.date).getTime();
    let best = -1;
    let bestGap = Infinity;
    calendar.forEach((c, i) => {
      const gap = Math.abs(new Date(c.startDate).getTime() - t);
      if (gap < bestGap) {
        best = i;
        bestGap = gap;
      }
    });
    return best;
  }, [event?.date, calendar]);
  // the event before / after: from the shown event, or (on a day with no
  // event) from the picked day
  const target = (dir) => {
    if (index >= 0) return calendar[index + dir] || null;
    if (!day) return null;
    const list = calendar.filter((c) => (dir > 0 ? c.day > day : c.day < day));
    return (dir > 0 ? list[0] : list[list.length - 1]) || null;
  };
  const go = (dir) => {
    const t = target(dir);
    if (t) {
      if (t.day !== day) setSwitching(true);
      setDay(t.day);
      setOpenId(null);
    }
  };

  // the calendar: days, with event days lit gold
  const [pickingDay, setPickingDay] = useState(false);
  const dayRef = useRef(null);
  useEffect(() => {
    if (!pickingDay) return undefined;
    const close = (e) => {
      if (!dayRef.current?.contains(e.target) && !onOverlay(e.target)) setPickingDay(false);
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [pickingDay]);
  const pickDay = (key) => {
    if (key !== day) setSwitching(true);
    setDay(key);
    setPickingDay(false);
    setOpenId(null);
  };
  const onToggle = useCallback((id) => setOpenId((prev) => (prev === id ? null : id)), []);

  if (error && !board) {
    return (
      <div className="nfl-data-container">
        <p className="noGames">Couldn't load the UFC schedule.</p>
      </div>
    );
  }
  if (!board) {
    return (
      <div className="nfl-data-container loading-background">
        <LoadingField />
      </div>
    );
  }

  const shortTitle = (event?.name || '').split(':')[0] || 'UFC';
  return (
    <ParlayProvider>
      {/* pinned layout: the header stays put and everything under it scrolls in
          its own box; game-focus fades everything but an open fight */}
      <div className="nfl-data-container pinned-layout">
        <div className={`matchup-card fade-in ${openFight ? 'game-focus' : ''} ${focusSpace ? 'focus-space' : ''}`}>
          <div className="nflDataNavbar pinned-header">
            <h1 className="nfl-title sport-title-ufc">
              <span className="nfl-title-badge">UFC</span>
              <TitleText>Stats Guide</TitleText>
            </h1>
            <div className="controls">
              <div className="controls-left">
                <SportSwitcher current="ufc" />
              </div>
              <div className="week-control" ref={dayRef}>
                <button
                  type="button"
                  className="nfl-control-button week-step"
                  aria-label="Previous event"
                  disabled={!target(-1)}
                  onClick={() => go(-1)}
                >
                  ◀
                </button>
                <button
                  type="button"
                  className="nfl-control-button week-button ufc-event-button"
                  title={event?.name}
                  onClick={() => setPickingDay((o) => !o)}
                >
                  <FitText>
                    {event ? shortTitle.replace(/^UFC Fight Night/i, 'FIGHT NIGHT').toUpperCase() : 'NO EVENT'}
                  </FitText>
                </button>
                <button
                  type="button"
                  className="nfl-control-button week-step"
                  aria-label="Next event"
                  disabled={!target(1)}
                  onClick={() => go(1)}
                >
                  ▶
                </button>
                {pickingDay && (
                  <div className="nfl-dropdown-menu week-dropdown league-day-picker">
                    <DayCalendar
                      value={day}
                      onPick={pickDay}
                      onToday={() => pickDay(null)}
                      loadEventDays={getUfcEventDays}
                    />
                  </div>
                )}
              </div>
              <div className="controls-right">
                <GamesFilter
                  games={cardFights}
                  gamesLabel="FIGHTS"
                  isShown={(f) => !hiddenSet.has(f.id)}
                  onShowGame={(f) => showFights([f])}
                  onHideGame={(f) => hideFights([f])}
                  onShowAllGames={() => showFights(cardFights)}
                  onHideAllGames={() => hideFights(cardFights)}
                  counts={{ gamesShown: visibleCount, gamesTotal: event?.fights.length || 0 }}
                  renderGame={(f) => (
                    <span className="games-menu-names">
                      {(f.red?.lastName || f.red?.name || '').toUpperCase()}
                      <br />
                      {(f.blue?.lastName || f.blue?.name || '').toUpperCase()}
                    </span>
                  )}
                  washOf={() => `linear-gradient(135deg, ${RED}99 0%, ${BLUE}99 100%)`}
                  sport="ufc"
                />
              </div>
            </div>
          </div>

          <div className="nfl-scroll-panel" ref={panelRef} data-swap={swap}>
            {showLoader && <LoadingField className="inline-loading" />}
            {event && !showLoader && (
              <div className="ufc-event-head">
                <div className="ufc-event-name">{event.name}</div>
                <div className="ufc-event-meta">
                  {timeLabel(event.date)}
                  {event.venue ? ` · ${event.venue}` : ''}
                  {event.city ? `, ${event.city}` : ''}
                </div>
              </div>
            )}

            {!showLoader && (
              <div className={`matchup-container ${openId ? 'has-open' : ''}`}>
                {!event ? (
                  <p className="noGames">No UFC event found.</p>
                ) : !sections.length ? (
                  <p className="noGames">Every fight is hidden. Use FILTER to bring some back.</p>
                ) : (
                  sections.map((section) => (
                    <div key={section.key} className={`game-section ${collapsed.has(section.key) ? 'collapsed' : ''}`}>
                      <button
                        type="button"
                        className={`game-section-label ${collapsed.has(section.key) ? 'collapsed' : ''}`}
                        aria-expanded={!collapsed.has(section.key)}
                        onClick={() => toggleSection(section.key, section.fights)}
                      >
                        <span className="game-section-name">
                          {section.label}
                          <span className="gold-caret" aria-hidden="true" />
                        </span>
                        <SectionCount shown={section.fights.length} hidden={section.hidden} />
                      </button>
                      <SlideOpen open={!collapsed.has(section.key)} className="game-section-body">
                        {section.fights.length > 0 && (
                          <div className="game-container game-group">
                          <div className="game-group-time">
                            {timeLabel(section.fights[section.fights.length - 1]?.date)}
                          </div>
                          {/* fights in a row that start at the same time share one gold time */}
                          {timeSlots(section.fights).map((slot) => (
                            <React.Fragment key={slot.key}>
                              <SlotTime slot={slot} />
                              {slot.games.map((fight) => {
                                const main = section.key === 'main' && fight === section.fights[0];
                                return (
                                  // game-cell: one fight (one cell of the grid on a wide screen)
                                  <div key={fight.id} className={`game-cell ${main ? 'main-event' : ''}`}>
                                    {main && <div className="ufc-main-event-tag">MAIN EVENT</div>}
                                    <FightCard
                                      eventId={event.id}
                                      fight={fight}
                                      details={cardDetails?.[fight.id]}
                                      sectionsReady={Boolean(cardDetails || details.error)}
                                      isOpen={openId === fight.id}
                                      onToggle={() => onToggle(fight.id)}
                                    />
                                  </div>
                                );
                              })}
                            </React.Fragment>
                          ))}
                        </div>
                        )}
                      </SlideOpen>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* side-rail: beside the fights on a wide screen, under them on a phone */}
            {/* SETTINGS, the only box (since Dec 14): OPTIONS, MODEL and
                ACCOUNT inside it */}
            <div className="side-rail">
              {!showLoader && (
                <SettingsPanel
                  model={
                    event ? (
                      <ModelPanel marketOptions={UFC_MARKET_OPTIONS} embedded>
                        {({ unit, filter, minOdds }) => (
                          <UfcModelResults event={event} stake={unit} filter={filter} minOdds={minOdds} />
                        )}
                      </ModelPanel>
                    ) : null
                  }
                />
              )}
              {!showLoader && <LastUpdated />}
            </div>
          </div>
          <ParlayBar />
        </div>
      </div>
    </ParlayProvider>
  );
};

export default UfcPage;
