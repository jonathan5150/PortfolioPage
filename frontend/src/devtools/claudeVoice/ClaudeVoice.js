import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { hasToken, post, subscribe } from './api';
import './claudeVoice.css';

// The Claude voice panel (development only, see index.js): a floating,
// draggable pill of two buttons (microphone on top, chat below) that sends
// what you say to the Claude Code voice session on the PC. The chat button
// morphs the pill into the chat (and closing morphs it back); the chat has its
// own microphone, spoken replies and Allow / Deny cards for tool approvals.

const STORE = 'claudeVoice:v1';
const MAX_MESSAGES = 300; // progress notes are kept as messages too
// the chat is kept only while it's in use: after this long without a message
// either way, the old messages are dropped
const CHAT_KEEP_MS = 24 * 60 * 60 * 1000;
// the pill's size (claudeVoice.css: .cv-pill)
const PILL_W = 58;
const PILL_H = 106;
const MORPH_MS = 380;
// about how tall the floating "Send this?" card is
const CHECK_CARD_H = 190;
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
// effort for the voice session: saved on the PC (start-voice.ps1 starts the
// next session at it) and typed into the running session as /effort (server.js)
// (no "default" choice: a session started without --effort uses Claude Code's
// own level, medium unless changed there, and the drop-down shows that level)
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const EFFORT_LABEL = { low: 'LOW', medium: 'MEDIUM', high: 'HIGH', xhigh: 'EXTRA HIGH', max: 'MAX' };
const CLAUDE_DEFAULT_EFFORT = 'medium';
const realEffort = (level) => (EFFORTS.includes(level) ? level : CLAUDE_DEFAULT_EFFORT);
// the plan's usage (from the voice session's status line, via server.js):
// "5-HOUR 23% · 3:40 PM", "WEEKLY 41% · SAT"
const resetTime = (at) => {
  if (at == null) return null;
  const ms = typeof at === 'number' ? (at < 1e12 ? at * 1000 : at) : Date.parse(at);
  return Number.isNaN(ms) ? null : new Date(ms);
};
const usageText = (label, w, long) => {
  if (!w || w.usedPercent == null) return null;
  const at = resetTime(w.resetsAt);
  const when = !at
    ? ''
    : long
      ? at.toLocaleDateString([], { weekday: 'short' }).toUpperCase() +
        ' ' +
        at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return { label, pct: w.usedPercent, when };
};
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
  x: Math.min(Math.max(6, x), window.innerWidth - PILL_W - 6),
  y: Math.min(Math.max(6, y), window.innerHeight - PILL_H - 6),
});
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
// a progress note: a reply that isn't the final one (kept in the chat as a
// thinking line, every one of them, not just the latest)
const isNote = (m) => m?.type === 'reply' && !m.final;
// Claude still on it when the page opens (before the PC says so): the chat
// ends in his message or a progress note, recently. The voice server's own
// word (hello's busy) replaces this as soon as it's connected.
const workingFrom = (messages) => {
  const last = [...(messages || [])].reverse().find((m) => m.type !== 'note');
  if (!last || !(last.type === 'user' || isNote(last))) return false;
  return Date.now() - (Date.parse(last.at || '') || 0) < WORK_TIMEOUT_MS;
};
// Claude's answer typed in the Claude app or terminal: plain text here
const plainText = (text) =>
  String(text || '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#+\s*/gm, '');
// when the chat was last used: saved, or else its newest message
const lastUsedOf = (stored) =>
  stored.lastUsed || Date.parse(stored.messages?.[stored.messages.length - 1]?.at || '') || 0;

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

// Claude's symbol (the official mark, from Wikimedia Commons'
// "Claude AI symbol.svg"), in its orange (.cv-mark)
const CLAUDE_MARK_PATH =
  'm19.6 66.5 19.7-11 .3-1-.3-.5h-1l-3.3-.2-11.2-.3L14 53l-9.5-.5-2.4-.5L0 49l.2-1.5 2-1.3 2.9.2 6.3.5 9.5.6 6.9.4L38 49.1h1.6l.2-.7-.5-.4-.4-.4L29 41l-10.6-7-5.6-4.1-3-2-1.5-2-.6-4.2 2.7-3 3.7.3.9.2 3.7 2.9 8 6.1L37 36l1.5 1.2.6-.4.1-.3-.7-1.1L33 25l-6-10.4-2.7-4.3-.7-2.6c-.3-1-.4-2-.4-3l3-4.2L28 0l4.2.6L33.8 2l2.6 6 4.1 9.3L47 29.9l2 3.8 1 3.4.3 1h.7v-.5l.5-7.2 1-8.7 1-11.2.3-3.2 1.6-3.8 3-2L61 2.6l2 2.9-.3 1.8-1.1 7.7L59 27.1l-1.5 8.2h.9l1-1.1 4.1-5.4 6.9-8.6 3-3.5L77 13l2.3-1.8h4.3l3.1 4.7-1.4 4.9-4.4 5.6-3.7 4.7-5.3 7.1-3.2 5.7.3.4h.7l12-2.6 6.4-1.1 7.6-1.3 3.5 1.6.4 1.6-1.4 3.4-8.2 2-9.6 2-14.3 3.3-.2.1.2.3 6.4.6 2.8.2h6.8l12.6 1 3.3 2 1.9 2.7-.3 2-5.1 2.6-6.8-1.6-16-3.8-5.4-1.3h-.8v.4l4.6 4.5 8.3 7.5L89 80.1l.5 2.4-1.3 2-1.4-.2-9.2-7-3.6-3-8-6.8h-.5v.7l1.8 2.7 9.8 14.7.5 4.5-.7 1.4-2.6 1-2.7-.6-5.8-8-6-9-4.7-8.2-.5.4-2.9 30.2-1.3 1.5-3 1.2-2.5-2-1.4-3 1.4-6.2 1.6-8 1.3-6.4 1.2-7.9.7-2.6v-.2H49L43 72l-9 12.3-7.2 7.6-1.7.7-3-1.5.3-2.8L24 86l10-12.8 6-7.9 4-4.6-.1-.5h-.3L17.2 77.4l-4.7.6-2-2 .2-3 1-1 8-5.5Z';
const MicIcon = () => (
  <>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" fill="none" strokeWidth="2" strokeLinecap="round" />
  </>
);

const ClaudeMark = () => (
  <svg className="cv-mark" viewBox="0 0 100 100" aria-hidden="true">
    <path d={CLAUDE_MARK_PATH} />
  </svg>
);

const ClaudeVoice = () => {
  const stored = useRef(loadStore()).current;
  const lastUsed = useRef(lastUsedOf(stored));
  const [messages, setMessages] = useState(() =>
    Date.now() - lastUsed.current > CHAT_KEEP_MS ? [] : stored.messages || [],
  );
  const [lastId, setLastId] = useState(stored.lastId || 0);
  // the chat stays open, and a half-written message stays, across page
  // reloads (the dev server reloads the page while Claude edits it)
  const [open, setOpen] = useState(Boolean(stored.open));
  const [phase, setPhase] = useState(() =>
    workingFrom(Date.now() - lastUsed.current > CHAT_KEEP_MS ? [] : stored.messages) ? 'working' : 'idle',
  );
  // the voice server says when Claude is working (hello's busy, turn events);
  // older ones don't, and a timeout stands in
  const [online, setOnline] = useState(null); // null: checking; true / false
  const [interim, setInterim] = useState('');
  const [toast, setToast] = useState('');
  const [draft, setDraft] = useState(stored.draft || '');
  // read replies aloud: the VOICE ON/OFF button is gone, so this keeps the last saved choice
  const [speakReplies] = useState(stored.speakReplies ?? true);
  const [handsFree, setHandsFree] = useState(false);
  const [effort, setEffort] = useState(null); // { effort, sessionEffort } from the PC
  const [usage, setUsage] = useState(null); // { fiveHour, weekly } from the PC
  const [pos, setPos] = useState(() =>
    clampPos(stored.pos || { x: window.innerWidth - PILL_W - 18, y: window.innerHeight - PILL_H - 110 }),
  );
  const [closing, setClosing] = useState(false); // the chat is morphing back into the pill
  const [opening, setOpening] = useState(false); // growing: taps (and the tap that opened it) are ignored
  const [askClear, setAskClear] = useState(false); // "Clear the chat?" showing
  // COLLAPSE: the messages folded away (kept, not cleared), so the page shows
  // behind the chat; remembered on this device
  const [collapsed, setCollapsed] = useState(() => Boolean(loadStore().collapsed));
  const collapseAnim = useRef(null);
  const setCollapsedSaved = (value) => {
    saveStore({ collapsed: value });
    setCollapsed(value);
  };
  // Folding slides the chat down to its title bar and type box (opening it
  // again slides back up: the compact -> open animation below). The messages
  // stay in place and are clipped as it shrinks; it goes compact at the end.
  const toggleCollapsed = () => {
    const panel = panelRef.current;
    const list = listRef.current;
    if (collapsed || !panel || !list || reduceMotion()) {
      setCollapsedSaved(!collapsed);
      return;
    }
    const from = panel.offsetHeight;
    const to = from - list.offsetHeight;
    collapseAnim.current?.forEach((a) => a.cancel());
    const timing = { duration: 380, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'forwards' };
    const anim = panel.animate([{ height: `${from}px` }, { height: `${to}px` }], timing);
    // the message area's own padding eases away with it, so it can shrink to
    // nothing and never pushes the type box down before it lets go
    const pad = getComputedStyle(list);
    const padAnim = list.animate(
      [
        { paddingTop: pad.paddingTop, paddingBottom: pad.paddingBottom },
        { paddingTop: '0px', paddingBottom: '0px' },
      ],
      timing,
    );
    collapseAnim.current = [anim, padAnim];
    anim.onfinish = () => setCollapsedSaved(true);
  };
  const panelRef = useRef(null);

  const recognition = useRef(null);
  const sessionFinish = useRef(null);
  const [confirm, setConfirm] = useState(null); // what was heard, waiting for Send / Retry
  const confirmRef = useRef(null);
  const listening = useRef(false);
  const handsFreeRef = useRef(false);
  const speakRef = useRef(speakReplies);
  const pendingApproval = useRef(false);
  const workTimer = useRef(0);
  const serverTracksBusy = useRef(false);
  const doneTimer = useRef(0);
  const listRef = useRef(null);
  handsFreeRef.current = handsFree;
  speakRef.current = speakReplies;

  const toastTimer = useRef(0);
  const [bubbleFading, setBubbleFading] = useState(false);
  const dismissBubble = () => {
    window.clearTimeout(toastTimer.current);
    setBubbleFading(true);
    toastTimer.current = window.setTimeout(() => {
      setToast('');
      setBubbleFading(false);
    }, 250);
  };
  const flash = useCallback((text) => {
    setBubbleFading(false);
    setToast(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 5000);
  }, []);
  const openRef = useRef(open);
  openRef.current = open;

  // ---------- conversation, kept on this device (for CHAT_KEEP_MS after its last use) ----------
  useEffect(() => {
    saveStore({ messages: messages.slice(-MAX_MESSAGES), lastId, lastUsed: lastUsed.current });
  }, [messages, lastId]);
  // a message either way: the chat is in use. One after a long gap starts a new chat.
  const used = () => {
    const stale = Date.now() - lastUsed.current > CHAT_KEEP_MS;
    lastUsed.current = Date.now();
    return stale;
  };
  const usedRef = useRef(used);
  usedRef.current = used;
  // a note from the panel; one of the same kind with nothing after it is
  // replaced instead (changing the effort again shows a single note)
  const note = (text, kind = '') =>
    setMessages((list) => {
      const last = list[list.length - 1];
      const base = kind && last?.type === 'note' && last.kind === kind ? list.slice(0, -1) : list;
      return [...base, { id: `note-${Date.now()}`, type: 'note', kind, text }].slice(-MAX_MESSAGES);
    });
  const noteRef = useRef(note);
  noteRef.current = note;
  useEffect(() => saveStore({ speakReplies }), [speakReplies]);
  useEffect(() => saveStore({ draft }), [draft]);
  useEffect(() => saveStore({ open }), [open]);
  useEffect(() => {
    if (open && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, open, interim, phase]);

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
      if (!clean) return false;
      if (usedRef.current()) setMessages([]);
      setPhase('sending');
      try {
        await post('/message', { text: clean, via });
        setPhase('working');
        window.clearTimeout(workTimer.current);
        if (!serverTracksBusy.current) {
          workTimer.current = window.setTimeout(() => setPhase('idle'), WORK_TIMEOUT_MS);
        }
        return true;
      } catch (err) {
        // nothing on the PC answering (Serve gives 502 when the voice server is off)
        const offline = /not running|failed to fetch|network|answered (404|502|503|504)/i.test(err.message);
        setPhase(offline ? 'offline' : 'error');
        flash(err.message);
        // also in the chat, where the bubble isn't shown
        noteRef.current(
          offline
            ? 'Not sent: the voice session isn’t running on the PC (start tools\\claude-voice\\start-voice.ps1).'
            : `Not sent: ${err.message}`,
          'send-error',
        );
        return false;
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
      const session = {
        base: '',
        heard: '',
        live: '',
        finished: false,
        timer: 0,
        failed: false,
        quickEnds: 0,
      };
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
      if (e.type === 'usage') {
        setUsage(e.usage);
        return;
      }
      if (e.type === 'effort') {
        setEffort({ effort: e.effort, sessionEffort: e.sessionEffort });
        return;
      }
      if (e.type === 'session') {
        setOnline(e.state === 'connected');
        if (e.state !== 'connected') setPhase('offline');
        return;
      }
      // the PC: Claude started or finished a turn (from any message: this
      // chat's, or one typed in the Claude app or its terminal)
      if (e.type === 'turn') {
        serverTracksBusy.current = true;
        window.clearTimeout(workTimer.current);
        if (e.busy) setPhase((p) => (['listening', 'confirm', 'approval'].includes(p) ? p : 'working'));
        else {
          setPhase((p) => (p === 'working' || p === 'sending' ? 'done' : p));
          window.clearTimeout(doneTimer.current);
          doneTimer.current = window.setTimeout(() => setPhase((p) => (p === 'done' ? 'idle' : p)), 2500);
        }
        return;
      }
      const stale =
        (e.type === 'user' || e.type === 'reply' || e.type === 'permission') && e.fresh && usedRef.current();
      setMessages((prev) => {
        const list = stale ? [] : prev;
        if (list.some((m) => m.id === e.id)) return list;
        if (e.type === 'permission_result') {
          return list.map((m) => (m.request_id === e.request_id ? { ...m, answered: e.behavior } : m));
        }
        if (!['user', 'reply', 'permission'].includes(e.type)) return list;
        // progress notes stay in the chat too, each a thinking line
        return [...list, e].slice(-MAX_MESSAGES);
      });
      if (e.type === 'reply') {
        window.clearTimeout(workTimer.current);
        // the final reply (the summary) is the one read aloud; not an answer
        // given in the Claude app (he's reading it there)
        if (e.fresh) {
          if (e.final && e.via !== 'app') {
            say(e.text, () => {
              if (handsFreeRef.current && !pendingApproval.current) startListening();
            });
          }
          if (!openRef.current) flash(e.via === 'app' ? plainText(e.text).slice(0, 160) : e.text);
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
        if (h.effort) setEffort({ effort: h.effort, sessionEffort: h.sessionEffort });
        if (h.usage) setUsage(h.usage);
        // whether Claude is working right now (a reload mid-turn shows it at
        // once; the notes it missed come in right after this)
        if (typeof h.busy === 'boolean') {
          serverTracksBusy.current = true;
          window.clearTimeout(workTimer.current);
        } else {
          // an older voice server: "working" from the chat itself times out
          window.clearTimeout(workTimer.current);
          workTimer.current = window.setTimeout(() => setPhase((p) => (p === 'working' ? 'idle' : p)), WORK_TIMEOUT_MS);
        }
        setPhase((p) => {
          if (!h.connected) return 'offline';
          if (typeof h.busy !== 'boolean') return p === 'offline' ? 'idle' : p;
          if (['listening', 'confirm', 'approval', 'sending'].includes(p)) return p;
          if (h.busy) return 'working';
          return p === 'offline' || p === 'working' ? 'idle' : p;
        });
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
    e.stopPropagation();
    drag.current = {
      sx: e.clientX,
      sy: e.clientY,
      ox: pos.x,
      oy: pos.y,
      moved: false,
      target: e.target,
    };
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
  // A tap on the pill is handled on pointerup, but the browser still sends a
  // click afterwards to whatever is under the finger by then: the page, once
  // the pill has faded for the chat. That one click is swallowed.
  const swallowNextClick = () => {
    const eat = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      done();
    };
    const done = () => {
      window.removeEventListener('click', eat, true);
      window.clearTimeout(timer);
    };
    window.addEventListener('click', eat, true);
    const timer = window.setTimeout(done, 700);
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    swallowNextClick();
    if (d.moved) {
      setPos((p) => {
        saveStore({ pos: p });
        return p;
      });
      return;
    }
    if (d.target.closest('.cv-pill-chat')) {
      openChat();
      return;
    }
    micTap();
  };

  // the microphone (the pill's top, or the chat's bar): tap while talking:
  // done now (the confirm card shows it); tap while the card is up: say it again
  const micTap = () => {
    if (confirmRef.current) confirmRetry();
    else if (listening.current) sessionFinish.current?.(false);
    else startListening();
  };

  // ---------- the pill morphs into the chat, and back ----------
  const openChat = () => {
    if (Date.now() - lastUsed.current > CHAT_KEEP_MS) setMessages([]);
    setClosing(false);
    // the click that follows the tap lands on whatever is now under the
    // finger (the type box, which would bring up the keyboard): the panel
    // takes no taps until it has finished growing
    setOpening(true);
    window.setTimeout(() => setOpening(false), MORPH_MS + 120);
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    setOpen(true);
  };
  // the pill's box, and the transform that shrinks the panel onto it
  const morphFrom = () => {
    const panel = panelRef.current;
    if (!panel) return null;
    const r = panel.getBoundingClientRect();
    return `translate(${pos.x - r.left}px, ${pos.y - r.top}px) scale(${PILL_W / r.width}, ${PILL_H / r.height})`;
  };
  useLayoutEffect(() => {
    if (!open || closing || reduceMotion()) return;
    const from = morphFrom();
    if (!from) return;
    panelRef.current.animate(
      [
        { transform: from, borderRadius: '40px', opacity: 0.6 },
        { transform: 'none', borderRadius: '16px', opacity: 1 },
      ],
      { duration: MORPH_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    );
    // the panel's inside appears once it's mostly grown
    panelRef.current
      .querySelector('.cv-panel-inner')
      ?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }], { duration: MORPH_MS });
    // only when it opens, not on every change of the pill's position
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const closeChat = () => {
    setAskClear(false);
    const from = morphFrom();
    if (!from || reduceMotion()) {
      setOpen(false);
      return;
    }
    setClosing(true);
    panelRef.current.querySelector('.cv-panel-inner')?.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: MORPH_MS * 0.4,
      fill: 'forwards',
    });
    const anim = panelRef.current.animate(
      [
        { transform: 'none', borderRadius: '16px', opacity: 1 },
        { transform: from, borderRadius: '40px', opacity: 0.6 },
      ],
      { duration: MORPH_MS, easing: 'cubic-bezier(0.5, 0, 0.75, 0.2)', fill: 'forwards' },
    );
    anim.onfinish = () => {
      setOpen(false);
      setClosing(false);
    };
  };

  const clearChat = () => {
    setMessages([]);
    setAskClear(false);
  };

  // the level the running session really uses: its status line reports it
  // (DEFAULT means no --effort, so Claude Code's own setting applies)
  const nowEffort = realEffort(usage?.effort || effort?.sessionEffort);
  // picked for the next start, or (nothing picked) what runs now
  const shownEffort = effort && EFFORTS.includes(effort.effort) ? effort.effort : nowEffort;

  const pickEffort = async (level) => {
    try {
      const r = await post('/effort', { level });
      setEffort({ effort: r.effort, sessionEffort: r.sessionEffort });
      if (r.typed) {
        note(
          `Effort set to ${EFFORT_LABEL[r.effort]}: typed /effort ${r.effort} into the voice terminal, so Claude uses it from your next message (and on the next start).`,
          'effort',
        );
        return;
      }
      note(
        r.effort === nowEffort
          ? `Effort is already ${EFFORT_LABEL[r.effort]}: that's what Claude is using now.`
          : `Effort set to ${EFFORT_LABEL[r.effort]}. It takes effect when the voice terminal is restarted on your PC; until then Claude stays at ${EFFORT_LABEL[nowEffort]}.`,
        'effort',
      );
    } catch (err) {
      note(err.message);
    }
  };

  const sendDraft = async (e) => {
    e.preventDefault();
    const text = draft;
    setDraft('');
    // not sent: put the text back so nothing is lost
    if (!(await send(text, 'text'))) setDraft((d) => d || text);
  };

  // "Send this?": what was heard, with Cancel / Retry / Send. It floats over
  // the page, or sits at the bottom of the chat (in place of the type box)
  // while the chat is open.
  // the floating card sits at the bottom of the screen, or right above the
  // pill when the pill is low enough that the card would cover it
  const pillLow = pos.y + PILL_H > window.innerHeight - CHECK_CARD_H - 24;
  const checkCardPlace = pillLow ? { bottom: window.innerHeight - pos.y + 8 } : undefined;
  const checkCard =
    confirm === null ? null : (
      <div
        className={`cv-check ${open ? 'cv-check-docked' : ''}`}
        style={open ? undefined : checkCardPlace}
        role="dialog"
        aria-label="Check what you said"
      >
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
    );

  const usageRows = usage
    ? [usageText('5-HOUR', usage.fiveHour, false), usageText('WEEKLY', usage.weekly, true)].filter(Boolean)
    : [];

  const status = online === false ? 'offline' : phase;
  // Claude is on it: the chat's and the pill's borders breathe
  const busy = status === 'working' || status === 'sending';

  // An empty chat is just its title bar and the type box (no message area);
  // the first message slides the message area open, and it stays that size.
  // (or COLLAPSE folded it)
  const working = status === 'working' || status === 'sending' || status === 'approval';
  const compact = collapsed || (messages.length === 0 && !interim && !working);
  // the newest thinking line spins while Claude works; with none yet since
  // the last message, a "Working" line stands in
  const lastShown = [...messages].reverse().find((m) => m.type !== 'note');
  const liveNoteId = working && isNote(lastShown) ? lastShown.id : null;
  const panelHeight = useRef(0);
  const wasCompact = useRef(compact);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    // a finished COLLAPSE slide held its end height until now: let go
    if (compact && collapseAnim.current) {
      collapseAnim.current.forEach((a) => a.cancel());
      collapseAnim.current = null;
    }
    // offsetHeight: the layout height, not the morph's scaled box
    const h = panel.offsetHeight;
    if (wasCompact.current && !compact && panelHeight.current && !reduceMotion()) {
      const timing = { duration: 420, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
      panel.animate([{ height: `${panelHeight.current}px` }, { height: `${h}px` }], timing);
      // the message area's padding grows in with it (from none), so the type
      // box doesn't dip on the first frame
      const list = listRef.current;
      if (list) {
        const pad = getComputedStyle(list);
        list.animate(
          [
            { paddingTop: '0px', paddingBottom: '0px' },
            { paddingTop: pad.paddingTop, paddingBottom: pad.paddingBottom },
          ],
          timing,
        );
      }
    }
    wasCompact.current = compact;
    panelHeight.current = h;
  });
  const waiting = messages.filter((m) => m.type === 'permission' && !m.answered).length;

  return (
    <>
      {/* the pill: microphone on top, chat below; drag either half to move it */}
      <div
        className={`cv-pill ${open ? 'cv-pill-hidden' : ''} ${opening ? 'cv-pill-catching' : ''} ${busy ? 'cv-busy' : ''}`}
        style={{ left: pos.x, top: pos.y }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          drag.current = null;
        }}
        // the page's own touch handlers (pull to refresh, long presses) never
        // see a touch that starts on the pill
        onTouchStart={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
        onTouchEnd={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`cv-pill-mic cv-${status}`}
          role="button"
          aria-label={`Claude voice: ${PHASE_LABEL[status]}`}
          title={PHASE_LABEL[status]}
        >
          <svg className="cv-icon" viewBox="0 0 24 24" aria-hidden="true">
            {status === 'done' ? (
              <path
                d="M5 12.5l4.2 4.2L19 7"
                fill="none"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : status === 'error' || status === 'offline' ? (
              <path d="M12 6v8M12 17.5v.5" fill="none" strokeWidth="2.6" strokeLinecap="round" />
            ) : (
              <MicIcon />
            )}
          </svg>
        </div>
        <div className="cv-pill-chat" role="button" aria-label="Open the chat" title="Open the chat">
          <svg className="cv-lines" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 7h14M5 12h14M5 17h9" fill="none" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
          {waiting > 0 && <span className="cv-badge">{waiting}</span>}
        </div>
      </div>

      {/* chat closed: the card floats over the page */}
      {confirm !== null && !open && checkCard}

      {!open && confirm === null && (interim || toast) && (
        // a tap on the bubble fades it out (a message; words being heard
        // stay) and never reaches the page behind it
        <div
          className={`cv-bubble ${bubbleFading ? 'fading' : ''}`}
          style={{
            left: Math.max(8, pos.x - 210),
            top: Math.max(8, pos.y - 64),
          }}
          onPointerDown={(e) => {
            e.stopPropagation();
            swallowNextClick();
          }}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!interim) dismissBubble();
          }}
        >
          {interim || toast}
        </div>
      )}

      {open && (
        <div
          className={`cv-panel ${closing ? 'closing' : ''} ${opening ? 'opening' : ''} ${busy ? 'cv-busy' : ''} ${compact ? 'cv-compact' : ''}`}
          ref={panelRef}
          role="dialog"
          aria-label="Claude chat"
        >
          <div className="cv-panel-inner">
            <div className="cv-head">
              <span className={`cv-dot cv-dot-${status}`} />
              <span className="cv-title">
                <ClaudeMark />
                Claude
              </span>
              {effort && (
                // the closed box shows just the level (cv-effort-label over a
                // see-through select); the open list marks the running one (NOW)
                <span className="cv-effort">
                  <span className="cv-effort-label" aria-hidden="true">
                    {EFFORT_LABEL[shownEffort]}
                  </span>
                  <select
                    className="cv-effort-select"
                    value={shownEffort}
                    onChange={(e) => pickEffort(e.target.value)}
                    title={`Effort: typed into the running voice session as /effort, and used for its next start (now: ${EFFORT_LABEL[nowEffort]})`}
                    aria-label="Effort for the next voice session"
                  >
                    {EFFORTS.map((level) => (
                      <option key={level} value={level}>
                        {EFFORT_LABEL[level]}
                        {level === nowEffort ? ' (NOW)' : ''}
                      </option>
                    ))}
                  </select>
                </span>
              )}
              <button
                type="button"
                className="cv-clear"
                onClick={() => setAskClear((a) => !a)}
                disabled={!messages.length}
                title="Clear the chat"
              >
                CLEAR
              </button>
              <button
                type="button"
                className="cv-clear"
                onClick={toggleCollapsed}
                disabled={!collapsed && !messages.length}
                aria-pressed={collapsed}
                title={collapsed ? 'Show the messages again' : 'Fold the messages away (they stay)'}
              >
                {collapsed ? 'EXPAND' : 'COLLAPSE'}
              </button>
              <button type="button" className="cv-close" onClick={closeChat} aria-label="Close the chat">
                ×
              </button>
            </div>
            {askClear && (
              <div className="cv-ask" role="alertdialog" aria-label="Clear the chat?">
                <span>Clear the whole chat? This can't be undone.</span>
                <button type="button" className="cv-ask-no" onClick={() => setAskClear(false)}>
                  Cancel
                </button>
                <button type="button" className="cv-ask-yes" onClick={clearChat}>
                  Clear
                </button>
              </div>
            )}
            {usageRows.length > 0 && (
              <div className="cv-usage" aria-label="Plan usage">
                {usageRows.map((u) => (
                  <div key={u.label} className="cv-usage-item">
                    <span className="cv-usage-label">{u.label}</span>
                    <span className="cv-usage-bar" aria-hidden="true">
                      <span
                        className={`cv-usage-fill ${u.pct >= 90 ? 'high' : u.pct >= 70 ? 'mid' : ''}`}
                        style={{ width: `${Math.min(100, Math.max(0, u.pct))}%` }}
                      />
                    </span>
                    <span className="cv-usage-pct">{u.pct}%</span>
                    {u.when && <span className="cv-usage-when">resets {u.when}</span>}
                  </div>
                ))}
              </div>
            )}
            <div className="cv-list" ref={listRef}>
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
                ) : m.type === 'note' ? (
                  <div key={m.id} className="cv-note">
                    {m.text}
                  </div>
                ) : isNote(m) ? (
                  // a progress note: kept, one thinking line each
                  <div
                    key={m.id}
                    className={`cv-think ${m.id === liveNoteId ? 'live' : ''}`}
                    aria-live={m.id === liveNoteId ? 'polite' : undefined}
                  >
                    <span className="cv-think-mark" aria-hidden="true" />
                    <span className="cv-think-text">{m.text}</span>
                  </div>
                ) : (
                  <div
                    key={m.id}
                    className={`cv-msg ${m.type === 'user' ? 'me' : 'claude'} ${m.via === 'app' ? 'app' : ''}`}
                  >
                    {m.via === 'app' && (
                      <span className="cv-via">{m.type === 'user' ? 'IN THE CLAUDE APP' : 'ANSWERED IN THE APP'}</span>
                    )}
                    {m.via === 'app' && m.type !== 'user' ? plainText(m.text) : m.text}
                  </div>
                ),
              )}
              {interim && <div className="cv-msg me interim">{interim}</div>}
              {working && !liveNoteId && !interim && (
                <div className="cv-think live" aria-live="polite">
                  <span className="cv-think-mark" aria-hidden="true" />
                  <span className="cv-think-text">Working…</span>
                </div>
              )}
            </div>
            {checkCard || (
              <form className="cv-input" onSubmit={sendDraft}>
                <button
                  type="button"
                  className={`cv-input-mic cv-${status}`}
                  onClick={micTap}
                  aria-label={PHASE_LABEL[status]}
                  title={PHASE_LABEL[status]}
                  disabled={!SpeechRecognition}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <MicIcon />
                  </svg>
                </button>
                <textarea
                  value={draft}
                  // Enter adds a line (only SEND sends); the box stays one size
                  // and scrolls once the text is longer
                  onChange={(e) => setDraft(e.target.value)}
                  rows={1}
                  placeholder="Type to Claude…"
                />
                <button type="submit" disabled={!draft.trim()}>
                  SEND
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export default ClaudeVoice;
