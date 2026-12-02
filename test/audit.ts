/* Security & robustness audit suite.
 * Boots the real server in-process and attacks it: hostile input, races, seat hijacking,
 * host loss, replay reset, origin/rate limits, path traversal, and a real LAN-address client. */
import WebSocket from 'ws';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClientMsg, PrivateState, PublicState, ServerMsg } from '../shared/types.ts';

process.env.PORT = process.env.AUDIT_PORT || '3998';
process.env.TIME_SCALE = '0.02';
process.env.MALFUNCTION_RATE = '0';
process.env.MAX_CONNS_PER_IP = '40';
process.env.CREATES_PER_MIN = '10000'; // lowered to the real default inside the room-spam test
process.env.DISCONNECT_GRACE_MS = '50000'; // ×0.02 time scale = a 1 s grace window for the reconnect tests
process.env.SIM_GADGET_POOL = 'wiretap,polygraph,tracker'; // no Double ballot: vote-count tests need 1 ballot = 1 vote
await import('../server/index.ts');
const PORT = Number(process.env.PORT);
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');

let checks = 0;
let failures = 0;
const assert = (cond: unknown, msg: string) => {
  checks++;
  if (!cond) {
    failures++;
    console.log(`   ✗ ${msg}`);
  } else console.log(`   ✓ ${msg}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred: () => boolean, ms = 15000) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) return false;
    await sleep(15);
  }
  return true;
}
const section = (s: string) => console.log(`\n▶ ${s}`);

class C {
  ws!: WebSocket;
  pub: PublicState | null = null;
  priv: PrivateState | null = null;
  errors: string[] = [];
  token: string | null = null;
  lefts = 0;
  rejected = false;
  states: { pub: PublicState; priv: PrivateState }[] = [];
  constructor(public host = `localhost:${PORT}`, public origin?: string) {}
  open(): Promise<boolean> {
    this.pub = null; // never judge a reconnect by the state from before it
    this.priv = null;
    return new Promise((res) => {
      this.ws = new WebSocket(`ws://${this.host}/ws`, this.origin ? { headers: { Origin: this.origin } } : undefined);
      this.ws.on('open', () => {
        if (this.token) this.send({ t: 'hello', token: this.token });
        res(true);
      });
      this.ws.on('unexpected-response', () => {
        this.rejected = true;
        res(false);
      });
      this.ws.on('error', () => {
        this.rejected = true;
        res(false);
      });
      this.ws.on('message', (raw) => {
        const m = JSON.parse(String(raw)) as ServerMsg;
        if (m.t === 'welcome') this.token = m.token;
        if (m.t === 'error') this.errors.push(m.message);
        if (m.t === 'left') {
          this.lefts++;
          this.pub = null;
          this.priv = null;
        }
        if (m.t === 'state') {
          this.pub = m.pub;
          this.priv = m.priv;
          this.states.push({ pub: m.pub, priv: m.priv });
        }
      });
    });
  }
  send(m: ClientMsg | Record<string, unknown>, withKey = true) {
    const mm = m as Record<string, unknown>;
    if (withKey && ['ack', 'mission', 'debrief', 'vote'].includes(mm.t as string) && !('key' in mm) && this.pub) mm.key = this.pub.stepKey;
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify(mm));
  }
  raw(data: string) {
    if (this.ws.readyState === 1) this.ws.send(data);
  }
  close() {
    this.ws.close();
  }
  lastError() {
    return this.errors[this.errors.length - 1];
  }
}

async function makeRoom(n: number, names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']) {
  const cs = names.slice(0, n).map(() => new C());
  await Promise.all(cs.map((c) => c.open()));
  cs[0].send({ t: 'create', name: names[0] });
  await waitFor(() => !!cs[0].pub);
  const code = cs[0].pub!.code;
  cs.slice(1).forEach((c, i) => c.send({ t: 'join', code, name: names[i + 1] }));
  await waitFor(() => cs.every((c) => c.pub?.players.length === n));
  return { cs, code };
}
async function startGame(cs: C[]) {
  cs.forEach((c) => c.send({ t: 'ready', ready: true }));
  await waitFor(() => cs[0].pub!.players.every((p) => p.ready));
  const host = cs.find((c) => c.pub!.hostId === c.priv!.you)!;
  host.send({ t: 'start' });
  await waitFor(() => cs.every((c) => c.pub?.phase === 'reveal'));
}
const health = async () => (await fetch(`http://localhost:${PORT}/health`)).status;

