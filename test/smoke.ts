/* Live smoke test — plays one complete game with bot players against ANY deployment.
 *   npx tsx test/smoke.ts https://your-app.onrender.com   (or http://localhost:3001)
 *   optional 2nd arg: player count 4|5 (default 5)
 * Checks: website + health + robots respond, a room is created, everyone joins over the internet,
 * one traitor is assigned privately, the game runs to results, and no secret ever leaks. */
import WebSocket from 'ws';
import type { ClientMsg, PrivateState, PublicState, ServerMsg } from '../shared/types.ts';

const base = (process.argv[2] || 'http://localhost:3001').replace(/\/$/, '');
const count = Number(process.argv[3] || 5);
const wsUrl = base.replace(/^http/, 'ws') + '/ws';
const NAMES = ['Smoke', 'Ember', 'Flint', 'Grove', 'Haze'].slice(0, count);
const rand = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];
let fails = 0;
const ok = (c: unknown, m: string) => {
  console.log(`${c ? '✓' : '✗'} ${m}`);
  if (!c) fails++;
};

// 1. HTTP checks
const t0 = Date.now();
const home = await fetch(base + '/');
ok(home.status === 200 && (await home.text()).includes('Project: Deception'), `website loads (${home.status}) in ${Date.now() - t0} ms`);
ok(home.headers.get('content-security-policy')?.includes("default-src 'self'"), 'security headers present');
const health = await fetch(base + '/health');
ok(health.status === 200, 'health endpoint OK');
ok((await (await fetch(base + '/robots.txt')).text()).includes('Sitemap:'), 'robots.txt + sitemap served');

// 2. Bots
interface Bot {
  name: string;
  ws: WebSocket;
  pub: PublicState | null;
  priv: PrivateState | null;
  done: Set<string>;
  leaks: string[];
  errors: string[];
}
const bots: Bot[] = [];
function send(b: Bot, m: ClientMsg) {
  if (['ack', 'mission', 'debrief', 'vote'].includes(m.t) && b.pub) (m as { key?: string }).key = b.pub.stepKey;
  if (b.ws.readyState === 1) b.ws.send(JSON.stringify(m));
}
function act(b: Bot) {
  const pub = b.pub!;
  const priv = b.priv!;
  const me = priv.you;
  const key = pub.stepKey;
  const once = (k: string, fn: () => void) => {
    if (b.done.has(k)) return;
    b.done.add(k);
    setTimeout(fn, 300 + Math.random() * 900);
  };
  const others = pub.players.filter((p) => p.id !== me).map((p) => p.id);
  switch (pub.phase) {
    case 'lobby':
      if (!pub.players.find((p) => p.id === me)?.ready) once(`ready${pub.gameNumber}`, () => send(b, { t: 'ready', ready: true }));
      if (b === bots[0] && pub.players.length === count && pub.players.every((p) => p.ready)) once(`start${pub.gameNumber}`, () => send(b, { t: 'start' }));
      break;
    case 'reveal':
    case 'briefing':
    case 'investigation':
      once(key, () => {
        if (pub.phase === 'investigation') {
          if (priv.disclosable?.length) send(b, { t: 'disclose', index: 0 });
          send(b, { t: 'tip', target: rand(others), template: 0 });
          if (priv.gadget && priv.gadget.needs !== 'none') send(b, { t: 'gadget', target: rand(others), mission: 0 });
        }
        send(b, { t: 'ack' });
      });
      break;
    case 'mission': {
      const v = pub.mission?.view;
      const p = priv.mission;
      if (!v || !p) break;
      if (v.engine === 'deduction' && p.engine === 'deduction') once(key, () => send(b, { t: 'mission', action: { vote: rand(v.options).id } }));
      if (v.engine === 'operation' && p.engine === 'operation') {
        if (v.stage === 'pick' && v.leaderId === me) once(`${key}p${v.attempt}`, () => send(b, { t: 'mission', action: { pick: [...pub.players.map((x) => x.id)].sort(() => Math.random() - 0.5).slice(0, v.teamSize) } }));
        if (v.stage === 'approve') once(`${key}a`, () => send(b, { t: 'mission', action: { approve: true } }));
        if (v.stage === 'execute' && v.team.includes(me)) once(`${key}c`, () => send(b, { t: 'mission', action: { card: p.canSabotage ? 'sabotage' : 'secure' } }));
        if (v.stage === 'inspect' && v.leaderId === me) once(`${key}i`, () => send(b, { t: 'mission', action: { inspect: v.team.find((x) => x !== me)! } }));
      }
      if (v.engine === 'observation' && v.stage === 'answer') once(key, () => send(b, { t: 'mission', action: { answer: 7 } }));
      if (v.engine === 'allocation') once(key, () => send(b, { t: 'mission', action: { commit: 3 } }));
      if (v.engine === 'relay' && p.engine === 'relay' && v.order[v.step] === me && p.incoming) once(`${key}r`, () => send(b, { t: 'mission', action: { send: p.incoming! } }));
      break;
    }
    case 'debrief':
      once(key, () => send(b, { t: 'debrief', target: priv.debrief?.mode === 'forge' ? me : rand(others), ...(pub.missionIndex === 0 ? { bid: 1 } : {}) }));
      break;
    case 'vote':
    case 'runoff':
      once(key, () => send(b, { t: 'vote', target: rand(pub.voteCandidates.filter((c) => c !== me)) }));
      break;
    case 'lastshot':
      if (priv.role === 'traitor') once(key, () => send(b, { t: 'lastshot', target: rand(others) }));
      break;
  }
}
function open(name: string): Promise<Bot> {
  return new Promise((res, rej) => {
    const b: Bot = { name, ws: new WebSocket(wsUrl), pub: null, priv: null, done: new Set(), leaks: [], errors: [] };
    b.ws.on('open', () => res(b));
    b.ws.on('error', rej);
    b.ws.on('message', (raw) => {
      const m = JSON.parse(String(raw)) as ServerMsg;
      if (m.t === 'error') b.errors.push(m.message);
      if (m.t !== 'state') return;
      b.pub = m.pub;
      b.priv = m.priv;
      const pj = JSON.stringify(m.pub);
      if (m.pub.phase !== 'results' && /"(role|traitorId|handlerId|forged|pin|token)"/.test(pj)) b.leaks.push(m.pub.phase);
      act(b);
    });
  });
}

