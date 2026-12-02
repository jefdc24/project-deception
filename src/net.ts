import { useSyncExternalStore } from 'react';
import type { ClientMsg, PrivateState, PublicState, ServerMsg } from '../shared/types';
import { STEP_BOUND } from '../shared/types';

/** Last room on this device (code, codename, rejoin PIN) so a closed tab can reclaim its seat. */
export interface LastSession {
  code: string;
  name: string;
  pin: string;
}
const LAST_KEY = 'pd.last';
export function getLastSession(): LastSession | null {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_KEY) || 'null');
    return v && typeof v.code === 'string' && typeof v.pin === 'string' ? v : null;
  } catch {
    return null;
  }
}
function saveLastSession(s: LastSession) {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify(s));
  } catch {
    /* private mode */
  }
}
export function clearLastSession() {
  try {
    localStorage.removeItem(LAST_KEY);
  } catch {
    /* ignore */
  }
}

export type ConnStatus = 'connecting' | 'online' | 'offline';

interface Snapshot {
  status: ConnStatus;
  pub: PublicState | null;
  priv: PrivateState | null;
  error: { message: string; at: number } | null;
  offset: number; // serverNow - clientNow
}

// Session identity is per tab (sessionStorage) so several tabs on one computer can each be a player.
const TOKEN_KEY = 'pd.token';
const store = {
  snap: { status: 'connecting', pub: null, priv: null, error: null, offset: 0 } as Snapshot,
  listeners: new Set<() => void>(),
  ws: null as WebSocket | null,
  retry: 0,
  queue: [] as ClientMsg[],
};

function set(patch: Partial<Snapshot>) {
  store.snap = { ...store.snap, ...patch };
  store.listeners.forEach((l) => l());
}

function wsUrl() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}/ws`;
}

function connect() {
  set({ status: 'connecting' });
  const ws = new WebSocket(wsUrl());
  store.ws = ws;
  ws.onopen = () => {
    store.retry = 0;
    set({ status: 'online' });
    const token = sessionStorage.getItem(TOKEN_KEY);
    if (token) ws.send(JSON.stringify({ t: 'hello', token } satisfies ClientMsg));
    for (const m of store.queue.splice(0)) ws.send(JSON.stringify(m));
  };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data) as ServerMsg;
    switch (m.t) {
      case 'welcome':
        sessionStorage.setItem(TOKEN_KEY, m.token);
        break;
      case 'state':
        set({ pub: m.pub, priv: m.priv, offset: m.pub.serverNow - Date.now() });
        if (m.priv.pin) saveLastSession({ code: m.pub.code, name: m.pub.players.find((p) => p.id === m.priv.you)?.name ?? '', pin: m.priv.pin });
        break;
      case 'left':
        sessionStorage.removeItem(TOKEN_KEY);
        set({ pub: null, priv: null });
        break;
      case 'error':
        set({ error: { message: m.message, at: Date.now() } });
        break;
    }
  };
  ws.onclose = () => {
    if (store.ws !== ws) return;
    set({ status: 'offline' });
    const delay = Math.min(5000, 400 * 2 ** store.retry++);
    setTimeout(connect, delay);
  };
}
connect();

// Reconnect immediately when a phone wakes up / tab regains focus.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && store.ws && store.ws.readyState > 1) connect();
});

export function send(msg: ClientMsg) {
  // Step-bound actions carry the step they were made in, so the server can drop late clicks.
  if ((STEP_BOUND as readonly string[]).includes(msg.t) && !('key' in msg) && store.snap.pub)
    (msg as { key?: string }).key = store.snap.pub.stepKey;
  if (msg.t === 'leave') clearLastSession();
  const ws = store.ws;
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  else store.queue.push(msg);
}

export function useNet(): Snapshot {
  return useSyncExternalStore(
    (l) => {
      store.listeners.add(l);
      return () => store.listeners.delete(l);
    },
    () => store.snap,
  );
}

export const serverNow = () => Date.now() + store.snap.offset;
export const clearError = () => set({ error: null });