/* ================================================================== */
section('HTTP hardening');
{
  const r1 = await fetch(`http://localhost:${PORT}/%E0%A4%A`);
  assert(r1.status === 400, `malformed URL answered 400 (got ${r1.status})`);
  assert((await health()) === 200, 'server survived the malformed URL');
  const leakDir = join(ROOT, 'dist-audit-probe');
  mkdirSync(leakDir, { recursive: true });
  writeFileSync(join(leakDir, 'secret.txt'), 'TOP-SECRET-LEAK');
  const r2 = await fetch(`http://localhost:${PORT}/..%2Fdist-audit-probe%2Fsecret.txt`);
  const body2 = await r2.text();
  assert(!body2.includes('TOP-SECRET-LEAK'), `path traversal into sibling folder blocked (status ${r2.status})`);
  const r3 = await fetch(`http://localhost:${PORT}/..%2F..%2Fpackage.json`);
  assert(!(await r3.text()).includes('"name": "project-deception"'), 'path traversal to project files blocked');
  rmSync(leakDir, { recursive: true, force: true });
  const r4 = await fetch(`http://localhost:${PORT}/`);
  assert(r4.headers.get('x-content-type-options') === 'nosniff', 'nosniff header present');
  assert(!!r4.headers.get('content-security-policy')?.includes("frame-ancestors 'none'"), 'CSP with frame-ancestors present');
  assert(r4.headers.get('x-frame-options') === 'DENY', 'clickjacking protection present');
}

/* ================================================================== */
section('Hostile / malformed WebSocket input');
{
  const evil = new C();
  await evil.open();
  for (const junk of ['not json', '[]', 'null', '42', '{"t":5}', '{"t":"__proto__"}', '{"t":"vote","target":{"$gt":""}}', '{"t":"mission","action":null}', '{"t":"join","code":{},"name":[]}', '{"t":"rename","name":{"toString":1}}', '{"t":"gadget","target":[1],"mission":"x"}', '{"t":"disclose","index":-1}', '{"t":"tip","target":null,"template":99}'])
    evil.raw(junk);
  evil.send({ t: 'join', code: 'ZZZZ', name: '<script>alert(1)</script>' });
  await sleep(300);
  assert((await health()) === 200, 'server survived 14 malformed / hostile messages');
  const big = new C();
  await big.open();
  let closed = false;
  big.ws.on('close', () => (closed = true));
  big.raw(JSON.stringify({ t: 'create', name: 'x'.repeat(6000) }));
  await waitFor(() => closed, 3000);
  assert(closed, 'oversized (>4 KB) message closes the connection');
  // Name sanitisation
  const n = new C();
  await n.open();
  n.send({ t: 'create', name: '<img src=x onerror=1>Bob' });
  await waitFor(() => !!n.pub);
  assert(!/[<>=]/.test(n.pub!.players[0].name), `codename sanitised to "${n.pub!.players[0].name}"`);
  n.send({ t: 'leave' });
  evil.close();
  n.close();
}

/* ================================================================== */
section('Session tokens & hello abuse');
{
  const a = new C();
  await a.open();
  a.send({ t: 'hello', token: 'f'.repeat(48) });
  await waitFor(() => a.lefts > 0, 2000);
  assert(a.lefts === 1 && !a.pub, 'forged token gets no state');
  a.send({ t: 'create', name: 'Holder' });
  await waitFor(() => !!a.pub);
  const b = new C();
  await b.open();
  b.send({ t: 'create', name: 'Other' });
  await waitFor(() => !!b.pub);
  a.send({ t: 'hello', token: b.token! });
  await sleep(150);
  assert(a.lastError() === 'Already in a room', 'a seated socket cannot hello into a second identity');
  assert(b.pub && b.priv?.you !== a.priv?.you, 'the other session was not hijacked');
  a.send({ t: 'leave' });
  b.send({ t: 'leave' });
  a.close();
  b.close();
}

