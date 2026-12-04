import React, { useCallback, useEffect, useRef, useState } from 'react';
import { hasToken, post, subscribe } from './api';
import './claudeVoice.css';

// The Claude voice panel (development only, see index.js): a floating,
// draggable microphone button that sends what you say to the Claude Code
// voice session on the PC, with an expandable chat, spoken replies, a
// hands-free mode, and Allow / Deny cards for Claude's tool approvals.

const STORE = 'claudeVoice:v1';
const MAX_MESSAGES = 120;
const WORK_TIMEOUT_MS = 4 * 60 * 1000;
// how long a pause ends what you're saying (Chrome's own cutoff is about 1 s)
const SILENCE_MS = 3000;
// how long to wait for the first word before giving up
const NO_SPEECH_MS = 10000;
// hands-free: the confirm card listens for one of these
const COMMAND_SILENCE_MS = 1200;
const COMMAND_WAIT_MS = 8000;
const SAY_SEND = /^(send|send it|yes|yeah|yep|go|go ahead|proceed|do it|ok|okay|confirm)\b/i;
const SAY_RETRY = /^(retry|redo|try again|again|no|nope|start over)\b/i;
const SAY_CANCEL = /^(cancel|never ?mind|forget it|stop)\b/i;
const STOP_WORDS = /^(stop|stop listening|pause|that's all|that is all|hands free off|hands-free off)[.!]?$/i;
const SpeechRecognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

const loadStore = () => {
  try {
    return JSON.parse(window.localStorage.getItem(STORE)) || {};
  } catch {
    return {};
  }
};
const saveStore = (patch) => {
  try {
    window.localStorage.setItem(STORE, JSON.stringify({ ...loadStore(), ...patch }));
  } catch {
    // storage blocked: settings last for this visit
  }
};

const clampPos = ({ x, y }) => ({
  x: Math.min(Math.max(6, x), window.innerWidth - 70),
  y: Math.min(Math.max(6, y), window.innerHeight - 70),
});

const PHASE_LABEL = {
  idle: 'Tap to talk',
  listening: 'Listening… (tap when done)',
  confirm: 'Send this?',
  sending: 'Sending…',
  working: 'Claude is working…',
  approval: 'Needs your approval',
  done: 'Done',
  error: 'Something went wrong',
  offline: 'Voice session not running',
};

const ClaudeVoice = () => {
  const stored = useRef(loadStore()).current;
  const [messages, setMessages] = useState(stored.messages || []);
  const [lastId, setLastId] = useState(stored.lastId || 0);
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState('idle');
  const [online, setOnline] = useState(null); // null: checking; true / false
  const [interim, setInterim] = useState('');
  const [toast, setToast] = useState('');
  const [draft, setDraft] = useState('');
  const [speakReplies, setSpeakReplies] = useState(stored.speakReplies ?? true);
  const [handsFree, setHandsFree] = useState(false);
  const [pos, setPos] = useState(() =>
    clampPos(stored.pos || { x: window.innerWidth - 78, y: window.innerHeight - 170 }),
  );

  const recognition = useRef(null);
  const sessionFinish = useRef(null);
  const [confirm, setConfirm] = useState(null); // what was heard, waiting for Send / Retry
  const confirmRef = useRef(null);
  const listening = useRef(false);
  const handsFreeRef = useRef(false);
  const speakRef = useRef(speakReplies);
  const pendingApproval = useRef(false);
  const workTimer = useRef(0);
  const doneTimer = useRef(0);
  const listRef = useRef(null);
  handsFreeRef.current = handsFree;
  speakRef.current = speakReplies;

  const toastTimer = useRef(0);
  const flash = useCallback((text) => {
    setToast(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 5000);
  }, []);
  const openRef = useRef(open);
  openRef.current = open;

  // ---------- conversation, kept on this device ----------
  useEffect(() => {
    saveStore({ messages: messages.slice(-MAX_MESSAGES), lastId });
  }, [messages, lastId]);
  useEffect(() => saveStore({ speakReplies }), [speakReplies]);
  useEffect(() => {
    if (open && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, open, interim]);

  // ---------- speaking ----------
  const say = useCallback((text, after) => {
    if (!speakRef.current || !canSpeak || !text) {
      if (after) after();
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.05;
    u.onend = () => after && after();
    u.onerror = () => after && after();
    window.speechSynthesis.speak(u);
  }, []);

  // ---------- listening ----------
  const send = useCallback(
    async (text, via) => {
      const clean = text.trim();
      if (!clean) return;
      setPhase('sending');
      try {
        await post('/message', { text: clean, via });
        setPhase('working');
        window.clearTimeout(workTimer.current);
        workTimer.current = window.setTimeout(() => setPhase('idle'), WORK_TIMEOUT_MS);
      } catch (err) {
        setPhase(/not running/i.test(err.message) ? 'offline' : 'error');
        flash(err.message);
      }
    },
    [flash],
  );

  // stop listening and drop what was heard
  const stopListening = useCallback(() => {
    sessionFinish.current?.(true);
    listening.current = false;
    setInterim('');
  }, []);

  // Chrome stops listening after about a second of quiet. Instead the
  // recogniser runs continuously (and is restarted if Chrome ends it early),
  // and what you said ends only after SILENCE_MS without new words, or when
  // you tap the button. Then the confirm card shows it before anything is sent.
  const startListening = useCallback(
    (mode = 'dictate') => {
      if (!SpeechRecognition) {
        setPhase('error');
        flash("This browser can't turn speech into text. Type in the chat instead.");
        setOpen(true);
        return;
      }
      if (listening.current || pendingApproval.current) return;
      if (canSpeak) window.speechSynthesis.cancel();
      const command = mode === 'command';
      const session = { base: '', heard: '', live: '', finished: false, timer: 0, failed: false, quickEnds: 0 };
      const arm = (ms) => {
        window.clearTimeout(session.timer);
        session.timer = window.setTimeout(() => finish(false), ms);
      };
      const finish = (silent) => {
        if (session.finished) return;
        session.finished = true;
        window.clearTimeout(session.timer);
        listening.current = false;
        try {
          recognition.current?.abort();
        } catch {
          // already stopped
        }
        setInterim('');
        // a tap keeps everything shown so far, including words Chrome hasn't finalized yet
        const said = [session.heard, session.live].filter(Boolean).join(' ').trim();
        if (!session.failed && silent !== true) onHeardRef.current(said, mode);
      };
      sessionFinish.current = finish;
      const run = () => {
        const rec = new SpeechRecognition();
        rec.lang = navigator.language || 'en-US';
        rec.interimResults = true;
        rec.continuous = !command;
        rec.maxAlternatives = 1;
        const startedAt = Date.now();
        let finals = '';
        rec.onresult = (e) => {
          // rebuilt from the whole list each time; some Android builds repeat
          // earlier words inside later results, so a result that already
          // contains the text so far replaces it
          finals = '';
          let live = '';
          for (let i = 0; i < e.results.length; i += 1) {
            const t = e.results[i][0].transcript.trim();
            if (!t) continue;
            if (e.results[i].isFinal) finals = finals && !t.startsWith(finals) ? `${finals} ${t}` : t;
            else live = live ? `${live} ${t}` : t;
          }
          session.heard = [session.base, finals].filter(Boolean).join(' ');
          session.live = live;
          setInterim([session.heard, live].filter(Boolean).join(' '));
          arm(command ? COMMAND_SILENCE_MS : SILENCE_MS);
        };
        rec.onerror = (e) => {
          if (e.error === 'no-speech' || e.error === 'aborted') return;
          session.failed = true;
          finish();
          setPhase('error');
          flash(
            e.error === 'not-allowed' || e.error === 'service-not-allowed'
              ? 'Microphone permission is blocked for this site (Chrome: tap the icon left of the address, then Permissions).'
              : `Speech recognition failed (${e.error}).`,
          );
        };
        rec.onend = () => {
          if (session.finished) return;
          session.base = session.heard;
          session.live = '';
          // Chrome ended on its own before the pause was long enough: keep
          // listening (unless it keeps ending at once, e.g. the mic is busy)
          session.quickEnds = Date.now() - startedAt < 400 ? session.quickEnds + 1 : 0;
          if (command || session.quickEnds >= 3) finish();
          else window.setTimeout(() => !session.finished && run(), 120);
        };
        recognition.current = rec;
        try {
          rec.start();
        } catch (err) {
          session.failed = true;
          finish();
          setPhase('error');
          flash(err.message);
        }
      };
      listening.current = true;
      setPhase(command ? 'confirm' : 'listening');
      arm(command ? COMMAND_WAIT_MS : NO_SPEECH_MS);
      run();
    },
    [flash],
  );

  // what to do with what was heard: dictation goes to the confirm card;
  // in hands-free, the card also listens for "send" / "retry" / "cancel"
  const onHeard = (text, mode) => {
    if (mode === 'command') {
      if (!confirmRef.current) return;
      if (SAY_SEND.test(text)) confirmSend();
      else if (SAY_RETRY.test(text)) confirmRetry();
      else if (SAY_CANCEL.test(text)) confirmCancel();
      else if (handsFreeRef.current) window.setTimeout(() => confirmRef.current && startListening('command'), 300);
      return;
    }
    if (!text) {
      setPhase('idle');
      // nothing heard: keep listening while hands-free is on
      if (handsFreeRef.current) {
        window.setTimeout(() => handsFreeRef.current && !pendingApproval.current && startListening(), 400);
      }
      return;
    }
    if (handsFreeRef.current && STOP_WORDS.test(text)) {
      setHandsFree(false);
      setPhase('idle');
      say('Hands-free is off.');
      return;
    }
    setConfirm(text);
    confirmRef.current = text;
    setPhase('confirm');
    if (handsFreeRef.current) say('Send it?', () => confirmRef.current && startListening('command'));
  };
  const onHeardRef = useRef(onHeard);
  onHeardRef.current = onHeard;

  const closeConfirm = () => {
    if (listening.current) stopListening();
    setConfirm(null);
    confirmRef.current = null;
  };
  const confirmSend = () => {
    const text = (confirmRef.current || '').trim();
    closeConfirm();
    if (text) send(text, 'voice');
    else setPhase('idle');
  };
  const confirmRetry = () => {
    closeConfirm();
    setPhase('idle');
    window.setTimeout(() => startListening(), 150);
  };
  const confirmCancel = () => {
    closeConfirm();
    setPhase('idle');
  };

  // ---------- events from Claude ----------
  const onEvent = useCallback(
    (e) => {
      setLastId((id) => Math.max(id, e.id || 0));
      if (e.type === 'session') {
        setOnline(e.state === 'connected');
        if (e.state !== 'connected') setPhase('offline');
        return;
      }
      setMessages((list) => {
        if (list.some((m) => m.id === e.id)) return list;
        if (e.type === 'permission_result') {
          return list.map((m) => (m.request_id === e.request_id ? { ...m, answered: e.behavior } : m));
        }
        if (!['user', 'reply', 'permission'].includes(e.type)) return list;
        return [...list, e].slice(-MAX_MESSAGES);
      });
      if (e.type === 'reply') {
        window.clearTimeout(workTimer.current);
        if (e.fresh) {
          const resume = () => {
            if (e.final && handsFreeRef.current && !pendingApproval.current) startListening();
          };
          say(e.text, resume);
          if (!openRef.current) flash(e.text);
        }
        if (e.final) {
          setPhase('done');
          window.clearTimeout(doneTimer.current);
          doneTimer.current = window.setTimeout(() => setPhase((p) => (p === 'done' ? 'idle' : p)), 2500);
        } else setPhase('working');
      }
      if (e.type === 'permission' && e.fresh) {
        pendingApproval.current = true;
        stopListening();
        setPhase('approval');
        setOpen(true);
        say(`Claude wants to use ${e.tool_name}. Allow or deny it on the screen.`);
      }
    },
    [flash, say, startListening, stopListening],
  );
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!hasToken()) {
      setOnline(false);
      setPhase('offline');
      return undefined;
    }
    const started = Date.now();
    const stop = subscribe({
      since: lastId,
      onHello: (h) => {
        setOnline(h.connected);
        setPhase((p) => (h.connected ? (p === 'offline' ? 'idle' : p) : 'offline'));
      },
      // events replayed from before this page opened aren't spoken again
      onEvent: (e) => onEventRef.current({ ...e, fresh: Date.parse(e.at) >= started - 1000 }),
      onDown: () => {
        setOnline(false);
        setPhase('offline');
      },
    });
    return stop;
    // subscribe once; onEvent reads the latest state through refs and setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const answer = useCallback(
    async (requestId, behavior) => {
      try {
        await post('/permission', { request_id: requestId, behavior });
        pendingApproval.current = false;
        setPhase('working');
      } catch (err) {
        flash(err.message);
      }
    },
    [flash],
  );

  useEffect(() => {
    pendingApproval.current = messages.some((m) => m.type === 'permission' && !m.answered);
  }, [messages]);

  // ---------- the button: tap to talk, drag to move ----------
  const drag = useRef(null);
  const onPointerDown = (e) => {
    drag.current = { sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y, moved: false, target: e.target };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 8) return;
    d.moved = true;
    setPos(clampPos({ x: d.ox + dx, y: d.oy + dy }));
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.moved) {
      setPos((p) => {
        saveStore({ pos: p });
        return p;
      });
      return;
    }
    if (d.target.closest('.cv-chat-chip')) {
      setOpen((o) => !o);
      return;
    }
    // tap while talking: done now (the confirm card shows it);
    // tap while the card is up: say it again
    if (confirmRef.current) confirmRetry();
    else if (listening.current) sessionFinish.current?.(false);
    else startListening();
  };

  const toggleHandsFree = () => {
    const next = !handsFree;
    setHandsFree(next);
    handsFreeRef.current = next;
    if (next) {
      flash('Hands-free on: talk after each reply. Say "stop listening" to end.');
      startListening();
    } else stopListening();
  };

  const sendDraft = (e) => {
    e.preventDefault();
    const text = draft;
    setDraft('');
    send(text, 'text');
  };

  const status = online === false ? 'offline' : phase;
  const waiting = messages.filter((m) => m.type === 'permission' && !m.answered).length;

  return (
    <>
      <div
        className={`cv-fab cv-${status}`}
        style={{ left: pos.x, top: pos.y }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          drag.current = null;
        }}
        role="button"
        aria-label={`Claude voice: ${PHASE_LABEL[status]}`}
        title={PHASE_LABEL[status]}
      >
        <span className="cv-ring" aria-hidden="true" />
        <svg className="cv-icon" viewBox="0 0 24 24" aria-hidden="true">
          {status === 'done' ? (
            <path d="M5 12.5l4.2 4.2L19 7" fill="none" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          ) : status === 'error' || status === 'offline' ? (
            <path d="M12 6v8M12 17.5v.5" fill="none" strokeWidth="2.6" strokeLinecap="round" />
          ) : (
            <>
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" fill="none" strokeWidth="2" strokeLinecap="round" />
            </>
          )}
        </svg>
        <span className="cv-chat-chip" aria-label="Open the chat">
          {waiting ? waiting : '…'}
        </span>
        {handsFree && <span className="cv-hf-dot" aria-hidden="true" />}
      </div>

      {confirm !== null && (
        <div className="cv-check" role="dialog" aria-label="Check what you said">
          <div className="cv-check-title">
            Send this to Claude?
            {listening.current && <span className="cv-check-hint"> Say “send”, “retry” or “cancel”</span>}
          </div>
          <textarea
            value={confirm}
            onChange={(e) => {
              setConfirm(e.target.value);
              confirmRef.current = e.target.value;
              // typing a fix: stop listening for "send" / "retry"
              if (listening.current) stopListening();
            }}
            rows={3}
            aria-label="What you said (you can edit it)"
          />
          <div className="cv-check-actions">
            <button type="button" className="cv-c-cancel" onClick={confirmCancel}>
              Cancel
            </button>
            <button type="button" className="cv-c-retry" onClick={confirmRetry}>
              Retry
            </button>
            <button type="button" className="cv-c-send" onClick={confirmSend} disabled={!confirm.trim()}>
              Send
            </button>
          </div>
        </div>
      )}

      {!open && confirm === null && (interim || toast) && (
        <div className="cv-bubble" style={{ left: Math.max(8, pos.x - 210), top: Math.max(8, pos.y - 64) }}>
          {interim || toast}
        </div>
      )}

      {open && (
        <div className="cv-panel" role="dialog" aria-label="Claude chat">
          <div className="cv-head">
            <span className={`cv-dot cv-dot-${status}`} />
            <span className="cv-title">Claude</span>
            <span className="cv-state">{PHASE_LABEL[status]}</span>
            <button
              type="button"
              className={`cv-toggle ${speakReplies ? 'on' : ''}`}
              onClick={() => setSpeakReplies((s) => !s)}
              title="Read replies aloud"
              disabled={!canSpeak}
            >
              {speakReplies ? 'VOICE ON' : 'VOICE OFF'}
            </button>
            <button
              type="button"
              className={`cv-toggle ${handsFree ? 'on' : ''}`}
              onClick={toggleHandsFree}
              title="Keep listening after each reply"
              disabled={!SpeechRecognition}
            >
              HANDS-FREE
            </button>
            <button type="button" className="cv-close" onClick={() => setOpen(false)} aria-label="Close the chat">
              ×
            </button>
          </div>
          <div className="cv-list" ref={listRef}>
            {messages.length === 0 && (
              <div className="cv-empty">
                Tap the microphone and say what to change. Claude answers here{canSpeak ? ' and out loud' : ''}.
              </div>
            )}
            {messages.map((m) =>
              m.type === 'permission' ? (
                <div key={m.id} className={`cv-perm ${m.answered ? 'done' : ''}`}>
                  <div className="cv-perm-title">
                    Claude wants to use <b>{m.tool_name}</b>
                  </div>
                  {m.description && <div className="cv-perm-desc">{m.description}</div>}
                  {m.input_preview && <pre className="cv-perm-input">{m.input_preview}</pre>}
                  {m.answered ? (
                    <div className="cv-perm-result">{m.answered === 'allow' ? 'Allowed' : 'Denied'}</div>
                  ) : (
                    <div className="cv-perm-actions">
                      <button type="button" className="cv-allow" onClick={() => answer(m.request_id, 'allow')}>
                        Allow
                      </button>
                      <button type="button" className="cv-deny" onClick={() => answer(m.request_id, 'deny')}>
                        Deny
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div key={m.id} className={`cv-msg ${m.type === 'user' ? 'me' : 'claude'}`}>
                  {m.text}
                  {m.type === 'user' && m.via === 'voice' && <span className="cv-via">🎙</span>}
                </div>
              ),
            )}
            {interim && <div className="cv-msg me interim">{interim}</div>}
          </div>
          <form className="cv-input" onSubmit={sendDraft}>
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) sendDraft(e);
              }}
              rows={1}
              placeholder="Type to Claude…"
            />
            <button type="submit" disabled={!draft.trim()}>
              SEND
            </button>
          </form>
        </div>
      )}
    </>
  );
};

export default ClaudeVoice;