const tConn = Date.now();
for (const n of NAMES) bots.push(await open(n));
ok(true, `${count} players connected over WebSocket (${wsUrl}) in ${Date.now() - tConn} ms`);
send(bots[0], { t: 'create', name: NAMES[0] });
const wait = async (pred: () => boolean, ms: number) => {
  const s = Date.now();
  while (!pred() && Date.now() - s < ms) await new Promise((r) => setTimeout(r, 100));
  return pred();
};
ok(await wait(() => !!bots[0].pub, 10000), `room created: ${bots[0].pub?.code}`);
for (const b of bots.slice(1)) send(b, { t: 'join', code: bots[0].pub!.code, name: b.name });
ok(await wait(() => bots.every((b) => b.pub?.players.length === count), 10000), 'everyone joined the room');
ok(await wait(() => bots.every((b) => b.priv?.role), 30000), 'game started, roles delivered privately');
ok(bots.filter((b) => b.priv?.role === 'traitor').length === 1, 'exactly one traitor');
const tGame = Date.now();
process.stdout.write('… playing a full game (a few minutes — bots ready up quickly, timers still apply) ');
const ticker = setInterval(() => process.stdout.write('.'), 5000);
const finished = await wait(() => bots[0].pub?.phase === 'results', 20 * 60000);
clearInterval(ticker);
console.log('');
ok(finished, `game reached the results screen in ${Math.round((Date.now() - tGame) / 1000)} s`);
const res = bots[0].pub?.results;
if (res) {
  ok(res.stats.length === count, 'statistics for every player');
  console.log(`  → ${res.winner.toUpperCase()} won: ${res.reason}`);
}
ok(bots.every((b) => b.leaks.length === 0), 'no role / PIN / token / forgery ever appeared in shared state');
const realErrors = bots.flatMap((b) => b.errors).filter((e) => !/already|not your turn|ended/i.test(e));
ok(realErrors.length === 0, `no unexpected server errors${realErrors.length ? ': ' + realErrors.slice(0, 3).join(' | ') : ''}`);
send(bots[0], { t: 'replay' });
ok(await wait(() => bots.every((b) => b.pub?.phase === 'lobby'), 10000), 'replay returns everyone to the lobby');
for (const b of bots) b.ws.close();
console.log(fails ? `\n${fails} check(s) FAILED` : '\nAll smoke checks passed ✔');
process.exit(fails ? 1 : 0);