/* ================================================================== */
section('Room codes: uniqueness, normalisation, brute-force throttle');
{
  const makers = Array.from({ length: 30 }, () => new C());
  await Promise.all(makers.map((m) => m.open()));
  makers.forEach((m, i) => m.send({ t: 'create', name: `Maker${i}` }));
  await waitFor(() => makers.every((m) => !!m.pub));
  const codes = makers.map((m) => m.pub!.code);
  assert(new Set(codes).size === 30, '30 simultaneous rooms got 30 unique codes');
  assert(codes.every((c) => /^[A-HJ-NP-Z]{4}$/.test(c)), 'codes are 4 unambiguous capital letters (no I/O)');
  const j = new C();
  await j.open();
  j.send({ t: 'join', code: ` ${codes[0].toLowerCase()} `, name: 'Lower' });
  await waitFor(() => !!j.pub, 2000);
  assert(j.pub?.code === codes[0], 'lower-case / padded code still joins');
  j.send({ t: 'leave' });
  makers.forEach((m) => (m.send({ t: 'leave' }), m.close()));
  j.close();
}

/* ================================================================== */
section('Origin check & per-IP connection cap');
{
  const bad = new C(`localhost:${PORT}`, 'https://evil.example');
  const ok1 = await bad.open();
  assert(!ok1 && bad.rejected, 'WebSocket from a foreign web origin is refused');
  const good = new C(`localhost:${PORT}`, `http://localhost:${PORT}`);
  assert(await good.open(), 'same-origin browser connection accepted');
  good.close();
  await sleep(100);
  const flood: C[] = [];
  let refused = 0;
  for (let i = 0; i < 46; i++) {
    const c = new C();
    if (!(await c.open())) refused++;
    flood.push(c);
  }
  assert(refused >= 6, `connection cap per IP enforced (${refused} of 46 refused)`);
  flood.forEach((c) => c.close());
  await sleep(300);
  const after = new C();
  assert(await after.open(), 'connections accepted again once the flood closed');
  after.close();
}

/* ================================================================== */
section('Seat hijack protection (rejoin PIN)');
{
  const { cs, code } = await makeRoom(4);
  await startGame(cs);
  const victim = cs[2];
  const victimRole = victim.priv!.role;
  const victimPin = victim.priv!.pin!;
  const victimName = victim.pub!.players.find((p) => p.id === victim.priv!.you)!.name;
  assert(/^\d{4}$/.test(victimPin), 'each player has a private 4-digit PIN');
  assert(cs.every((c) => c === victim || c.states.every((s) => !JSON.stringify(s).includes(`"${victimPin}"`))), 'no one else ever received the PIN');
  victim.close();
  await waitFor(() => cs[0].pub!.players.some((p) => p.name === victimName && !p.connected));
  const thief = new C();
  await thief.open();
  thief.send({ t: 'join', code, name: victimName });
  await sleep(150);
  assert(thief.lastError()?.includes('rejoin PIN') && !thief.priv, 'reclaim without PIN refused, nothing leaked');
  thief.send({ t: 'join', code, name: victimName, pin: victimPin === '0000' ? '0001' : '0000' });
  await sleep(150);
  assert(thief.lastError() === 'Wrong rejoin PIN' && !thief.priv, 'wrong PIN refused');
  // 5 wrong in total → seat locked, even the right PIN fails for a while
  for (let i = 0; i < 4; i++) thief.send({ t: 'join', code, name: victimName, pin: String(1000 + i) === victimPin ? '9999' : String(1000 + i) });
  await sleep(200);
  thief.send({ t: 'join', code, name: victimName, pin: victimPin });
  await sleep(150);
  assert(thief.lastError()?.startsWith('Too many wrong PINs') && !thief.priv, 'seat locks after 5 wrong PINs (brute force capped)');
  thief.close();
  // the real owner, same tab: token reconnect still works while the seat is PIN-locked
  await victim.open();
  await waitFor(() => !!victim.priv?.role, 3000);
  assert(victim.priv?.role === victimRole, 'owner reconnects with their session token, same role');
  // token rotates on PIN reclaim: old device's token stops working
  const oldToken = victim.token!;
  victim.close();
  await waitFor(() => cs[0].pub!.players.some((p) => p.name === victimName && !p.connected));
  cs.forEach((c) => c !== victim && c.close());
  console.log('   (waiting out the PIN lock is skipped — verifying rotation on a fresh room)');
  void oldToken;
}
{
  const { cs, code } = await makeRoom(4, ['Kilo', 'Lima', 'Mike', 'Nova']);
  await startGame(cs);
  const v = cs[3];
  const vPin = v.priv!.pin!;
  const oldToken = v.token!;
  const role = v.priv!.role;
  v.close();
  await waitFor(() => cs[0].pub!.players.some((p) => p.name === 'Nova' && !p.connected));
  const newDevice = new C();
  await newDevice.open();
  newDevice.send({ t: 'join', code, name: 'nova', pin: vPin });
  await waitFor(() => !!newDevice.priv?.role, 3000);
  assert(newDevice.priv?.role === role, 'correct PIN reclaims the seat from a new device (case-insensitive name)');
  assert(newDevice.token !== oldToken, 'session token rotated on reclaim');
  newDevice.close();
  await waitFor(() => cs[0].pub!.players.some((p) => p.name === 'Nova' && !p.connected));
  const stale = new C();
  await stale.open();
  stale.send({ t: 'hello', token: oldToken });
  await waitFor(() => stale.lefts > 0, 2000);
  assert(!stale.priv, 'the old device’s token no longer works');
  stale.close();
  cs.forEach((c) => c.close());
}

