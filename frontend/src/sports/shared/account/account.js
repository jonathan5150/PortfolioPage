import { useEffect, useState } from 'react';
import { applyPreference, readPreference, setPreferenceWriteListener } from '../hooks/usePersistentState';

// ACCOUNT: signing in, and the choices that follow a signed-in visitor between
// devices. The server side is functions/api/[[path]].js (Cloudflare D1).
//
// Synced so far: the TEAMS choices for each sport (selectedTeams for the NFL,
// selectedTeams:<league> for the others), and the site's FONT, COLORS and
// STYLE (siteFont, siteColor, siteLook: utils/siteLook.js), SHOW SCOREBOARDS,
// WINNER STYLE (winnerStyle: utils/winnerStyle.js) and SHOW RESULTS
// (showResults: utils/showResults.js), PARLAY's leg types (parlayKindsOff:
// utils/parlayKinds.js) and edited parlays (parlaySlips: Parlay.js). When someone signs
// in, what's in their account replaces this device's choices; anything the
// account doesn't have yet is copied up from this device (so a new account
// starts with the choices already made). After that every change is saved to
// the account.
// Signing out leaves this device's choices as they are.

export const isSyncedPreference = (key) =>
  key === 'selectedTeams' ||
  key.startsWith('selectedTeams:') ||
  key === 'siteFont' ||
  key === 'siteColor' ||
  key === 'siteLook' ||
  key === 'showScoreboards' ||
  key === 'winnerStyle' ||
  key === 'showResults' ||
  key === 'defaultGameTab' ||
  key === 'defaultPlayerMode' ||
  key === 'tieDye' ||
  key === 'parlayKindsOff' ||
  key === 'parlaySlips';

// status: 'checking' (first look), 'out', 'in', or 'unavailable' (no accounts
// on this copy of the site, or the server can't be reached)
let state = { status: 'checking', user: null };
const listeners = new Set();
const setState = (next) => {
  state = { ...state, ...next };
  listeners.forEach((fn) => fn(state));
};

export const useAccount = () => {
  const [value, setValue] = useState(state);
  useEffect(() => {
    listeners.add(setValue);
    setValue(state);
    return () => listeners.delete(setValue);
  }, []);
  return value;
};

// ---------- requests ----------

export class AccountError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const request = async (method, path, body) => {
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new AccountError("Couldn't reach the server. Check your connection and try again.", 0);
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    // not JSON: the dev server without the accounts server, or an outage
  }
  if (!response.ok || !data) {
    throw new AccountError(data?.error || 'Accounts are unavailable right now.', response.status);
  }
  return data;
};

// ---------- syncing saved choices ----------

const pending = new Map(); // key -> value not yet saved to the account
let flushTimer = null;
let retryTimer = null;

const flush = async () => {
  clearTimeout(flushTimer);
  flushTimer = null;
  if (state.status !== 'in' || !pending.size) return;
  const prefs = Object.fromEntries(pending);
  pending.clear();
  try {
    await request('PUT', 'prefs', { prefs });
  } catch (error) {
    if (error.status === 401) {
      setState({ status: 'out', user: null });
      return;
    }
    // keep them (unless changed since) and try again shortly
    Object.entries(prefs).forEach(([k, v]) => {
      if (!pending.has(k)) pending.set(k, v);
    });
    clearTimeout(retryTimer);
    retryTimer = setTimeout(flush, 8000);
  }
};

const queue = (key, value) => {
  pending.set(key, value);
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, 600);
};

setPreferenceWriteListener((key, value) => {
  if (state.status === 'in' && isSyncedPreference(key)) queue(key, value);
});

// keys this device has a choice for, among the synced ones
const localSyncedKeys = () => {
  const keys = [];
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const full = window.localStorage.key(i) || '';
      const key = full.startsWith('nflStatsWizard:') ? full.slice('nflStatsWizard:'.length) : null;
      if (key && isSyncedPreference(key)) keys.push(key);
    }
  } catch {
    // storage blocked
  }
  return keys;
};

const adopt = (data) => {
  const prefs = data.prefs || {};
  Object.entries(prefs).forEach(([key, value]) => {
    if (isSyncedPreference(key)) applyPreference(key, value);
  });
  setState({ status: 'in', user: data.user });
  localSyncedKeys()
    .filter((key) => !(key in prefs))
    .forEach((key) => {
      const value = readPreference(key, null);
      if (value !== null) queue(key, value);
    });
};

// ---------- session ----------

let lastChecked = 0;
let checking = null;

export const refreshAccount = () => {
  if (checking) return checking;
  lastChecked = Date.now();
  checking = request('GET', 'auth/me')
    .then((data) => {
      if (data.user) adopt(data);
      // the dev server without the accounts server (setupProxy.js)
      else if (data.unavailable) {
        if (state.status !== 'in') setState({ status: 'unavailable', user: null });
      } else setState({ status: 'out', user: null });
    })
    .catch((error) => {
      // 503: this copy of the site has no accounts database; 404: the dev
      // server without the accounts server; 0: offline. Someone already
      // signed in stays signed in through a dropped connection.
      if (state.status !== 'in') setState({ status: 'unavailable', user: null });
    })
    .finally(() => {
      checking = null;
    });
  return checking;
};

let started = false;
export const startAccount = () => {
  if (started || typeof window === 'undefined') return;
  started = true;
  refreshAccount();
  // coming back to the page after a while: pick up changes made on another device
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastChecked > 2 * 60000) refreshAccount();
    if (document.visibilityState === 'hidden') flush();
  });
};

export const signUp = async (username, password) => adopt(await request('POST', 'auth/signup', { username, password }));

export const signIn = async (username, password) => adopt(await request('POST', 'auth/login', { username, password }));

export const signOut = async () => {
  await flush();
  try {
    await request('POST', 'auth/logout', {});
  } finally {
    pending.clear();
    setState({ status: 'out', user: null });
  }
};

export const changePassword = (current, next) => request('POST', 'auth/password', { current, next });

export const deleteAccount = async (password) => {
  await request('POST', 'auth/delete', { password });
  pending.clear();
  setState({ status: 'out', user: null });
};
