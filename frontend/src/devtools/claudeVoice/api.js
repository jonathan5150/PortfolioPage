// Talking to the Claude voice channel (tools/claude-voice/server.js) through
// Tailscale Serve at /__claude-voice. Development only.
const API = '/__claude-voice/api';
const TOKEN = process.env.REACT_APP_CLAUDE_VOICE_TOKEN || '';

export const hasToken = () => Boolean(TOKEN);

export const post = async (path, body) => {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-claude-voice-token': TOKEN },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `The voice server answered ${res.status}`);
  return json;
};

// Server-sent events over fetch (EventSource can't send the token header).
// Calls onEvent for each event after `since`, onHello when (re)connected, and
// keeps reconnecting until stop() is called.
export const subscribe = ({ since, onEvent, onHello, onDown }) => {
  let stopped = false;
  let controller = null;
  let lastId = since || 0;
  const run = async () => {
    while (!stopped) {
      controller = new AbortController();
      try {
        const res = await fetch(`${API}/events?since=${lastId}`, {
          headers: { 'x-claude-voice-token': TOKEN },
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!res.ok || !res.body) throw new Error(`events ${res.status}`);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let cut;
          while ((cut = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, cut);
            buf = buf.slice(cut + 2);
            let event = 'message';
            let data = '';
            block.split('\n').forEach((line) => {
              if (line.startsWith('event:')) event = line.slice(6).trim();
              else if (line.startsWith('data:')) data += line.slice(5).trim();
            });
            if (!data) continue;
            const parsed = JSON.parse(data);
            if (event === 'hello') onHello(parsed);
            else {
              lastId = Math.max(lastId, parsed.id || 0);
              onEvent(parsed);
            }
          }
        }
      } catch (err) {
        if (stopped) return;
        onDown(err);
      }
      if (!stopped) await new Promise((r) => setTimeout(r, 2000));
    }
  };
  run();
  return () => {
    stopped = true;
    if (controller) controller.abort();
  };
};