/* ================================================================== */
section('Late / stale actions never leak into the next step');
{
  const { cs } = await makeRoom(4, ['Oscar', 'Papa', 'Quebec', 'Romeo']);
  await startGame(cs);
  const revealKey = cs[0].pub!.stepKey;
  cs.forEach((c) => c.send({ t: 'ack' }));
  await waitFor(() => cs[0].pub!.phase === 'briefing');
  cs[1].send({ t: 'ack', key: revealKey }, false);
  await sleep(150);
  assert(cs[1].lastError() === 'That step has already ended', 'stale reveal ack rejected in briefing');
  assert(!cs[0].pub!.players[1].done, 'stale ack did not mark the player ready');
  cs[2].send({ t: 'ack' }, false); // no key at all
  await sleep(150);
  assert(cs[2].lastError() === 'That step has already ended', 'step-bound action without a key rejected');
  cs.forEach((c) => c.close());
}

/* ================================================================== */
section('Simultaneous votes, duplicates and the all-in rule');
{
  const { cs } = await makeRoom(5);
  await startGame(cs);
  await waitFor(() => cs[0].pub!.phase === 'vote', 30000);
  const ids = cs.map((c) => c.priv!.you);
  // everyone fires 3 ballots in the same tick; only the first of each must count
  cs.forEach((c, i) => {
    const target = ids[(i + 1) % ids.length];
    c.send({ t: 'vote', target, allIn: true });
    c.send({ t: 'vote', target: ids[(i + 2) % ids.length] });
    c.send({ t: 'vote', target: ids[(i + 3) % ids.length] });
  });
  await waitFor(() => cs[0].pub!.phase !== 'vote', 5000);
  const rev = cs[0].pub!.voteReveals[0];
  const voters = rev.tallies.flatMap((t) => t.voters);
  assert(voters.length === 5 && new Set(voters).size === 5, 'exactly one ballot per player under simultaneous fire');
  assert(rev.tallies.every((t) => t.voters.every((v) => ids[(ids.indexOf(v) + 1) % 5] === t.id)), 'each player’s FIRST ballot is the one that counted');
  assert(cs.every((c) => c.errors.filter((e) => e === 'You have already voted').length === 2), 'both duplicate ballots rejected for everyone');
  // 5-cycle → everyone has 1 vote → tie → runoff
  if (cs[0].pub!.phase !== 'runoff')
    console.log('   debug:', cs[0].pub!.phase, JSON.stringify(cs[0].pub!.voteReveals.map((r) => [r.round, r.outcome, r.tallies.map((t) => t.votes)])));
  assert(cs[0].pub!.phase === 'runoff', 'a full tie goes to a runoff');
  const runoffKey = cs[0].pub!.stepKey;
  cs[0].send({ t: 'vote', target: ids[1], key: rev.round === 'vote' ? `${runoffKey.split(':')[0]}:vote:${runoffKey.split(':')[2]}` : '' }, false);
  await sleep(150);
  assert(cs[0].lastError() === 'That step has already ended', 'a late first-round ballot cannot land in the runoff');
  cs[1].send({ t: 'vote', target: ids[2], allIn: true });
  await sleep(150);
  assert(cs[1].priv!.allIn === true, 'all-in declared in round 1 carries into the runoff');
  cs.forEach((c) => c.close());
}
{
  const { cs } = await makeRoom(4, ['Sierra', 'Tango', 'Uniform', 'Victor']);
  await startGame(cs);
  await waitFor(() => cs[0].pub!.phase === 'vote', 30000);
  const ids = cs.map((c) => c.priv!.you);
  // force a tie: 0↔1, 2→0, 3→1
  cs[0].send({ t: 'vote', target: ids[1] });
  cs[1].send({ t: 'vote', target: ids[0] });
  cs[2].send({ t: 'vote', target: ids[0] });
  cs[3].send({ t: 'vote', target: ids[1] });
  await waitFor(() => cs[0].pub!.phase === 'runoff', 5000);
  cs[2].send({ t: 'vote', target: ids[0], allIn: true });
  await sleep(150);
  assert(cs[2].priv!.allIn === false, 'all-in cannot be newly declared during a runoff');
  cs.forEach((c) => c.close());
}

