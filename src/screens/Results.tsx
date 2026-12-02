import { useEffect, useState } from 'react';
import { ArrowLeft, BarChart3, Check, Clock, LogOut, RotateCcw, ShieldAlert, ShieldCheck, Trophy, X } from 'lucide-react';
import type { PlayerStat, PrivateState, PublicState } from '../../shared/types';
import { send } from '../net';
import { buzz, sfx } from '../audio';
import { Avatar, Eyebrow, Panel, ScrambleText, Screen, cx, seatOf } from '../ui';

/** The cinematic reveal plays once per game — not again when returning from the statistics screen. */
let revealedGame = '';

export function Results({ pub, priv, onStats }: { pub: PublicState; priv: PrivateState; onStats: () => void }) {
  const res = pub.results!;
  const gameKey = `${pub.code}:${pub.gameNumber}`;
  const [stage, setStage] = useState(revealedGame === gameKey ? 2 : 0);
  const traitor = pub.players[seatOf(pub, res.traitorId)];
  const me = res.stats.find((s) => s.id === priv.you);
  const won = me ? (me.role === 'agent') === (res.winner === 'agents') : false;
  const isHost = pub.hostId === priv.you;
  const agentsWon = res.winner === 'agents';

  useEffect(() => {
    if (revealedGame === gameKey) return;
    sfx('whoosh');
    const a = setTimeout(() => (setStage(1), sfx('charge')), 1700);
    const b = setTimeout(() => {
      revealedGame = gameKey;
      setStage(2);
      sfx('decrypt');
      setTimeout(() => sfx(won ? 'victory' : 'defeat'), 150);
      buzz(won ? [80, 60, 160] : [300]);
    }, 3500);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [gameKey, won]);

  const finalVote = pub.voteReveals[pub.voteReveals.length - 1];
  const maxVotes = Math.max(1, ...(finalVote?.tallies.map((t) => t.votes) ?? [1]));
  const board = [...res.stats].sort((a, b) => b.totalScore - a.totalScore);

  return (
    <Screen>
      {/* ---- cinematic reveal ---- */}
      <section className="relative py-6 text-center">
        {stage >= 2 && (
          <div
            className="pointer-events-none absolute left-1/2 top-1/2 h-[520px] w-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl"
            style={{ background: 'radial-gradient(circle, rgba(229,72,77,0.18), transparent 65%)' }}
          />
        )}
        <Eyebrow className="relative justify-center">{finalVote?.round === 'runoff' ? 'Runoff ballots counted' : 'Ballots counted'}</Eyebrow>
        <div className="relative mx-auto mt-5 max-w-lg space-y-2.5 text-left">
          {finalVote?.tallies.map((t, i) => {
            const seat = seatOf(pub, t.id);
            const isT = stage >= 2 && t.id === res.traitorId;
            return (
              <div key={t.id} className="flex items-center gap-3">
                <span className={cx('w-24 truncate text-right text-sm transition', isT ? 'font-semibold text-signal-red' : 'text-ink-300')}>{pub.players[seat]?.name}</span>
                <div className="h-6 flex-1 overflow-hidden rounded-md bg-navy-800/80">
                  <div
                    className={cx('bar-grow flex h-full items-center justify-end rounded-md pr-2 transition-colors duration-700', isT ? 'bg-signal-red' : 'bg-signal-blue/60')}
                    style={{ width: `${Math.max(t.votes ? 8 : 0, (t.votes / maxVotes) * 100)}%`, animationDelay: `${0.2 + i * 0.12}s` }}
                  />
                </div>
                <span className="w-5 font-mono text-sm tabular-nums">{t.votes}</span>
              </div>
            );
          })}
          {!!finalVote?.doubleVoters?.length && (
            <div className="pt-1 text-center font-mono text-[11px] text-ink-500">
              Double ballot cast by {finalVote.doubleVoters.map((id) => pub.players[seatOf(pub, id)]?.name).join(', ')}
            </div>
          )}
        </div>

        <div className="relative mt-10 min-h-[240px]">
          {stage >= 1 && <div className="enter label text-sm tracking-[0.5em] text-ink-300">The traitor was</div>}
          {stage >= 2 && traitor && (
            <div className="mt-6 flex flex-col items-center">
              <div className="stamp relative">
                <div className="shockwave absolute inset-0 rounded-full border-2 border-signal-red" />
                <Avatar name={traitor.name} seat={seatOf(pub, traitor.id)} size={104} traitor />
              </div>
              <div
                className={cx(
                  'mt-5 max-w-full break-all px-2 font-display font-bold tracking-[0.1em] text-signal-red sm:text-6xl sm:tracking-[0.14em]',
                  traitor.name.length > 8 ? 'text-3xl' : 'text-5xl',
                )}
                style={{ textShadow: '0 0 40px rgba(229,72,77,0.6)' }}
              >
                <ScrambleText text={traitor.name.toUpperCase()} duration={800} />
              </div>
            </div>
          )}
        </div>
      </section>

      {stage >= 2 && (
        <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
          <div className="stagger space-y-6">
            <div className={cx('relative overflow-hidden rounded-2xl border p-7 text-center', agentsWon ? 'border-signal-blue/40' : 'border-signal-red/40')}>
              <div className="pointer-events-none absolute inset-0" style={{ background: `linear-gradient(180deg, ${agentsWon ? 'rgba(62,139,255,0.14)' : 'rgba(229,72,77,0.14)'}, transparent)` }} />
              <div className="relative flex items-center justify-center gap-3">
                {agentsWon ? <ShieldCheck size={30} className="text-signal-blue" /> : <ShieldAlert size={30} className="text-signal-red" />}
                <span className={cx('headline text-4xl', agentsWon ? 'text-signal-blue' : 'text-signal-red')}>{agentsWon ? 'Agents win' : 'Traitor wins'}</span>
              </div>
              <p className="relative mt-3 text-ink-300">{res.reason}</p>
              <div className="relative mt-4 flex flex-wrap justify-center gap-2 text-xs">
                <span className="rounded-full border border-warn/40 bg-warn/10 px-3 py-1 text-warn">
                  Handler: {pub.players[seatOf(pub, res.handlerId)]?.name}
                </span>
                {res.lastShot && (
                  <span className={cx('rounded-full border px-3 py-1', res.lastShot.hit ? 'border-signal-red/50 bg-signal-red/10 text-signal-red' : 'border-ink-500/40 text-ink-300')}>
                    Last shot: {res.lastShot.targetId ? `${pub.players[seatOf(pub, res.lastShot.targetId)]?.name} — ${res.lastShot.hit ? 'HIT' : 'missed'}` : 'not taken'}
                  </span>
                )}
              </div>
              <div className={cx('relative mt-4 inline-flex items-center gap-2 rounded-full px-4 py-1.5 font-mono text-[11px] tracking-[0.2em]', won ? 'bg-ok/15 text-ok' : 'bg-signal-red/15 text-signal-red')}>
                {won ? 'MISSION ACCOMPLISHED' : 'YOU LOST'} · +{me?.points ?? 0} PTS
              </div>
            </div>

            <Panel className="p-6">
              <div className="label mb-4">What really happened</div>
              <ol className="relative space-y-3.5 border-l hairline pl-5">
                {res.timeline.map((l, i) => (
                  <li key={i} className="relative text-sm leading-relaxed text-ink-300">
                    <span className={cx('absolute -left-[25px] top-1.5 h-2 w-2 rounded-full', i === res.timeline.length - 1 ? 'bg-signal-red' : 'bg-ink-700')} />
                    {l}
                  </li>
                ))}
              </ol>
              <div className="mt-5 flex items-center gap-1.5 border-t hairline pt-4 text-xs text-ink-500">
                <Clock size={12} /> Game length {Math.floor(res.durationMs / 60000)}m {Math.round((res.durationMs % 60000) / 1000)}s
              </div>
            </Panel>
          </div>

          <div className="stagger space-y-4">
            <Panel strong className="overflow-hidden">
              <div className="panel-head">
                <span className="label flex items-center gap-2">
                  <Trophy size={12} className="text-warn" /> Scoreboard
                </span>
                <span className="font-mono text-[10px] text-ink-500">Round {pub.gameNumber}</span>
              </div>
              <ul className="p-2">
                {board.map((s, i) => (
                  <li key={s.id} className={cx('flex items-center gap-3 rounded-lg px-3 py-2.5', s.id === priv.you && 'bg-navy-700/45')}>
                    <span className={cx('w-5 font-display text-lg font-bold', i === 0 ? 'text-warn' : 'text-ink-700')}>{i + 1}</span>
                    <Avatar name={s.name} seat={seatOf(pub, s.id)} size={34} traitor={s.role === 'traitor'} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold">{s.name}</div>
                      <div className={cx('label', s.role === 'traitor' && 'text-signal-red')}>{s.role}</div>
                    </div>
                    <span className="font-mono text-xs text-ok">+{s.points}</span>
                    <span className="w-10 text-right font-display text-xl font-bold tabular-nums">{s.totalScore}</span>
                  </li>
                ))}
              </ul>
            </Panel>

            {isHost ? (
              <button className="btn btn-primary w-full py-4" onClick={() => (sfx('confirm'), send({ t: 'replay' }))}>
                <RotateCcw size={16} /> Play again — same crew
              </button>
            ) : (
              <div className="flex items-center justify-center gap-2 rounded-lg border hairline bg-navy-800/40 px-4 py-4 text-sm text-ink-300">
                <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-signal-blue" /> The host can start a rematch
              </div>
            )}
            <button className="btn btn-ghost w-full py-4" onClick={() => (sfx('click'), onStats())}>
              <BarChart3 size={16} /> Player statistics
            </button>
            <button className="btn btn-quiet w-full py-2 text-[11px]" onClick={() => (sfx('click'), send({ t: 'leave' }))}>
              <LogOut size={14} /> Leave room
            </button>
          </div>
        </div>
      )}
    </Screen>
  );
}

/* ================= 12. Player statistics ================= */
export function Stats({ pub, priv, onBack }: { pub: PublicState; priv: PrivateState; onBack: () => void }) {
  const res = pub.results!;
  const name = (id: string | null) => (id ? (pub.players.find((p) => p.id === id)?.name ?? '?') : '—');
  return (
    <Screen>
      <div className="enter mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <Eyebrow>Debrief dossier · Round {pub.gameNumber}</Eyebrow>
          <h1 className="headline mt-2 text-4xl sm:text-5xl">Player statistics</h1>
        </div>
        <button className="btn btn-ghost px-4 py-2.5 text-[11px]" onClick={() => (sfx('click'), onBack())}>
          <ArrowLeft size={14} /> Back to results
        </button>
      </div>
      <div className="stagger grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {res.stats.map((s) => (
          <StatCard key={s.id} s={s} seat={seatOf(pub, s.id)} you={s.id === priv.you} name={name} />
        ))}
      </div>
    </Screen>
  );
}

