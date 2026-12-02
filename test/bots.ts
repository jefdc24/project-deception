/* Fill a real room with bot players so you can playtest solo.
 * Usage: npx tsx test/bots.ts <ROOMCODE> [count=3] [url=ws://localhost:3001/ws] [accuse=Name]
 * With `accuse`, every bot votes for that player — handy to reach the last-shot / innocent-detained screens. */
import WebSocket from 'ws';
import type { ClientMsg, PrivateState, PublicState, ServerMsg } from '../shared/types.ts';

const [code, countArg, url = 'ws://localhost:3001/ws', accuse] = process.argv.slice(2);
if (!code) {
  console.log('Usage: npx tsx test/bots.ts <ROOMCODE> [count] [wsUrl]');
  process.exit(1);
}
const NAMES = ['Kestrel', 'Onyx', 'Sable', 'Wraith'];
const rand = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const later = (fn: () => void) => setTimeout(fn, 1500 + Math.random() * 4000);

for (const name of NAMES.slice(0, Number(countArg || 3))) {
  const ws = new WebSocket(url);
  const done = new Set<string>();
  let stepKey = '';
  const send = (m: ClientMsg) => {
    if (['ack', 'mission', 'debrief', 'vote'].includes(m.t) && !('key' in m)) (m as { key?: string }).key = stepKey;
    return ws.readyState === 1 && ws.send(JSON.stringify(m));
  };
  const once = (k: string, fn: () => void) => {
    if (done.has(k)) return;
    done.add(k);
    later(fn);
  };
  ws.on('open', () => send({ t: 'join', code: code.toUpperCase(), name }));
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw)) as ServerMsg;
    if (m.t === 'error') console.log(`${name}: ${m.message}`);
    if (m.t !== 'state') return;
    stepKey = m.pub.stepKey;
    act(m.pub, m.priv);
  });
  function act(pub: PublicState, priv: PrivateState) {
    const me = priv.you;
    const key = `${pub.gameNumber}:${pub.phase}:${pub.missionIndex}`;
    const others = pub.players.filter((p) => p.id !== me).map((p) => p.id);
    switch (pub.phase) {
      case 'lobby':
        if (!pub.players.find((p) => p.id === me)?.ready) once(`${key}:ready:${pub.gameNumber}`, () => send({ t: 'ready', ready: true }));
        break;
      case 'reveal':
      case 'briefing':
        once(key, () => send({ t: 'ack' }));
        break;
      case 'investigation':
        if (!done.has(key)) {
          done.add(key);
          later(() => {
            if (priv.disclosable?.length) send({ t: 'disclose', index: Math.floor(Math.random() * priv.disclosable.length) });
            send({ t: 'tip', target: rand(others), template: Math.floor(Math.random() * 5) });
          });
          setTimeout(() => send({ t: 'ack' }), 12000); // give the human a moment, then be ready
        }
        break;
      case 'lastshot':
        if (priv.role === 'traitor') once(key, () => send({ t: 'lastshot', target: rand(others) }));
        break;
      case 'mission': {
        const v = pub.mission?.view;
        const p = priv.mission;
        if (!v || !p) return;
        if (v.engine === 'deduction' && p.engine === 'deduction')
          once(key, () => send({ t: 'mission', action: { vote: p.answer && Math.random() < 0.7 ? rand(v.options.filter((o) => o.id !== p.answer)).id : rand(v.options).id } }));
        if (v.engine === 'operation' && p.engine === 'operation') {
          if (v.stage === 'pick' && v.leaderId === me)
            once(`${key}:pick${v.attempt}`, () => send({ t: 'mission', action: { pick: [...pub.players.map((x) => x.id)].sort(() => Math.random() - 0.5).slice(0, v.teamSize) } }));
          if (v.stage === 'approve') once(`${key}:ap`, () => send({ t: 'mission', action: { approve: Math.random() < 0.75 } }));
          if (v.stage === 'execute' && v.team.includes(me))
            once(`${key}:card`, () => send({ t: 'mission', action: { card: p.canSabotage && Math.random() < 0.7 ? 'sabotage' : 'secure' } }));
          if (v.stage === 'inspect' && v.leaderId === me)
            once(`${key}:insp`, () => send({ t: 'mission', action: { inspect: v.team.find((x) => x !== me)! } }));
        }
        if (v.engine === 'observation' && v.stage === 'answer' && p.engine === 'observation')
          once(key, () => send({ t: 'mission', action: { answer: (p.trueTotal ?? 8) + rand([-1, 0, 0, 1]) } }));
        if (v.engine === 'allocation') once(key, () => send({ t: 'mission', action: { commit: rand([1, 2, 3, 3]) } }));
        if (v.engine === 'relay' && p.engine === 'relay' && v.order[v.step] === me && p.incoming)
          once(`${key}:relay`, () => send({ t: 'mission', action: { send: p.incoming! } }));
        break;
      }
      case 'debrief':
        once(key, () =>
          send({
            t: 'debrief',
            target: rand(priv.debrief?.mode === 'forge' ? [me, ...others] : others),
            ...(pub.missionIndex === 0 ? { bid: rand([0, 0, 1, 2]) } : {}),
          }),
        );
        break;
      case 'vote':
      case 'runoff':
        once(key, () => {
          const accused = pub.players.find((p) => p.name.toLowerCase() === accuse?.toLowerCase())?.id;
          const options = pub.voteCandidates.filter((c) => c !== me);
          send({ t: 'vote', target: accused && options.includes(accused) ? accused : rand(options), allIn: Math.random() < 0.3 });
        });
        break;
    }
  }
}
console.log(`Bots joining ${code}…`);