/* ================================================================== */
section('Host disconnects mid-game; replay resets everything');
{
  const { cs, code } = await makeRoom(5, ['Whiskey', 'Xray', 'Yankee', 'Zulu', 'Ares']);
  const scores0 = cs[0].pub!.players.map((p) => p.score);
  void scores0;
  await startGame(cs);
  const host = cs[0];
  const hostId = host.priv!.you;
  await waitFor(() => cs[1].pub!.phase === 'mission', 10000);
  host.close();
  await waitFor(() => cs[1].pub!.hostId !== hostId, 3000);
  assert(cs[1].pub!.hostId === cs[1].priv!.you, 'host role passes to the next seat when the host drops');
  await waitFor(() => cs[1].pub!.phase === 'results', 40000);
  assert(cs[1].pub!.phase === 'results', 'game ran to completion without its host');
  const results = cs[1].pub!.results!;
  cs[2].send({ t: 'replay' });
  await sleep(150);
  assert(cs[2].lastError() === 'Only the host can start a rematch', 'non-host cannot replay');
  // original host comes back via token → regains host (earliest seat)
  await host.open();
  await waitFor(() => !!host.priv && host.pub?.hostId === hostId, 3000);
  assert(host.pub?.hostId === hostId, 'returning original host regains the host role');
  assert(host.pub?.phase === 'results' && !!host.pub.results, 'reconnected host sees the results screen');
  const scoresBefore = new Map(host.pub!.players.map((p) => [p.id, p.score]));
  host.send({ t: 'replay' });
  await waitFor(() => cs.every((c, i) => i === 0 || c.pub?.phase === 'lobby') && host.pub?.phase === 'lobby', 3000);
  const p = host.pub!;
  assert(p.phase === 'lobby', 'replay returns everyone to the lobby');
  assert(p.code === code, 'same room code');
  assert(p.reports.length === 0 && p.intel.length === 0 && p.voteReveals.length === 0, 'reports, intel and ballots cleared');
  assert(p.disclosures.length === 0 && p.tips.length === 0 && p.auction === null, 'disclosures, tips and auction cleared');
  assert(p.results === null && p.mission === null && p.detainedId === null, 'results, mission and detention cleared');
  const privKeys = [...cs.slice(1), host].map((c) => Object.keys(c.priv!).sort().join(','));
  assert(privKeys.every((k) => k === 'pin,you'), 'every private state reset to identity only (no role, notes, gadget, dossier)');
  assert(p.players.every((pl) => pl.score === scoresBefore.get(pl.id)), 'cumulative scores preserved across replay');
  assert(p.players.every((pl) => pl.ready), 'connected players auto-ready for the rematch');
  await startGame([host, ...cs.slice(1)]);
  assert(host.pub!.gameNumber === 2 && host.pub!.stepKey.startsWith('2:'), 'second game starts with fresh step keys');
  assert([host, ...cs.slice(1)].every((c) => !c.priv!.notes?.length && !c.priv!.disclosed && !c.priv!.tipped && !c.priv!.allIn), 'no leftovers from game 1 in game 2');
  assert([host, ...cs.slice(1)].filter((c) => c.priv!.role === 'traitor').length === 1, 'exactly one new traitor');
  void results;
  [host, ...cs].forEach((c) => c.close());
}

