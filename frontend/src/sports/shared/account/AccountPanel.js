import React, { useEffect, useState } from 'react';
import SlideOpen from '../components/SlideOpen';
import {
  changePassword,
  deleteAccount,
  refreshAccount,
  signIn,
  signOut,
  signUp,
  useAccount,
} from './account';

// ACCOUNT, just above SETTINGS on every sports page: a gold box that opens to
// sign in or create an account (username and password; Google is a placeholder
// for now), and once signed in, to sign out, change the password or delete the
// account. A signed-in visitor's TEAMS choices are saved to the account
// (account.js).

const GoogleMark = () => (
  <svg className="account-google-mark" viewBox="0 0 48 48" aria-hidden="true">
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
);

const Field = ({ label, ...props }) => (
  <label className="account-field">
    <span className="model-filter-title">{label}</span>
    <input className="account-input" spellCheck={false} {...props} />
  </label>
);

// runs a request, showing its error under the form
const useAction = () => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      return true;
    } catch (e) {
      setError(e.message || 'Something went wrong. Try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
};

const SignedOut = () => {
  const [mode, setMode] = useState('in'); // 'in' | 'up'
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const { busy, error, setError, run } = useAction();

  const creating = mode === 'up';
  const submit = (e) => {
    e.preventDefault();
    if (creating && password !== confirm) {
      setError("The passwords don't match.");
      return;
    }
    run(() => (creating ? signUp(username, password) : signIn(username, password)));
  };

  return (
    <>
      <div className="bet-filter account-tabs" role="tablist">
        {[
          ['in', 'SIGN IN'],
          ['up', 'CREATE ACCOUNT'],
        ].map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={mode === key}
            className={`bet-filter-btn ${mode === key ? 'active' : ''}`}
            onClick={() => {
              setMode(key);
              setError('');
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <form className="account-form" onSubmit={submit} noValidate>
        <Field
          label="USERNAME"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          maxLength={20}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <Field
          label="PASSWORD"
          name="password"
          type={showPassword ? 'text' : 'password'}
          autoComplete={creating ? 'new-password' : 'current-password'}
          maxLength={128}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {creating && (
          <Field
            label="CONFIRM PASSWORD"
            name="confirm"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            maxLength={128}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        )}
        <button type="button" className="account-link" onClick={() => setShowPassword((s) => !s)}>
          {showPassword ? 'HIDE PASSWORD' : 'SHOW PASSWORD'}
        </button>
        {creating && (
          <p className="account-note">3–20 letters or numbers for the username; at least 8 characters for the password.</p>
        )}
        {error && (
          <p className="account-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="account-submit" disabled={busy || !username || !password}>
          {busy ? 'ONE MOMENT…' : creating ? 'CREATE ACCOUNT' : 'SIGN IN'}
        </button>
      </form>
      <div className="account-or">
        <span>OR</span>
      </div>
      {/* placeholder until Google sign-in is set up */}
      <button type="button" className="account-google" disabled aria-disabled="true">
        <GoogleMark />
        <span>CONTINUE WITH GOOGLE</span>
        <span className="account-soon">SOON</span>
      </button>
      <p className="account-note">An account saves your TEAMS picks for every sport, on any device.</p>
    </>
  );
};

const SignedIn = ({ user }) => {
  const [view, setView] = useState(null); // null | 'password' | 'delete'
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState('');
  const { busy, error, setError, run } = useAction();

  const open = (v) => {
    setView((cur) => (cur === v ? null : v));
    setCurrent('');
    setNext('');
    setConfirm('');
    setError('');
    setDone('');
  };

  const savePassword = async (e) => {
    e.preventDefault();
    if (next !== confirm) {
      setError("The new passwords don't match.");
      return;
    }
    if (await run(() => changePassword(current, next))) {
      setView(null);
      setDone('Password changed. Other devices will need to sign in again.');
    }
  };

  const remove = (e) => {
    e.preventDefault();
    run(() => deleteAccount(current));
  };

  return (
    <>
      <p className="account-who">
        SIGNED IN AS <strong>{user.username}</strong>
      </p>
      <p className="account-note">Your TEAMS picks for each sport are saved to this account.</p>
      {done && <p className="account-done">{done}</p>}
      <div className="bet-filter account-actions">
        <button
          type="button"
          className={`bet-filter-btn ${view === 'password' ? 'active' : ''}`}
          onClick={() => open('password')}
        >
          CHANGE PASSWORD
        </button>
        <button type="button" className="bet-filter-btn" disabled={busy} onClick={() => run(signOut)}>
          SIGN OUT
        </button>
      </div>

      {view === 'password' && (
        <form className="account-form" onSubmit={savePassword} noValidate>
          {/* lets password managers file the new password under this username */}
          <input type="text" name="username" autoComplete="username" value={user.username} readOnly hidden />
          <Field
            label="CURRENT PASSWORD"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
          <Field
            label="NEW PASSWORD"
            type="password"
            autoComplete="new-password"
            maxLength={128}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          <Field
            label="CONFIRM NEW PASSWORD"
            type="password"
            autoComplete="new-password"
            maxLength={128}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
          {error && (
            <p className="account-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="account-submit" disabled={busy || !current || !next}>
            {busy ? 'ONE MOMENT…' : 'SAVE NEW PASSWORD'}
          </button>
        </form>
      )}

      {view === 'delete' ? (
        <form className="account-form account-danger" onSubmit={remove} noValidate>
          <p className="account-note">
            This permanently deletes <strong>{user.username}</strong> and everything saved to it. It can't be undone.
          </p>
          <Field
            label="PASSWORD"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
          {error && (
            <p className="account-error" role="alert">
              {error}
            </p>
          )}
          <div className="bet-filter account-actions">
            <button type="button" className="bet-filter-btn" onClick={() => open('delete')}>
              KEEP ACCOUNT
            </button>
            <button type="submit" className="bet-filter-btn account-delete" disabled={busy || !current}>
              {busy ? 'DELETING…' : 'DELETE FOREVER'}
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className="account-link account-link-danger" onClick={() => open('delete')}>
          DELETE ACCOUNT
        </button>
      )}
    </>
  );
};

// embedded: just its contents, open, for SETTINGS > ACCOUNT (SettingsPanel.js)
const AccountPanel = ({ embedded = false }) => {
  const [openState, setOpen] = useState(false);
  const open = embedded || openState;
  const account = useAccount();

  // opened while the server couldn't be reached: look again
  useEffect(() => {
    if (open && account.status === 'unavailable') refreshAccount();
    // only when it's opened
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  let body;
  if (account.status === 'in') body = <SignedIn user={account.user} />;
  else if (account.status === 'out') body = <SignedOut />;
  else if (account.status === 'checking') body = <p className="account-note">Checking…</p>;
  else {
    body = (
      <>
        <p className="account-note">Accounts aren't available right now.</p>
        <button type="button" className="account-link" onClick={() => refreshAccount()}>
          TRY AGAIN
        </button>
      </>
    );
  }

  if (embedded) {
    return (
      <div className="account-panel embedded">
        <div className="model-results-content account-content">{body}</div>
      </div>
    );
  }
  return (
    <div className="gold-box prediction-record-outer settings-panel account-panel">
      <div className="prediction-record">
        <button
          type="button"
          className={`bet-results-toggle gold-box-text ${open ? 'open' : ''}`}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <span className="game-section-name">
            ACCOUNT
            <span className="gold-caret" aria-hidden="true" />
          </span>
          {account.status === 'in' && <span className="account-badge">{account.user.username}</span>}
        </button>
        <SlideOpen open={open} className="model-results-body">
          <div className="model-results-content account-content">{body}</div>
        </SlideOpen>
      </div>
    </div>
  );
};

export default AccountPanel;
