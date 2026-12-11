# Claude voice (development only)

Talk to Claude Code from the dev site in Chrome on your phone: a floating,
draggable microphone button, an expandable chat, spoken replies, a hands-free
mode, and Allow / Deny cards for Claude's tool approvals. None of it is part of
the site's production builds.

## Pieces

| Piece | Where | What it does |
|---|---|---|
| Channel server | `tools/claude-voice/server.js` | A Claude Code **channel** (MCP server over stdio). Claude Code starts it. It also listens on `127.0.0.1:8790` for the phone. |
| Launcher | `tools/claude-voice/start-voice.ps1` | Sets everything up (idempotent), then starts the Claude Code session with the channel. |
| Panel | `frontend/src/devtools/claudeVoice/` | The button and chat, mounted in its own React root under `npm start` only. |
| Hook | `frontend/src/index.js` (4 lines) | Loads the panel only when `NODE_ENV === 'development'` and `REACT_APP_CLAUDE_VOICE=on`. Production builds drop the branch (checked: no panel code, path or token in `build/`). |
| Settings | `frontend/.env.development.local` (git-ignored) | `REACT_APP_CLAUDE_VOICE=on` and the per-install token. Never read by production builds. |
| Local config | `tools/claude-voice/config.json`, `mcp.json` | Token, allowed Tailscale login, voice conversation id; the MCP config passed with `--mcp-config`. |
| History | `tools/claude-voice/history.jsonl` | The phone's chat, so it survives restarts. |
| Session hooks | `tools/claude-voice/hook.js` | UserPromptSubmit and Stop hooks (in `voice-settings.json`, written by `start-voice.ps1`): a message typed into the session from the Claude app or its terminal shows in the phone's chat, with Claude's answer, and the chat knows when a turn ends. They post to `server.js` on `127.0.0.1` with a secret it writes to `hook.json` (git-ignored) at each start. |

`config.json`, `mcp.json` and `history.jsonl` are git-ignored (`tools/claude-voice/.gitignore`),
as is `frontend/.env.development.local`: the token and chat never go in the repository.
On a new PC, `start-voice.ps1` writes them again.

## Flow

```
phone (Chrome, https://<pc>.<tailnet>.ts.net)
  -> Tailscale Serve (tailnet only)  /__claude-voice -> 127.0.0.1:8790 (server.js)
  -> notifications/claude/channel -> the Claude Code voice session
Claude -> reply tool / permission requests -> server.js -> event stream -> phone
```

## Security

- The server listens on `127.0.0.1` only; the phone reaches it through Tailscale
  Serve (never Funnel), so only devices on your tailnet can connect.
- Every request needs the `Tailscale-User-Login` header that Serve sets (it
  replaces any copy a client sends) to be your login, **and** the install's
  token. Changes also need the dev site's own `Origin` and a JSON body
  (16 KB max); messages are limited to 20 a minute.
- Tool approvals work as usual: Claude Code asks in the terminal, and the
  permission relay also shows each request on the phone. The first answer wins.
  Only the channel's own `reply` tool (which only sends text to your phone) is
  pre-allowed (`--allowedTools mcp__claude-voice__reply`).
- The hooks' route (`/api/local/hook`) is refused if Serve's login header is
  present (so never from the phone) and needs the per-start secret from
  `hook.json`, which never reaches the web page. It only adds messages to the
  phone's chat and marks Claude busy or done; nothing is sent to Claude.
- New token: delete `"token"` from `config.json`, run
  `start-voice.ps1 -SetupOnly`, restart `npm start`.

## Start it

1. The dev server: `npm --prefix frontend start` (or ask Claude to start it).
2. In a terminal on the PC (this repo's folder):

   ```powershell
   powershell -ExecutionPolicy Bypass -File tools\claude-voice\start-voice.ps1
   ```

   Claude Code asks you to confirm loading a development channel **every time**
   (choose "I am using this for local development"). The first run of the
   Claude CLI on this PC also shows its first-run screens (theme etc.). These
   prompts must be answered by you; nothing answers them automatically.
3. Leave that window open. On the phone, open the dev site: the gold
   microphone button is bottom-right.

Options: `-Fresh` (new conversation; otherwise it resumes the last voice
conversation), `-SetupOnly`, `-RemoteControl` (also connects the voice session
to Remote Control as "Voice").

## Using it

- **Tap** the button to talk; tap again to stop. **Drag** it anywhere.
- The small chip on its corner opens the chat (and shows how many approvals are waiting).
- Button colours: gold = ready, red pulsing = listening, spinning = Claude is
  working, blue = needs your approval, green tick = done, red ! = error,
  grey = the voice session isn't running.
- **Thinking lines**: every progress note stays in the chat, a small line under
  the message it answers; the newest spins while Claude works. The server knows
  whether Claude is working (a message in, until the final reply or the turn's
  end), so a reloaded page shows it at once, with the notes it missed.
- **Messages from the Claude app** (or the PC's terminal) show in the chat,
  marked IN THE CLAUDE APP, with Claude's answer (not read aloud).
- **Usage** (under the chat's title): your plan's 5-hour and weekly usage with reset
  times. The voice session's status line (`statusline.js`, passed by `start-voice.ps1`
  with `--settings voice-settings.json`) saves them in `status.json`; `server.js`
  passes changes to the phone. Both files are git-ignored.
- **Effort drop-down** (next to VOICE): the effort level for the **next start** of the
  voice session. `server.js` saves it in `config.json` and `start-voice.ps1` passes it
  as `--effort`; (NOW) marks what the running session uses. A running session's effort
  can't be changed from the phone (only `/effort` typed in its terminal does that).
- **VOICE ON/OFF** reads replies aloud. **HANDS-FREE** starts listening again
  after each reply; say "stop listening" to end it.
- The first tap asks Chrome for the microphone (it works because the site is
  HTTPS through Tailscale Serve).