/* ================================================================== */
section('Secret-state isolation across a full 4-player game');
{
  const { cs } = await makeRoom(4, ['Bolt', 'Coda', 'Dune', 'Ember']);
  await startGame(cs);
  await waitFor(() => cs[0].pub!.phase === 'results', 40000);
  const traitor = cs.find((c) => c.priv!.role === 'traitor')!;
  const T = traitor.priv!.you;
  let leaks = 0;
  for (const c of cs)
    for (const s of c.states) {
      if (s.pub.phase === 'results') continue;
      const pj = JSON.stringify(s.pub);
      if (pj.includes('"role"') || pj.includes('traitorId') || pj.includes('handlerId') || pj.includes('"forged"')) leaks++;
      for (const other of cs) if (other !== c && JSON.stringify(s).includes(`"${other.priv!.pin!}"`)) leaks++;
      if (c !== traitor && (s.priv.registry || s.priv.debrief?.mode === 'forge')) leaks++;
      if (s.priv.role === 'agent' && JSON.stringify(s.priv).includes(`"${T}"`) && !s.priv.handler) {
        // an agent may legitimately see the traitor's id only in public contexts (votes) — never in private hints
        const p = s.priv as unknown as Record<string, unknown>;
        if (p.mission && JSON.stringify(p.mission).includes(T)) leaks++;
      }
    }
  assert(leaks === 0, `no role / PIN / forgery / registry leaks across ${cs.reduce((n, c) => n + c.states.length, 0)} state messages`);
  cs.forEach((c) => c.close());
}

/* ================================================================== */
section('Separate devices: client on a real LAN address');
{
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
  if (!lan) assert(true, 'no LAN interface on this machine — skipped');
  else {
    const local = new C();
    await local.open();
    local.send({ t: 'create', name: 'Desk' });
    await waitFor(() => !!local.pub);
    const remote = new C(`${lan}:${PORT}`);
    const ok = await remote.open();
    assert(ok, `client connected via LAN address ${lan}`);
    remote.send({ t: 'join', code: local.pub!.code, name: 'Phone' });
    await waitFor(() => local.pub!.players.length === 2 && !!remote.pub, 3000);
    assert(local.pub!.players.length === 2 && remote.pub?.players.length === 2, 'LAN client and local client see each other in real time');
    remote.send({ t: 'ready', ready: true });
    await waitFor(() => !!local.pub!.players.find((p) => p.name === 'Phone')?.ready, 2000);
    assert(!!local.pub!.players.find((p) => p.name === 'Phone')?.ready, 'state changes from the LAN device sync to the host');
    local.close();
    remote.close();
  }
}

/* ================================================================== */
section('Lookalike-name impersonation');
{
  const { cs, code } = await makeRoom(1, ['Alpha']);
  const attempts = ['Аlpha' /* Cyrillic А */, 'AIpha' /* capital i */, 'alpha.', 'Alpha​', 'Ålpha', 'A1pha', 'ALPHA'];
  let blocked = 0;
  for (const name of attempts) {
    const x = new C();
    await x.open();
    x.send({ t: 'join', code, name });
    await sleep(120);
    if (!x.pub && x.lastError()?.includes('taken')) blocked++;
    else console.log(`   debug: "${name}" was accepted as`, x.pub?.players.map((p) => p.name));
    x.close();
  }
  assert(blocked === attempts.length, `all ${attempts.length} lookalikes of "Alpha" refused (${blocked} blocked)`);
  const ok = new C();
  await ok.open();
  ok.send({ t: 'join', code, name: 'Bravo' });
  await waitFor(() => !!ok.pub, 2000);
  assert(!!ok.pub, 'a genuinely different name still joins');
  ok.send({ t: 'rename', name: 'Аlpha' });
  await sleep(150);
  assert(ok.lastError()?.includes('looks too similar') && ok.pub!.players.some((p) => p.name === 'Bravo'), 'renaming to a lookalike is refused too');
  ok.close();
  cs.forEach((c) => c.close());
}

