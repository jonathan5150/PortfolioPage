import { useEffect, useState } from 'react';
import { emptyTrip, newId, normalizeTrip } from './tripModel';

// Where trips are kept, and the sign-in for them.
//
// Signed in, trips are saved to the account (functions/api/[[path]].js,
// /api/trips), in the live database, so the same trips open on the live site,
// the test site and the dev server. Every change is saved about a second
// later; each save says which version it was based on, and one made over a
// newer version (from another device) stops and asks which copy to keep.
//
// Signed out (or with no server), trips are kept in this browser. Signing in
// moves them into the account.
//
// The open trip is also mirrored to this browser on every change until the
// account has it, so closing the page mid-save loses nothing.

const LOCAL_KEY = 'roadtrip:local'; // { [id]: { id, name, data, updatedAt } }
const CURRENT_KEY = 'roadtrip:current';
const BACKUP_KEY = 'roadtrip:backup'; // { id, data, version, dirty }

// account: 'checking' | 'out' | 'in' | 'unavailable'
// save: 'idle' | 'local' | 'pending' | 'saving' | 'saved' | 'offline' | 'conflict' | 'error'
let state = {
  account: 'checking',
  user: null,
  trips: [], // { id, name, updatedAt }
  current: null, // { id, version, data }
  save: 'idle',
  saveError: '',
  conflict: null, // the other device's copy
  notice: '',
  loading: true,
};
const listeners = new Set();
const setState = (next) => {
  state = { ...state, ...next };
  listeners.forEach((fn) => fn(state));
};

export const useTripStore = () => {
  const [value, setValue] = useState(state);
  useEffect(() => {
    listeners.add(setValue);
    setValue(state);
    return () => listeners.delete(setValue);
  }, []);
  return value;
};

// ---------- browser storage ----------

const readJson = (key, fallback) => {
  try {
    const value = JSON.parse(window.localStorage.getItem(key));
    return value ?? fallback;
  } catch {
    return fallback;
  }
};

const writeJson = (key, value) => {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked
  }
};

const localTrips = () => readJson(LOCAL_KEY, {});
const listOf = (trips) =>
  Object.values(trips)
    .map(({ id, name, updatedAt }) => ({ id, name, updatedAt }))
    .sort((a, b) => b.updatedAt - a.updatedAt);

// ---------- requests ----------

export class TripError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

