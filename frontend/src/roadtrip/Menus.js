import { useState } from 'react';
import { createTrip, deleteTrip, openTrip, signIn, signOut, signUp } from './tripStore';

// ---------- ACCOUNT ----------

export function AccountMenu({ store, onClose }) {
  const [mode, setMode] = useState('in');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (store.account === 'in') {
    return (
      <div className="rt-menu rt-menu-right">
        <p className="rt-menu-text">
          Signed in as <strong>{store.user?.username}</strong>. Your trips are saved to your account and open on any device.
        </p>
        <button
          type="button"
          className="rt-btn"
          onClick={async () => {
            await signOut();
            onClose();
          }}
        >
          Sign out
        </button>
      </div>
    );
  }

  if (store.account === 'unavailable') {
    return (
      <div className="rt-menu rt-menu-right">
        <p className="rt-menu-text">Accounts can't be reached right now, so trips are saved in this browser. They'll move into your account when you sign in.</p>
      </div>
    );
  }

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (mode === 'in') await signIn(username, password);
      else await signUp(username, password);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rt-menu rt-menu-right">
      <div className="rt-tabs">
        <button type="button" className={`rt-tab${mode === 'in' ? ' is-on' : ''}`} onClick={() => setMode('in')}>
          Sign in
        </button>
        <button type="button" className={`rt-tab${mode === 'up' ? ' is-on' : ''}`} onClick={() => setMode('up')}>
          New account
        </button>
      </div>
      <form className="rt-form" onSubmit={submit}>
        <input
          className="rt-input"
          autoComplete="username"
          placeholder="Username"
          value={username}
          autoCapitalize="none"
          autoCorrect="off"
          onChange={(e) => setUsername(e.target.value)}
        />
        <input
          className="rt-input"
          type="password"
          autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
          placeholder={mode === 'in' ? 'Password' : 'Password (8+ characters)'}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <div className="rt-error">{error}</div>}
        <button type="submit" className="rt-btn rt-btn-primary" disabled={busy || !username || !password}>
          {busy ? 'One moment…' : mode === 'in' ? 'Sign in' : 'Create account'}
        </button>
      </form>
      <p className="rt-menu-text rt-small">
        The same account as the sports pages. Signed in, your trips are saved to it and open on the live site, the test site and the dev
        server. Trips made before signing in move into it.
      </p>
    </div>
  );
}

// ---------- TRIPS ----------

export function TripMenu({ store, onClose }) {
  const currentId = store.current?.id;
  return (
    <div className="rt-menu rt-menu-left">
      <div className="rt-menu-title">{store.account === 'in' ? 'Your trips' : 'Trips on this device'}</div>
      <ul className="rt-trip-list">
        {store.trips.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              className={`rt-trip${t.id === currentId ? ' is-on' : ''}`}
              onClick={() => {
                if (t.id !== currentId) openTrip(t.id);
                onClose();
              }}
            >
              {t.id === currentId ? store.current.data.name : t.name}
            </button>
          </li>
        ))}
      </ul>
      <div className="rt-menu-actions">
        <button
          type="button"
          className="rt-btn"
          onClick={() => {
            createTrip('New road trip');
            onClose();
          }}
        >
          + New trip
        </button>
        {currentId && (
          <button
            type="button"
            className="rt-btn rt-btn-danger"
            onClick={() => {
              // eslint-disable-next-line no-alert
              if (window.confirm(`Delete "${store.current.data.name}"? This can't be undone.`)) {
                deleteTrip(currentId);
                onClose();
              }
            }}
          >
            Delete this trip
          </button>
        )}
      </div>
    </div>
  );
}