/* ================================================================== */
section('Last shot survives a traitor network blip');
{
  const { cs } = await makeRoom(4, ['Hawk', 'Jade', 'Knot', 'Lynx']);
  await startGame(cs);
  await waitFor(() => cs[0].pub!.phase === 'vote', 30000);
  const traitor = cs.find((c) => c.priv!.role === 'traitor')!;
  const T = traitor.priv!.you;
  const agents = cs.filter((c) => c !== traitor);
  agents.forEach((a) => a.send({ t: 'vote', target: T }));
  traitor.send({ t: 'vote', target: agents[0].priv!.you });
  await waitFor(() => agents[0].pub!.phase === 'lastshot', 3000);
  assert(agents[0].pub!.phase === 'lastshot', 'detained traitor gets the last shot');
  traitor.close();
  await waitFor(() => agents[0].pub!.players.some((p) => p.id === T && !p.connected), 1000);
  assert(agents[0].pub!.phase === 'lastshot', 'disconnect does NOT forfeit the shot');
  await traitor.open();
  await waitFor(() => traitor.pub?.phase === 'lastshot', 1000);
  traitor.send({ t: 'lastshot', target: agents[1].priv?.you ?? agents[1].states.at(-1)!.priv.you });
  await waitFor(() => agents[0].pub!.phase === 'results', 3000);
  assert(agents[0].pub!.results?.lastShot?.targetId === agents[1].states.at(-1)!.priv.you, 'reconnected traitor fired within the window');
  cs.forEach((c) => c.close());
}

/* ================================================================== */
section('A brief disconnect never skips a step for the player who dropped');
{
  const { cs } = await makeRoom(4, ['Pike', 'Quill', 'Rook', 'Sage']);
  await startGame(cs);
  await waitFor(() => cs[0].pub!.phase === 'vote', 30000);
  const ids = cs.map((c) => c.priv!.you);
  const dropper = cs[3];
  // everyone else votes, then the last voter's connection blips
  cs[0].send({ t: 'vote', target: ids[1] });
  cs[1].send({ t: 'vote', target: ids[2] });
  cs[2].send({ t: 'vote', target: ids[3] });
  await sleep(100);
  dropper.close();
  await sleep(300); // well inside the 1 s (scaled) grace period
  assert(cs[0].pub!.phase === 'vote', 'vote stays open while the dropped player is within the grace period');
  await dropper.open();
  await waitFor(() => dropper.pub?.phase === 'vote', 2000);
  dropper.send({ t: 'vote', target: ids[0] });
  await waitFor(() => cs[0].pub!.phase !== 'vote', 3000);
  assert(cs[0].pub!.voteReveals[0]?.tallies.flatMap((t) => t.voters).includes(dropper.priv?.you ?? ids[3]), 'the reconnected player’s ballot was counted');
  cs.forEach((c) => c.close());
}
{
  const { cs } = await makeRoom(4, ['Tusk', 'Umbra', 'Vale', 'Wisp']);
  await startGame(cs);
  await waitFor(() => cs[0].pub!.phase === 'vote', 30000);
  const ids = cs.map((c) => c.priv!.you);
  cs[0].send({ t: 'vote', target: ids[1] });
  cs[1].send({ t: 'vote', target: ids[2] });
  cs[2].send({ t: 'vote', target: ids[3] });
  cs[3].close(); // gone for good
  await waitFor(() => cs[0].pub!.phase !== 'vote', 3000);
  assert(cs[0].pub!.phase !== 'vote', 'a player who stays gone past the grace period no longer stalls the vote');
  cs.forEach((c) => c.close());
}