const api = async (method, path, body, extra = {}) => {
  let response;
  try {
    response = await fetch(`/api/trips${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      ...extra,
    });
  } catch {
    throw new TripError("Couldn't reach the server.", 0);
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    // not JSON: no trips server here
  }
  if (!response.ok || !data) throw new TripError(data?.error || 'Trips are unavailable right now.', response.status, data);
  return data;
};

const signedIn = () => state.account === 'in';

// ---------- saving ----------

let saveTimer = null;
let retryTimer = null;
let saving = null;

const backup = (dirty) => {
  const { current } = state;
  if (current) writeJson(BACKUP_KEY, { id: current.id, data: current.data, version: current.version, dirty });
};

const saveLocal = () => {
  const { current } = state;
  if (!current) return;
  const trips = localTrips();
  trips[current.id] = { id: current.id, name: current.data.name, data: current.data, updatedAt: Date.now() };
  writeJson(LOCAL_KEY, trips);
  setState({ trips: listOf(trips), save: 'local' });
};

const saveNow = async ({ force = false, keepalive = false } = {}) => {
  clearTimeout(saveTimer);
  saveTimer = null;
  const { current } = state;
  if (!current || !signedIn()) return;
  if (saving) {
    // save again once this one is done
    await saving.catch(() => {});
    if (state.save === 'pending') saveNow();
    return;
  }
  const sent = current.data;
  setState({ save: 'saving' });
  saving = api('PUT', `/${current.id}`, { name: sent.name, data: sent, version: current.version, force }, { keepalive });
  try {
    const result = await saving;
    const now = state.current;
    if (now?.id !== current.id) return;
    const changedSince = now.data !== sent;
    setState({
      current: { ...now, version: result.version },
      save: changedSince ? 'pending' : 'saved',
      saveError: '',
      trips: [
        { id: current.id, name: sent.name, updatedAt: result.updatedAt },
        ...state.trips.filter((t) => t.id !== current.id),
      ],
    });
    if (changedSince) saveTimer = setTimeout(saveNow, 600);
    else backup(false);
  } catch (error) {
    if (error.status === 409 && error.data?.trip) {
      setState({ save: 'conflict', conflict: error.data.trip });
    } else if (error.status === 401) {
      // signed out elsewhere: keep the trip on this device
      setState({ account: 'out', user: null, notice: 'You were signed out. This trip is saved on this device for now.' });
      saveLocal();
    } else if (error.status === 0 || error.status >= 500) {
      setState({ save: 'offline', saveError: error.message });
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => saveNow(), 8000);
    } else {
      setState({ save: 'error', saveError: error.message });
    }
  } finally {
    saving = null;
  }
};

const scheduleSave = () => {
  if (!signedIn()) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveLocal, 300);
    return;
  }
  backup(true);
  if (state.save !== 'conflict') setState({ save: 'pending' });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 900);
};

export const flushTrip = () => {
  if (!saveTimer) return;
  if (signedIn()) saveNow({ keepalive: true });
  else saveLocal();
};

// ---------- the open trip ----------

export const updateTrip = (fn) => {
  const { current } = state;
  if (!current) return;
  const data = fn(current.data);
  if (data === current.data) return;
  setState({ current: { ...current, data } });
  if (state.save !== 'conflict') scheduleSave();
};

const show = (id, version, data) => {
  writeJson(CURRENT_KEY, id);
  setState({ current: { id, version, data: normalizeTrip(data) }, conflict: null, save: signedIn() ? 'saved' : 'local' });
};

export const openTrip = async (id) => {
  flushTrip();
  if (!signedIn()) {
    const trip = localTrips()[id];
    if (trip) show(id, 0, trip.data);
    return;
  }
  setState({ loading: true });
  try {
    const { trip } = await api('GET', `/${id}`);
    const saved = readJson(BACKUP_KEY, null);
    if (saved?.id === id && saved.dirty && saved.version === trip.version) {
      // changes this device made that never reached the account
      show(id, trip.version, saved.data);
      scheduleSave();
    } else show(id, trip.version, trip.data);
  } catch (error) {
    setState({ notice: error.message });
  } finally {
    setState({ loading: false });
  }
};

export const createTrip = (name = 'My road trip') => {
  flushTrip();
  const id = newId(14);
  const data = emptyTrip(name);
  setState({ trips: [{ id, name, updatedAt: Date.now() }, ...state.trips] });
  show(id, 0, data);
  if (signedIn()) saveNow();
  else saveLocal();
  return id;
};

export const deleteTrip = async (id) => {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (signedIn()) {
    try {
      await api('DELETE', `/${id}`, {});
    } catch (error) {
      setState({ notice: error.message });
      return;
    }
  } else {
    const trips = localTrips();
    delete trips[id];
    writeJson(LOCAL_KEY, trips);
  }
  const rest = state.trips.filter((t) => t.id !== id);
  setState({ trips: rest, current: state.current?.id === id ? null : state.current });
  if (state.current === null) {
    if (rest.length) openTrip(rest[0].id);
    else createTrip();
  }
};

// the other device's copy, or this one over it
export const resolveConflict = async (keep) => {
  const { conflict, current } = state;
  if (!conflict || !current) return;
  if (keep === 'theirs') {
    show(conflict.id, conflict.version, conflict.data);
    backup(false);
    return;
  }
  setState({ conflict: null, current: { ...current, version: conflict.version } });
  await saveNow({ force: true });
};

// back to this page after a while: pick up changes made on another device
export const refreshTrip = async () => {
  if (!signedIn() || !state.current || saveTimer || saving || state.save === 'conflict') return;
  try {
    const { trips } = await api('GET', '');
    setState({ trips });
    const mine = trips.find((t) => t.id === state.current?.id);
    if (mine && mine.version > state.current.version && !saveTimer && !saving) {
      const { trip } = await api('GET', `/${mine.id}`);
      if (!saveTimer && !saving) show(trip.id, trip.version, trip.data);
    }
  } catch {
    // try again next time
  }
};

// ---------- loading ----------

const openFirst = async (trips) => {
  const remembered = readJson(CURRENT_KEY, null);
  const pick = trips.find((t) => t.id === remembered) || trips[0];
  if (pick) await openTrip(pick.id);
  else createTrip();
};

const loadLocal = async () => {
  const trips = listOf(localTrips());
  setState({ trips, current: null });
  await openFirst(trips);
  setState({ loading: false });
};

// trips made on this device before signing in go into the account
const moveLocalTrips = async () => {
  const trips = localTrips();
  const ids = Object.keys(trips).filter((id) => trips[id]?.data?.places?.length);
  let moved = 0;
  for (const id of ids) {
    const trip = trips[id];
    try {
      // eslint-disable-next-line no-await-in-loop
      await api('PUT', `/${id}`, { name: trip.data.name || trip.name, data: trip.data, version: 0 });
      moved += 1;
      delete trips[id];
    } catch (error) {
      if (error.status === 409) delete trips[id];
    }
  }
  // empty trips that were never used aren't worth keeping
  Object.keys(trips).forEach((id) => {
    if (!trips[id]?.data?.places?.length) delete trips[id];
  });
  writeJson(LOCAL_KEY, Object.keys(trips).length ? trips : null);
  return moved;
};

const loadAccount = async () => {
  setState({ loading: true });
  const moved = await moveLocalTrips();
  const { trips } = await api('GET', '');
  setState({ trips, current: null, notice: moved ? `Moved ${moved} trip${moved > 1 ? 's' : ''} from this device into your account.` : '' });
  await openFirst(trips);
  setState({ loading: false });
};

let started = false;
let lastRefresh = 0;
export const startTrips = async () => {
  if (started) return;
  started = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushTrip();
    else if (Date.now() - lastRefresh > 20000) {
      lastRefresh = Date.now();
      refreshTrip();
    }
  });
  window.addEventListener('pagehide', flushTrip);
  try {
    const data = await api('GET', '/auth/me');
    if (data.user) {
      setState({ account: 'in', user: data.user });
      await loadAccount();
      return;
    }
    setState({ account: 'out' });
  } catch {
    setState({ account: 'unavailable' });
  }
  await loadLocal();
};

// ---------- signing in ----------

const afterSignIn = async (data) => {
  flushTrip();
  setState({ account: 'in', user: data.user });
  try {
    await loadAccount();
  } catch (error) {
    setState({ notice: error.message, loading: false });
  }
};

export const signIn = async (username, password) => afterSignIn(await api('POST', '/auth/login', { username, password }));
export const signUp = async (username, password) => afterSignIn(await api('POST', '/auth/signup', { username, password }));

export const signOut = async () => {
  await saveNow();
  try {
    await api('POST', '/auth/logout', {});
  } catch {
    // signed out here either way
  }
  writeJson(BACKUP_KEY, null);
  writeJson(CURRENT_KEY, null);
  setState({ account: 'out', user: null, conflict: null, save: 'idle' });
  await loadLocal();
};

export const clearNotice = () => setState({ notice: '' });
