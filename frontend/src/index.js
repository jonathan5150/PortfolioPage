import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import reportWebVitals from './reportWebVitals';
import { startClaudeMic } from './sports/shared/utils/claudeMic';

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Development only: the Claude voice panel (src/devtools/claudeVoice, set up
// by tools/claude-voice/start-voice.ps1, which turns it on in the git-ignored
// .env.development.local), shown or hidden by SETTINGS > OPTIONS > CLAUDE MIC
// (a cookie; with none: on over Tailscale, off on this PC). Production builds
// drop it, so the panel is never part of them.
startClaudeMic();

// If you want to start measuring performance in your app, pass a function
// to log results (for example: reportWebVitals(console.log))
// or send to an analytics endpoint. Learn more: https://bit.ly/CRA-vitals
reportWebVitals();