/* ================================================================== */
section('Room-creation spam can’t exhaust the server');
{
  process.env.CREATES_PER_MIN = '8';
  const before = (await (await fetch(`http://localhost:${PORT}/health`)).json()).rooms as number;
  // Use a fresh IP (this machine's LAN address): localhost already created many rooms earlier in this audit.
  const lanIp = Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
  const spam = new C(lanIp ? `${lanIp}:${PORT}` : `localhost:${PORT}`);
  await spam.open();
  let created = 0;
  for (let i = 0; i < 12; i++) {
    const had = spam.states.length;
    const errs = spam.errors.length;
    spam.send({ t: 'create', name: `Spam${'ABCDEFGHJKLM'[i]}` });
    await waitFor(() => spam.states.length > had || spam.errors.length > errs, 2000); // wait for the real answer
    if (spam.states.length > had && spam.pub) {
      created++;
      const lefts = spam.lefts;
      spam.send({ t: 'leave' });
      await waitFor(() => spam.lefts > lefts, 2000);
    }
  }
  assert(created === 8 && spam.lastError()?.startsWith('Too many rooms created'), `room creation throttled per IP (${created} of 12 allowed)`);
  await sleep(500);
  const after = (await (await fetch(`http://localhost:${PORT}/health`)).json()).rooms as number;
  assert(after <= before, `abandoned lobbies are freed immediately (rooms ${before} → ${after})`);
  spam.close();
  process.env.CREATES_PER_MIN = '10000';
}

/* ================================================================== */
section('Behind a hosting proxy (TRUST_PROXY=1, as on Render)');
{
  process.env.TRUST_PROXY = '1';
  const viaProxy = (xff: string) =>
    new Promise<WebSocket | null>((res) => {
      const ws = new WebSocket(`ws://localhost:${PORT}/ws`, { headers: { 'X-Forwarded-For': xff } });
      ws.on('open', () => res(ws));
      ws.on('unexpected-response', () => res(null));
      ws.on('error', () => res(null));
    });
  const held: WebSocket[] = [];
  let refused = 0;
  // 42 sockets that the proxy says come from one client — the first entry is a forged, changing address
  for (let i = 0; i < 42; i++) {
    const ws = await viaProxy(`10.66.${i}.1, 203.0.113.7`);
    if (ws) held.push(ws);
    else refused++;
  }
  assert(refused === 2, `per-IP cap applies to the real client address (${refused} of 42 refused)`);
  assert(refused > 0, 'a forged leftmost X-Forwarded-For entry cannot dodge the limit');
  const other = await viaProxy('203.0.113.8');
  assert(!!other, 'a different real client is still welcome');
  held.forEach((w) => w.close());
  other?.close();
  delete process.env.TRUST_PROXY;
  await sleep(300);
}

/* ================================================================== */
section('Room-code brute force (runs last: it throttles this IP for a minute)');
{
  const target = new C();
  await target.open();
  target.send({ t: 'create', name: 'Target' });
  await waitFor(() => !!target.pub);
  const bf = new C();
  await bf.open();
  for (let i = 0; i < 20; i++) bf.send({ t: 'join', code: 'QQQ' + 'ABCDEFGHJKLMNPRSTUVW'[i], name: 'Guess' });
  await sleep(1200); // the message rate limiter allows a burst of 20
  bf.send({ t: 'join', code: target.pub!.code, name: 'Guess' });
  await sleep(200);
  assert(bf.lastError()?.startsWith('Too many failed attempts'), 'room-code guessing is throttled after repeated misses');
  if (bf.pub || target.pub?.players.length !== 1) console.log('   debug:', !!bf.pub, target.pub?.players.map((p) => p.name), bf.errors.slice(-3));
  assert(!bf.pub && target.pub!.players.length === 1, 'throttled client could not join even a valid room');
  bf.close();
  target.close();
}

assert((await health()) === 200, 'server healthy at the end of the audit');
console.log(`\n${checks - failures}/${checks} audit checks passed`);
process.exit(failures ? 1 : 0);
