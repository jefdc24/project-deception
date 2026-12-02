/* End-to-end multiplayer simulation.
 * Boots the real server in-process with compressed time, connects bot clients over
 * real WebSockets and plays complete games, asserting rules, privacy and robustness. */
import WebSocket from 'ws';
import type { PrivateState, PublicMission, PublicState, ServerMsg, ClientMsg, RelayPriv } from '../shared/types.ts';

process.env.PORT = process.env.PORT || '3999';
process.env.TIME_SCALE = process.env.TIME_SCALE || '0.03';
// Deterministic outcomes for scripted scenarios (individual scenarios override these).
process.env.MALFUNCTION_RATE = '0';
process.env.CREATES_PER_MIN = '10000'; // the sim creates a room per scenario from one IP
const DEFAULT_POOL = 'wiretap,polygraph,tracker';
process.env.SIM_GADGET_POOL = DEFAULT_POOL;
await import('../server/index.ts');
const { DURATIONS } = await import('../server/room.ts');
const { CIPHER } = await import('../server/missions.ts');
const URL_WS = `ws://localhost:${process.env.PORT}/ws`;

let failures = 0;
let checks = 0;
function assert(cond: unknown, msg: string) {
  checks++;
  if (!cond) {
    failures++;
    console.log(`   ✗ ${msg}`);
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type VotePlan = (bot: Bot, world: World) => string | null;
interface World {
  traitorId: string | null;
  total: number | null;
  answer: string | null;
  missionWant: boolean[]; // desired outcome per mission
  votePlan: VotePlan;
  runoffPlan: VotePlan;
  forgeSelf: boolean;
  handlerId: string | null;
  lastShotHits: boolean;
}

class Bot {
  ws!: WebSocket;
  token: string | null = null;
  pub: PublicState | null = null;
  priv: PrivateState | null = null;
  errors: string[] = [];
  done = new Set<string>();
  privacyViolations: string[] = [];
  passive = false;
  seen = new Set<string>();
  missions = new Map<string, PublicMission>();
  gadgetResult: string | null = null;
  disclosedLine: string | null = null;
  bidSent = 0;
  briefingDuration = 0;
  missionDuration = 0;
  constructor(public name: string, public world: World) {}

  get id() {
    return this.priv?.you ?? '';
  }

  connect(): Promise<void> {
    return new Promise((res) => {
      this.ws = new WebSocket(URL_WS);
      this.ws.on('open', () => {
        if (this.token) this.send({ t: 'hello', token: this.token });
        res();
      });
      this.ws.on('message', (raw) => this.onMsg(JSON.parse(String(raw)) as ServerMsg));
    });
  }
  cheatsSent = new Set<string>();
  send(m: ClientMsg) {
    if (this.ws.readyState !== 1) return false;
    if (['ack', 'mission', 'debrief', 'vote'].includes(m.t) && !('key' in m) && this.pub) (m as { key?: string }).key = this.pub.stepKey;
    this.ws.send(JSON.stringify(m));
    return true;
  }
  close() {
    this.ws.close();
  }

  onMsg(m: ServerMsg) {
    if (m.t === 'welcome') this.token = m.token;
    if (m.t === 'error') this.errors.push(m.message);
    if (m.t !== 'state') return;
    this.pub = m.pub;
    this.priv = m.priv;
    this.seen.add(`${m.pub.gameNumber}:${m.pub.phase}:${m.pub.missionIndex}`);
    if (m.pub.mission) this.missions.set(`${m.pub.gameNumber}:${m.pub.missionIndex}`, m.pub.mission);
    this.checkPrivacy();
    if (m.priv.role === 'traitor') this.world.traitorId = m.priv.you;
    if (m.priv.handler) this.world.handlerId = m.priv.you;
    if (!this.passive) this.act();
  }

  checkPrivacy() {
    const pub = this.pub!;
    const priv = this.priv!;
    const pubJson = JSON.stringify(pub);
    if (pub.phase !== 'results') {
      if (pubJson.includes('"traitorId"') || pubJson.includes('"role"'))
        this.privacyViolations.push('public state leaked role info');
      if (pubJson.includes('"forged"')) this.privacyViolations.push('public state leaked forged flag');
    }
    if (!['investigation', 'vote', 'runoff', 'results'].includes(pub.phase) && pub.intel.length)
      this.privacyViolations.push('intel visible before investigation');
    if (/"(pin|token)"/.test(pubJson)) this.privacyViolations.push('public state leaked a pin or token');
    const allowed = ['you', 'pin', 'role', 'objective', 'directive', 'mission', 'debrief', 'myVote', 'notes', 'gadget', 'registry', 'handler', 'disclosable', 'disclosed', 'tipped', 'allIn', 'bid'];
    if (priv.role === 'agent' && priv.registry) this.privacyViolations.push('agent received the gadget registry');
    if (priv.role === 'traitor' && priv.gadget) this.privacyViolations.push('traitor received a gadget');
    if (pub.phase !== 'results' && pub.intel.some((c) => c.kind === 'sweep' && c.subjectId)) this.privacyViolations.push('sweep subject ids leaked');
    if (priv.gadget?.result) this.gadgetResult = priv.gadget.result;
    if (pub.phase === 'briefing') this.briefingDuration = pub.phaseDuration;
    if (pub.phase !== 'results' && pubJson.includes('"handlerId"')) this.privacyViolations.push('handler identity leaked');
    if (priv.handler && priv.role !== 'agent') this.privacyViolations.push('traitor got a handler dossier');
    if (pub.tips.some((t) => Object.keys(t).some((k) => k !== 'id' && k !== 'text'))) this.privacyViolations.push('tip leaked its author');
    if (pub.phase !== 'investigation' && pub.phase !== 'vote' && pub.phase !== 'runoff' && pub.phase !== 'lastshot' && pub.phase !== 'results' && pub.tips.length)
      this.privacyViolations.push('tips visible outside investigation');
    if (pub.phase === 'mission') this.missionDuration = pub.phaseDuration;
    if (priv.role === 'agent' && (priv.notes ?? []).some((n) => n.includes('forgery') || n.includes('You knew the answer')))
      this.privacyViolations.push('agent received traitor notes');
    for (const k of Object.keys(priv)) if (!allowed.includes(k)) this.privacyViolations.push(`unexpected priv key ${k}`);
    if (priv.role === 'agent') {
      const m = priv.mission as Record<string, unknown> | undefined;
      if (m && (m.answer !== undefined || m.cover !== undefined || m.trueTotal !== undefined))
        this.privacyViolations.push('agent received traitor-only mission data');
      if (m && m.canSabotage === true) this.privacyViolations.push('agent allowed to sabotage');
      if (priv.debrief?.mode === 'forge') this.privacyViolations.push('agent offered forge');
    }
    if (priv.mission?.engine === 'observation' && pub.mission?.view?.engine === 'observation') {
      if (pub.mission.view.stage === 'answer' && priv.mission.sector)
        this.privacyViolations.push('sector still visible after memorise stage');
    }
  }

  once(key: string, fn: () => void) {
    if (this.done.has(key)) return;
    this.done.add(key);
    fn();
  }

  act() {
    const pub = this.pub!;
    const priv = this.priv!;
    const w = this.world;
    const g = pub.gameNumber;
    const me = this.id;
    if (priv.role === 'traitor') w.traitorId = me;
    const key = `${g}:${pub.phase}:${pub.missionIndex}`;
    const want = w.missionWant[pub.missionIndex] ?? true;
    const others = pub.players.filter((p) => p.id !== me).map((p) => p.id);
    switch (pub.phase) {
      case 'lobby':
        if (!pub.players.find((p) => p.id === me)?.ready) this.once(`ready:${g}:${Date.now() >> 8}`, () => this.send({ t: 'ready', ready: true }));
        break;
      case 'reveal':
      case 'briefing':
        this.once(key, () => this.send({ t: 'ack' }));
        break;
      case 'investigation':
        this.once(key, () => {
          const gd = priv.gadget;
          if (gd && gd.needs !== 'none') {
            const target = (w.traitorId && w.traitorId !== me ? w.traitorId : others[0])!;
            this.send({ t: 'gadget', target, mission: 0 });
            this.send({ t: 'gadget', target, mission: 1 }); // probe: second use must be rejected
          }
          if (gd?.needs === 'none') this.send({ t: 'gadget', target: others[0] }); // probe: passive gadget
          if (priv.role === 'traitor') this.send({ t: 'gadget', target: others[0] }); // probe: traitor has none
          // Verified disclosure (+ duplicate probe) and an anonymous tip (+ duplicate probe)
          if (priv.disclosable?.length) {
            this.disclosedLine = priv.disclosable[0];
            this.send({ t: 'disclose', index: 0 });
            this.send({ t: 'disclose', index: 0 });
          }
          this.send({ t: 'tip', target: others[0], template: 0 });
          this.send({ t: 'tip', target: others[0], template: 1 });
          this.send({ t: 'ack' });
        });
        break;
      case 'mission': {
        const v = pub.mission?.view;
        const m = priv.mission;
        if (!v || !m) break;
        if (v.engine === 'deduction' && m.engine === 'deduction') {
          if (m.answer) w.answer = m.answer;
          if (!w.answer) break; // wait until the traitor bot has shared the oracle
          const wrong = v.options.find((o) => o.id !== w.answer)!.id;
          this.once(key, () => this.send({ t: 'mission', action: { vote: want ? w.answer! : wrong } }));
        }
        if (v.engine === 'operation' && m.engine === 'operation') {
          if (v.stage === 'pick' && v.leaderId === me && w.traitorId) {
            const ids = pub.players.map((p) => p.id);
            const agents = ids.filter((x) => x !== w.traitorId);
            const team = want ? agents.slice(0, v.teamSize) : [w.traitorId, ...agents].slice(0, v.teamSize);
            this.once(`${key}:pick:${v.attempt}`, () => this.send({ t: 'mission', action: { pick: team } }));
          }
          if (v.stage === 'approve') this.once(`${key}:approve`, () => this.send({ t: 'mission', action: { approve: true } }));
          if (v.stage === 'execute' && v.team.includes(me)) {
            if (!m.canSabotage)
              this.once(`${key}:cheat`, () => {
                if (this.send({ t: 'mission', action: { card: 'sabotage' } })) this.cheatsSent.add(key); // must be rejected
              });
            this.once(`${key}:card`, () =>
              this.send({ t: 'mission', action: { card: m.canSabotage && !want ? 'sabotage' : 'secure' } }),
            );
          }
          if (v.stage === 'inspect' && v.leaderId === me) {
            const t = v.team.find((x) => x !== me)!;
            this.once(`${key}:inspect`, () => this.send({ t: 'mission', action: { inspect: t } }));
          }
        }
        if (v.engine === 'observation' && m.engine === 'observation') {
          if (m.trueTotal !== undefined) w.total = m.trueTotal;
          if (v.stage === 'answer' && w.total !== null) {
            this.once(key, () => this.send({ t: 'mission', action: { answer: want ? w.total! : w.total! + 1 } }));
          }
        }
        if (v.engine === 'allocation') this.once(key, () => this.send({ t: 'mission', action: { commit: want ? 3 : 0 } }));
        if (v.engine === 'relay' && m.engine === 'relay') {
          const r = m as RelayPriv;
          if (v.order[v.step] === me && r.incoming) {
            let out = applyRule(r.rule, r.incoming);
            if (!want && r.position === 0) out = out.map((x) => (x + 2) % CIPHER.length);
            this.once(`${key}:relay`, () => this.send({ t: 'mission', action: { send: out } }));
          }
        }
        break;
      }
      case 'debrief':
        this.once(key, () => {
          const mode = priv.debrief?.mode;
          const target = mode === 'forge' ? (w.forgeSelf ? me : others[0]) : others[others.length - 1];
          if (pub.missionIndex === 0) {
            this.bidSent = Math.floor(Math.random() * 3);
            this.send({ t: 'debrief', target, bid: this.bidSent });
          } else this.send({ t: 'debrief', target, bid: 1 }); // probe: no auction after mission 2 (rejected)
          if (pub.missionIndex === 1) this.send({ t: 'debrief', target });
        });
        break;
      case 'vote': {
        const t = w.votePlan(this, w);
        if (t)
          this.once(key, () => {
            this.send({ t: 'vote', target: me }); // probe: self-vote must be rejected
            this.send({ t: 'vote', target: t, allIn: Math.random() < 0.5 });
            this.send({ t: 'vote', target: t }); // probe: duplicate vote must be rejected
          });
        break;
      }
      case 'runoff': {
        const t = w.runoffPlan(this, w);
        if (t) this.once(key, () => this.send({ t: 'vote', target: t }));
        break;
      }
      case 'lastshot': {
        if (priv.role === 'traitor' && w.handlerId) {
          const miss = others.find((o) => o !== w.handlerId)!;
          this.once(key, () => this.send({ t: 'lastshot', target: w.lastShotHits ? w.handlerId! : miss }));
        } else this.once(key, () => this.send({ t: 'lastshot', target: others[0] })); // probe: agents can't shoot
        break;
      }
    }
  }
}

function applyRule(rule: string, s: number[]): number[] {
  if (rule.startsWith('Reverse')) return s.slice().reverse();
  if (rule.includes('FIRST')) return [...s.slice(1), s[0]];
  if (rule.includes('LAST')) return [s[s.length - 1], ...s.slice(0, -1)];
  if (rule.startsWith('Swap')) {
    const a = s.slice();
    [a[0], a[a.length - 1]] = [a[a.length - 1], a[0]];
    return a;
  }
  return s.map((x) => (x + 1) % CIPHER.length);
}

async function waitFor(pred: () => boolean, label: string, ms = 20000) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) {
      assert(false, `timeout waiting for: ${label}`);
      return false;
    }
    await sleep(20);
  }
  return true;
}

