// Development only: mounts the Claude voice panel in a root of its own, apart
// from the site's React tree. Loaded by src/index.js only under `npm start`
// with REACT_APP_CLAUDE_VOICE=on (frontend/.env.development.local, written by
// tools/claude-voice/start-voice.ps1); production builds never include it.
import React from 'react';
import { createRoot } from 'react-dom/client';
import ClaudeVoice from './ClaudeVoice';

let root = null;
export const mountClaudeVoice = () => {
  if (document.getElementById('claude-voice-root')) return;
  const el = document.createElement('div');
  el.id = 'claude-voice-root';
  // not part of the page: tapping or typing here leaves the page alone
  // (sports/shared/utils/overlay.js)
  el.dataset.overlay = '';
  document.body.appendChild(el);
  root = createRoot(el);
  root.render(<ClaudeVoice />);
};

// SETTINGS > OPTIONS > CLAUDE MIC off (sports/shared/utils/claudeMic.js)
export const unmountClaudeVoice = () => {
  root?.unmount();
  root = null;
  document.getElementById('claude-voice-root')?.remove();
};
