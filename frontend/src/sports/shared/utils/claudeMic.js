import { useEffect, useState } from 'react';

// SETTINGS > OPTIONS > CLAUDE MIC (Dec 18, the dev server only): shows or
// hides the floating Claude voice panel (src/devtools/claudeVoice). Saved in
// a cookie (claudeMic=on|off) on this device; with none, it's on over
// Tailscale (the phone) and off on this PC (localhost / 127.0.0.1). The row
// shows only under `npm start` with REACT_APP_CLAUDE_VOICE=on, and
// production builds drop all of it (the panel is never part of them).
export const MIC_AVAILABLE = process.env.NODE_ENV === 'development' && process.env.REACT_APP_CLAUDE_VOICE === 'on';

const COOKIE = 'claudeMic';
const onThisPc = () => ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

export const readClaudeMic = () => {
  const m = document.cookie.match(new RegExp(`(?:^|; )${COOKIE}=(on|off)`));
  return m ? m[1] === 'on' : !onThisPc();
};

const show = (on) => {
  // (written out, not MIC_AVAILABLE, so the build sees the branch is dead
  // and leaves the panel out)
  if (process.env.NODE_ENV === 'development' && process.env.REACT_APP_CLAUDE_VOICE === 'on') {
    import('../../../devtools/claudeVoice').then((m) => (on ? m.mountClaudeVoice() : m.unmountClaudeVoice()));
  }
};

// src/index.js: the panel at page load, if it's on
export const startClaudeMic = () => {
  if (MIC_AVAILABLE && readClaudeMic()) show(true);
};

const listeners = new Set();
export const setClaudeMic = (on) => {
  document.cookie = `${COOKIE}=${on ? 'on' : 'off'}; path=/; max-age=${60 * 60 * 24 * 365}; SameSite=Lax`;
  show(on);
  listeners.forEach((fn) => fn(on));
};

export const useClaudeMic = () => {
  const [on, setOn] = useState(() => (MIC_AVAILABLE ? readClaudeMic() : false));
  useEffect(() => {
    listeners.add(setOn);
    return () => listeners.delete(setOn);
  }, []);
  return [on, setClaudeMic];
};