/* ---------------- vote plans ---------------- */
const agentsOf = (b: Bot, w: World) => b.pub!.players.map((p) => p.id).filter((x) => x !== w.traitorId);
const catchPlan: VotePlan = (b, w) => (b.id === w.traitorId ? agentsOf(b, w)[0] : w.traitorId);
const missPlan: VotePlan = (b, w) => {
  const scapegoat = agentsOf(b, w)[0];
  return b.id === scapegoat ? agentsOf(b, w)[1] : scapegoat;
};
// Round 1 tie between traitor and agent A1 (works for 4 and 5 players).
const tiePlan: VotePlan = (b, w) => {
  const [a1, a2, a3, a4] = agentsOf(b, w);
  const T = w.traitorId!;
  const map: Record<string, string> = { [T]: a1, [a1]: T, [a2]: T, [a3]: a1 };
  if (a4) map[a4] = a2;
  return map[b.id];
};
const runoffCatch: VotePlan = (b, w) => (b.id === w.traitorId ? agentsOf(b, w)[0] : w.traitorId);
const runoffDeadlock: VotePlan = (b, w) => {
  const [a1, a2, a3] = agentsOf(b, w);
  const T = w.traitorId!;
  const map: Record<string, string> = { [T]: a1, [a1]: T, [a2]: T, [a3]: a1 };
  return map[b.id] ?? null; // a 5th player abstains
};