function StatCard({ s, seat, you, name }: { s: PlayerStat; seat: number; you: boolean; name: (id: string | null) => string }) {
  const traitor = s.role === 'traitor';
  return (
    <Panel red={traitor} strong className={cx('overflow-hidden', you && 'ring-1 ring-signal-blue/40')}>
      <div className="relative p-5">
        {traitor && <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-signal-red/[0.1] to-transparent" />}
        <div className="relative flex items-center gap-3">
          <Avatar name={s.name} seat={seat} size={46} traitor={traitor} />
          <div className="min-w-0 flex-1">
            <div className="truncate font-display text-lg font-semibold">
              {s.name} {you && <span className="text-xs font-normal text-ink-500">(you)</span>}
            </div>
            <div className={cx('label', traitor ? 'text-signal-red' : 'text-signal-blue')}>{s.role}</div>
          </div>
          <div className="text-right">
            <div className="font-display text-3xl font-bold tabular-nums">{s.totalScore}</div>
            <div className="font-mono text-[11px] text-ok">+{s.points} this game</div>
          </div>
        </div>
      </div>
      <div className="grid grid-cols-3 border-y hairline">
        <Metric label="Voted for" value={name(s.votedFor)} good={traitor ? undefined : s.correctVote} />
        <Metric label="Accusers" value={String(s.votesReceived)} />
        <Metric label="Record" value={`${s.wins}W ${s.games - s.wins}L`} />
      </div>
      <div className="space-y-3 p-5">
        {!!s.badges?.length && (
          <div className="flex flex-wrap gap-1.5">
            {s.badges.map((b) => (
              <span key={b} className={cx('rounded-full border px-2.5 py-0.5 text-[11px]', b.includes('lost') || b.includes('unmasked') ? 'border-signal-red/40 text-signal-red' : 'border-warn/40 text-warn')}>
                {b}
              </span>
            ))}
          </div>
        )}
        <div className="flex items-start gap-2 text-xs">
          {s.directiveDone ? <Check size={14} className="shrink-0 text-ok" /> : <X size={14} className="shrink-0 text-ink-500" />}
          <span className="text-ink-300">{s.directive}</span>
        </div>
        <ul className="space-y-1.5 text-[12.5px] leading-relaxed text-ink-300">
          {s.missionNotes.map((n, i) => (
            <li key={i}>— {n}</li>
          ))}
          {!traitor && <li>— Hunches flagged: {s.hunches.length ? s.hunches.join(', ') : 'none'}</li>}
        </ul>
      </div>
    </Panel>
  );
}

function Metric({ label, value, good }: { label: string; value: string; good?: boolean }) {
  return (
    <div className="border-r hairline px-3 py-3 text-center last:border-r-0">
      <div className="label text-[9px]">{label}</div>
      <div className={cx('mt-1 truncate text-sm font-semibold', good === true && 'text-ok', good === false && 'text-signal-red')}>{value}</div>
    </div>
  );
}