/* ---------------- scenario runner ---------------- */
interface Scenario {
  name: string;
  players: 4 | 5;
  missionWant: boolean[];
  votePlan: VotePlan;
  runoffPlan?: VotePlan;
  expectWinner: 'agents' | 'traitor';
  expectRunoff?: boolean;
  disconnect?: boolean;
  passiveOne?: boolean;
  replays?: number;
  forgeSelf?: boolean;
  env?: Record<string, string>;
  check?: (host: Bot, bots: Bot[], traitor: Bot) => void;
  lastShotHits?: boolean;
}

async function runScenario(s: Scenario) {
  const saved = { ...process.env };
  Object.assign(process.env, s.env ?? {});
  try {
    await runScenarioInner(s);
  } finally {
    for (const k of Object.keys(s.env ?? {})) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

async function runScenarioInner(s: Scenario) {
  console.log(`\n▶ ${s.name}`);
  const world: World = {
    traitorId: null,
    total: null,
    answer: null,
    missionWant: s.missionWant,
    votePlan: s.votePlan,
    runoffPlan: s.runoffPlan ?? runoffCatch,
    forgeSelf: !!s.forgeSelf,
    handlerId: null,
    lastShotHits: !!s.lastShotHits,
  };
  const names = ['Raven', 'Orion', 'Vega', 'Nyx', 'Atlas'].slice(0, s.players);
  const bots = names.map((n) => new Bot(n, world));
  await Promise.all(bots.map((b) => b.connect()));
  const host = bots[0];
  host.send({ t: 'create', name: host.name });
  await waitFor(() => !!host.pub, 'room created');
  const code = host.pub!.code;
  assert(/^[A-Z]{4}$/.test(code), 'room code is 4 letters');
  for (const b of bots.slice(1)) b.send({ t: 'join', code, name: b.name });
  await waitFor(() => bots.every((b) => b.pub?.players.length === s.players), 'everyone joined');

  // Validation probes in lobby
  const dup = new Bot('Raven', world);
  await dup.connect();
  dup.send({ t: 'join', code, name: 'raven' });
  await waitFor(() => dup.errors.length > 0, 'duplicate name rejected');
  dup.close();
  bots[1].send({ t: 'start' });
  await waitFor(() => bots[1].errors.some((e) => e.includes('host')), 'non-host cannot start');

  const games = 1 + (s.replays ?? 0);
  for (let gi = 0; gi < games; gi++) {
    world.traitorId = null;
    world.total = null;
    world.answer = null;
    world.handlerId = null;
    for (const b of bots) {
      b.disclosedLine = null;
      b.gadgetResult = null;
    }
    await waitFor(() => bots.every((b) => b.pub?.players.every((p) => p.ready)), 'all ready');
    const t0 = Date.now();
    host.send({ t: 'start' });
    if (!(await waitFor(() => bots.every((b) => b.seen.has(`${gi + 1}:reveal:0`)), 'role reveal', 8000)))
      console.log('   debug:', host.errors.slice(-3), bots.map((b) => `${b.name}:${b.pub?.phase}:${b.pub?.players.map((p) => `${p.name}${p.ready ? '+' : '-'}${p.connected ? '' : '(off)'}`).join(',')}`));
    const roles = bots.map((b) => b.priv?.role);
    assert(roles.filter((r) => r === 'traitor').length === 1, 'exactly one traitor');
    assert(roles.filter((r) => r === 'agent').length === s.players - 1, `${s.players - 1} agents`);
    const tname = bots.find((b) => b.priv?.role === 'traitor')!.name;
    console.log(`   game ${gi + 1}: traitor = ${tname}`);

    if (s.passiveOne) bots[s.players - 1].passive = true;

    const G = gi + 1;
    const saw = (b: Bot, phase: string, mi = 0) => b.seen.has(`${G}:${phase}:${mi}`);
    await waitFor(() => saw(host, 'mission', 0), 'mission 1 starts');
    const m1 = host.missions.get(`${G}:0`)!;
    console.log(`   mission 1: ${m1.title} (${m1.engine})`);
    coverage.add(m1.templateId);
    if (s.disconnect && gi === 0) {
      const victim = bots[2];
      victim.close();
      await waitFor(() => host.pub!.players.find((p) => p.name === victim.name)?.connected === false, 'disconnect visible');
      await sleep(150);
      // Reconnect with stored token
      await victim.connect();
      await waitFor(() => host.pub!.players.find((p) => p.name === victim.name)?.connected === true, 'reconnect via token');
      assert(!!victim.priv?.role, 'role restored after reconnect');
      // Second device takeover by name while the original is offline
      victim.close();
      await waitFor(() => host.pub!.players.find((p) => p.name === victim.name)?.connected === false, 'disconnect again');
      const roleBefore = victim.priv?.role;
      const clone = new Bot(victim.name, world);
      await clone.connect();
      clone.send({ t: 'join', code, name: victim.name }); // no PIN → must be refused
      await waitFor(() => clone.errors.some((e) => e.includes('rejoin PIN')), 'seat reclaim without PIN refused');
      assert(clone.priv === null, 'no state leaked to a PIN-less reclaim attempt');
      clone.send({ t: 'join', code, name: victim.name, pin: victim.priv!.pin });
      await waitFor(() => clone.priv?.role !== undefined, 'rejoin seat by name + PIN');
      assert(clone.priv?.role === roleBefore, 'same role after rejoin by name');
      bots[2] = clone;
    }
    await waitFor(() => saw(host, 'debrief', 0), 'mission 1 resolved');
    const r1 = host.pub!.reports[0];
    const lenient = s.passiveOne || s.env?.MALFUNCTION_RATE === '1';
    assert(r1.success === s.missionWant[0] || lenient, `mission 1 outcome ${s.missionWant[0] ? 'success' : 'fail'} (got ${r1.success})`);
    await waitFor(() => saw(host, 'mission', 1), 'mission 2 starts');
    const m2 = host.missions.get(`${G}:1`)!;
    console.log(`   mission 2: ${m2.title} (${m2.engine})`);
    assert(m2.engine !== m1.engine, 'second mission uses a different mechanic');
    coverage.add(m2.templateId);
    await waitFor(() => saw(host, 'investigation', 1), 'investigation');
    const r2 = host.pub!.reports[1];
    assert(r2.success === s.missionWant[1] || lenient, `mission 2 outcome ${s.missionWant[1] ? 'success' : 'fail'} (got ${r2.success})`);
    const tb = bots.find((b) => b.priv?.role === 'traitor')!;
    const fails = host.pub!.reports.filter((r) => !r.success).length;
    const intercepts = host.pub!.intel.filter((c) => c.kind === 'intercept');
    const sweeps = host.pub!.intel.filter((c) => c.kind === 'sweep');
    assert(intercepts.length === 2, 'two intercepts (one per mission)');
    assert(sweeps.length === fails, `one genuine sweep per failed mission (${sweeps.length}/${fails})`);
    assert(sweeps.every((sw) => sw.text.includes(tb.name)), 'every sweep names the real traitor');
    assert(Math.abs(host.briefingDuration - Math.round(DURATIONS.briefing * Number(process.env.TIME_SCALE))) <= 5, 'briefing lasts 60s (scaled)');
    await waitFor(() => host.pub?.phase === 'results', 'results', 30000);
    // Gadgets: every active agent got exactly one private result; repeat use / traitor use rejected.
    for (const b of bots.filter((x) => !x.passive && x.priv?.role === 'agent' && x.priv.gadget && x.priv.gadget.needs !== 'none' && saw(x, 'investigation', 1))) {
      assert(!!b.gadgetResult, `${b.name}: ${b.priv!.gadget!.name} produced a result`);
      assert(b.errors.includes('Gadget already used'), `${b.name}: second gadget use rejected`);
      if (b.priv!.gadget!.kind === 'wiretap' && b.gadgetResult) assert(b.gadgetResult.includes(tb.name), 'wiretap reports on the chosen target');
    }
    if (!tb.passive) assert(tb.errors.includes('You have no gadget'), 'traitor cannot use a gadget');

    // --- the five social mechanics ---
    const resNow = host.pub!.results!;
    const handlerBot = bots.find((b) => b.id === resNow.handlerId);
    assert(!!handlerBot && handlerBot.priv?.role === 'agent', 'the Handler is an agent');
    const dossier = handlerBot?.priv?.handler?.dossier ?? [];
    assert(dossier.length === 2 && dossier.includes(tb.id) && !dossier.includes(resNow.handlerId), "Handler's dossier = traitor + one other agent");
    assert(bots.filter((b) => b.priv?.handler).length === 1, 'exactly one player holds a dossier');
    const active = bots.filter((b) => !b.passive && saw(b, 'investigation', 1));
    const disclosers = active.filter((b) => b.disclosedLine);
    assert(host.pub!.disclosures.length === disclosers.length, `one verified disclosure per player (${host.pub!.disclosures.length}/${disclosers.length})`);
    for (const b of disclosers) {
      assert(host.pub!.disclosures.some((d) => d.playerId === b.id && d.text === b.disclosedLine), `${b.name}: disclosure is their own genuine line`);
      assert(b.errors.includes('You already disclosed'), `${b.name}: second disclosure rejected`);
    }
    assert(host.pub!.tips.length === active.length, `one anonymous tip per player (${host.pub!.tips.length}/${active.length})`);
    for (const b of active) assert(b.errors.includes('You already sent a tip'), `${b.name}: second tip rejected`);
    const auction = host.pub!.auction;
    const bids = bots.filter((b) => !b.passive).map((b) => b.bidSent);
    if (auction?.winnerId) {
      assert(auction.price === Math.max(...bids), 'auction price = highest bid');
      const w = bots.find((b) => b.id === auction.winnerId)!;
      assert((w.priv?.notes ?? []).some((n) => n.startsWith('Auction ·')), 'auction winner received their purchase privately');
      assert(resNow.stats.find((x) => x.id === w.id)!.badges.some((b) => b.startsWith('Bought intel')), 'auction cost charged');
      if (w === tb) assert(w.priv!.notes!.some((n) => n.includes('sold you nothing')), 'a traitor buyer receives nothing');
    } else assert(bids.every((b) => b === 0) || bots.some((b) => b.passive), 'no auction winner only when nobody bid');
    if (active.some((b) => b.pub!.missionIndex === 1)) {
      assert(active.every((b) => b.errors.includes('The intel auction only runs after mission 1')), 'no bidding after mission 2');
    }
    if (host.pub!.voteReveals.at(-1)?.detainedId === tb.id) {
      assert(saw(host, 'lastshot', 1), 'a detained traitor gets the last shot');
      assert(!!resNow.lastShot, 'last shot recorded');
      if (!tb.passive) {
        assert(resNow.lastShot!.hit === !!s.lastShotHits, `last shot ${s.lastShotHits ? 'hit' : 'missed'} the Handler`);
        assert(
          bots.filter((b) => b !== tb && !b.passive).every((b) => b.errors.some((e) => e === 'Only the detained traitor takes the last shot' || e === 'No last shot right now')),
          'agents cannot take the last shot',
        );
        assert(resNow.lastShot!.targetId !== null, 'the traitor’s shot was recorded with its target');
      }
    }
    s.check?.(host, bots, tb);
    // Every active bot probed a self-vote and a duplicate vote; both must have been rejected.
    for (const b of bots.filter((x) => !x.passive && saw(x, 'vote', 1))) {
      assert(b.errors.includes('You cannot vote for yourself'), `${b.name}: self-vote rejected`);
      assert(b.errors.includes('You have already voted'), `${b.name}: duplicate vote rejected`);
    }
    const res = host.pub!.results!;
    const reveals = host.pub!.voteReveals;
    assert(res.winner === s.expectWinner, `winner ${s.expectWinner} (got ${res.winner})`);
    assert(res.traitorId === tb.id, 'results reveal correct traitor');
    if (s.expectRunoff !== undefined) assert((reveals.length === 2) === s.expectRunoff, `runoff ${s.expectRunoff ? 'happened' : 'not needed'}`);
    assert(res.stats.length === s.players, 'stats for all players');
    assert(res.forgedClueIds.length === fails, 'forged intel count = failed missions');
    const elapsed = Date.now() - t0;
    console.log(`   result: ${res.winner.toUpperCase()} — ${res.reason}`);
    console.log(`   votes: ${reveals.map((r) => `${r.round}:${r.outcome}`).join(' → ')} | sim time ${(elapsed / 1000).toFixed(1)}s`);
    console.log(`   scores: ${res.stats.map((x) => `${x.name}(${x.role[0]}) +${x.points}=${x.totalScore}`).join('  ')}`);

    // Agents on an operation team attempted SABOTAGE first: the server must have refused.
    if (m1.engine === 'operation' || m2.engine === 'operation') {
      const k = `${G}:mission:${m1.engine === 'operation' ? 0 : 1}`;
      const probers = bots.filter((b) => b.priv?.role === 'agent' && b.cheatsSent.has(k));
      // A rejoined clone may find its seat's card already played — that is a rejection too.
      const accepted = probers.filter((b) => !b.errors.includes('Agents cannot sabotage') && !b.errors.includes('Card already played'));
      if (accepted.length) console.log('   debug sabotage probe:', accepted.map((b) => `${b.name}: ${b.errors.join(' | ')}`));
      assert(!accepted.length, 'agents cannot play sabotage');
    }
    if (gi < games - 1) {
      bots[1].send({ t: 'replay' });
      await waitFor(() => bots[1].errors.some((e) => e.includes('host')), 'non-host cannot replay');
      host.send({ t: 'replay' });
      await waitFor(() => bots.every((b) => b.pub?.phase === 'lobby'), 'back to lobby for replay');
      for (const b of bots) b.passive = false;
    }
  }
  const leaks = bots.flatMap((b) => b.privacyViolations);
  assert(leaks.length === 0, `no privacy leaks (${[...new Set(leaks)].join('; ')})`);
  for (const b of bots) b.close();
}

const coverage = new Set<string>();
const t = Date.now();
await runScenario({ name: '4 players · both missions succeed · traitor caught', players: 4, missionWant: [true, true], votePlan: catchPlan, expectWinner: 'agents', expectRunoff: false });
await runScenario({ name: '5 players · both missions fail · innocent detained', players: 5, missionWant: [false, false], votePlan: missPlan, expectWinner: 'traitor', expectRunoff: false, forgeSelf: true });
await runScenario({ name: '4 players · tie → runoff catches traitor', players: 4, missionWant: [true, false], votePlan: tiePlan, runoffPlan: runoffCatch, expectWinner: 'agents', expectRunoff: true });
await runScenario({ name: '5 players · tie → runoff deadlock (traitor escapes)', players: 5, missionWant: [false, true], votePlan: tiePlan, runoffPlan: runoffDeadlock, expectWinner: 'traitor', expectRunoff: true });
await runScenario({ name: '4 players · disconnect + reconnect + rejoin by name, then 2 replays', players: 4, missionWant: [true, true], votePlan: catchPlan, expectWinner: 'agents', disconnect: true, replays: 2 });
await runScenario({ name: '5 players · one AFK player (timeouts) · random outcomes', players: 5, missionWant: [true, true], votePlan: catchPlan, expectWinner: 'agents', passiveOne: true });
// ---- the Handler's last shot ----
await runScenario({ name: '4 players · traitor caught but last shot HITS the Handler → traitor wins', players: 4, missionWant: [true, true], votePlan: catchPlan, expectWinner: 'traitor', lastShotHits: true });
await runScenario({ name: '5 players · traitor caught, last shot misses → agents win', players: 5, missionWant: [false, true], votePlan: catchPlan, expectWinner: 'agents' });

// ---- new mechanics ----
await runScenario({
  name: '4 players · Double ballot: every agent vote counts twice',
  players: 4,
  missionWant: [true, true],
  votePlan: catchPlan,
  expectWinner: 'agents',
  env: { SIM_GADGET_POOL: 'doublevote' },
  check: (host, _b, tb) => {
    const r = host.pub!.voteReveals[0];
    assert(r.tallies.find((x) => x.id === tb.id)?.votes === 6, 'traitor received 3 agents × 2 = 6 weighted votes');
    assert(r.doubleVoters.length === 3 && !r.doubleVoters.includes(tb.id), 'double voters are exactly the agents');
  },
});
await runScenario({
  name: '5 players · Sealed log modifier hides individual actions',
  players: 5,
  missionWant: [false, true],
  votePlan: catchPlan,
  expectWinner: 'agents',
  env: { SIM_MODIFIER: 'classified' },
  check: (host) => {
    assert(host.pub!.reports.every((r) => r.modifier === 'Sealed log' && r.facts.length === 1 && r.facts[0].startsWith('Log sealed')), 'mission logs sealed');
  },
});
await runScenario({
  name: '4 players · Body-cam modifier publishes one true conduct',
  players: 4,
  missionWant: [true, false],
  votePlan: catchPlan,
  expectWinner: 'agents',
  env: { SIM_MODIFIER: 'bodycam' },
  check: (host) => assert(host.pub!.reports.every((r) => r.evidence[0].startsWith('Body-cam footage:')), 'body-cam evidence published'),
});
await runScenario({
  name: '5 players · Inside source modifier tips off an agent',
  players: 5,
  missionWant: [true, true],
  votePlan: catchPlan,
  expectWinner: 'agents',
  env: { SIM_MODIFIER: 'insider' },
  check: (_h, bots, tb) => {
    const tipped = bots.filter((b) => (b.priv?.notes ?? []).some((n) => n.includes('Inside source')));
    assert(tipped.length >= 1 && !tipped.includes(tb), 'an agent (never the traitor) got an inside tip');
    assert(tipped.every((b) => !(b.priv!.notes ?? []).some((n) => n.includes('Inside source') && n.includes(` ${tb.name} is loyal`))), 'inside tip never vouches for the traitor');
  },
});
await runScenario({
  name: '4 players · Rush job modifier shortens the mission clock',
  players: 4,
  missionWant: [true, true],
  votePlan: catchPlan,
  expectWinner: 'agents',
  env: { SIM_MODIFIER: 'rush' },
  check: (host) => {
    const scale = Number(process.env.TIME_SCALE);
    const expected = host.pub!.reports[1].modifier === 'Rush job' ? DURATIONS.missionRush : DURATIONS.mission;
    assert(Math.abs(host.missionDuration - Math.round(expected * scale)) <= 5, `mission clock ${host.missionDuration}ms matches ${expected === DURATIONS.missionRush ? 'rush (90s)' : 'normal (150s, engine incompatible with rush)'}`);
  },
});
await runScenario({
  name: '4 players · malfunctions on (rate 100%): operations fail with no sabotage',
  players: 4,
  missionWant: [true, true],
  votePlan: catchPlan,
  expectWinner: 'agents',
  env: { MALFUNCTION_RATE: '1' },
  check: (host) => {
    const res = host.pub!.results!;
    const opFails = res.timeline.filter((l) => l.startsWith('This operation failed from a genuine equipment malfunction')).length;
    const g = host.pub!.gameNumber;
    const opCount = [0, 1].filter((i) => host.missions.get(`${g}:${i}`)?.engine === 'operation').length;
    const opReports = host.pub!.reports.filter((_, i) => host.missions.get(`${g}:${i}`)?.engine === 'operation');
    assert(opReports.every((r) => !r.success && !r.headline.includes('sabotaged the')), 'malfunctioning operations fail without naming sabotage');
    assert(opFails === opCount, `every operation failed by malfunction (${opFails}/${opCount}), revealed only post-game`);
  },
});

// Cover every mission template at least once across many quick games.
for (let i = 0; i < 12; i++)
  await runScenario({ name: `coverage game ${i + 1}`, players: i % 2 ? 5 : 4, missionWant: [i % 3 !== 0, i % 2 === 0], votePlan: catchPlan, expectWinner: 'agents' });

console.log(`\nMission templates exercised: ${coverage.size}/16 (${[...coverage].sort().join(', ')})`);
const maxMs = DURATIONS.reveal + 2 * (DURATIONS.briefing + DURATIONS.mission + DURATIONS.debrief) + DURATIONS.investigation + DURATIONS.vote + DURATIONS.runoff + DURATIONS.lastshot;
assert(DURATIONS.briefing === 60000, 'briefing timer is 60 seconds');
console.log(`\nWorst-case real game length (every timer runs out, incl. runoff): ${(maxMs / 60000).toFixed(1)} min`);
assert(maxMs < 20 * 60000, 'worst case under 20 minutes');
console.log(`\n${checks - failures}/${checks} checks passed in ${((Date.now() - t) / 1000).toFixed(1)}s`);
process.exit(failures ? 1 : 0);
