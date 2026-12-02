import { useEffect, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  Ban,
  Check,
  Crown,
  Delete,
  Eye,
  EyeOff,
  Lock,
  MicOff,
  Minus,
  Plus,
  Radio,
  ScanEye,
  Send,
  ShieldAlert,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import type {
  AllocationPriv,
  AllocationPub,
  DeductionPriv,
  DeductionPub,
  MissionAction,
  ObservationPriv,
  ObservationPub,
  OperationPriv,
  OperationPub,
  PrivateState,
  PublicMission,
  PublicState,
  RelayPriv,
  RelayPub,
} from '../../shared/types';
import { send } from '../net';
import { ModifierBanner } from './Briefing';
import { sfx } from '../audio';
import {
  Avatar,
  CIPHER,
  ENGINE_ICON,
  ENGINE_LABEL,
  Eyebrow,
  GLYPH_NAMES,
  Waiting,
  Glyph,
  Panel,
  PlayerName,
  PlayerStrip,
  Screen,
  cx,
  fmtTime,
  seatOf,
  useCountdown,
} from '../ui';

const act = (action: MissionAction) => {
  sfx('confirm');
  send({ t: 'mission', action });
};

export function Mission({ pub, priv }: { pub: PublicState; priv: PrivateState }) {
  const m = pub.mission!;
  const v = m.view;
  const mp = priv.mission;
  return (
    <Screen>
      <MissionHeader m={m} />
      {m.silentUntil && <SilenceBanner until={m.silentUntil} />}
      {m.modifier && m.modifier.id !== 'silence' && (
        <div className="mb-5 max-w-3xl">
          <ModifierBanner m={m} compact />
        </div>
      )}
      <div className="mx-auto max-w-3xl lg:mx-0">
      {v && mp && v.engine === 'deduction' && mp.engine === 'deduction' && <Deduction pub={pub} v={v} p={mp} />}
      {v && mp && v.engine === 'operation' && mp.engine === 'operation' && <Operation pub={pub} v={v} p={mp} you={priv.you} />}
      {v && mp && v.engine === 'observation' && mp.engine === 'observation' && <Observation v={v} p={mp} />}
      {v && mp && v.engine === 'allocation' && mp.engine === 'allocation' && <Allocation v={v} p={mp} />}
      {v && mp && v.engine === 'relay' && mp.engine === 'relay' && <Relay pub={pub} v={v} p={mp} you={priv.you} />}
      </div>
      <div className="mt-6">
        <PlayerStrip pub={pub} you={priv.you} />
      </div>
    </Screen>
  );
}

/* ---------------- shared pieces ---------------- */
function MissionHeader({ m }: { m: PublicMission }) {
  const Icon = ENGINE_ICON[m.engine];
  return (
    <div className="enter mb-6 flex items-center gap-4 border-b hairline pb-5">
      <div className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-signal-blue/30 bg-signal-blue/10 text-signal-blue">
        <Icon size={24} strokeWidth={1.5} />
        <span className="absolute -right-1 -top-1 flex h-3 w-3">
          <span className="ring-pulse absolute inset-0 rounded-full bg-signal-red" />
          <span className="relative h-3 w-3 rounded-full border-2 border-abyss bg-signal-red" />
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <Eyebrow>
          <span className="text-signal-red">● Live</span>
          <span className="text-signal-blue">Mission {m.index + 1}</span>
          <span className="hidden sm:inline">{m.codename}</span>
        </Eyebrow>
        <h1 className="headline mt-1.5 truncate text-2xl sm:text-3xl">{m.title}</h1>
      </div>
      <span className="hidden rounded-full border hairline bg-navy-800/60 px-3 py-1 text-xs text-ink-300 md:inline">{ENGINE_LABEL[m.engine]}</span>
    </div>
  );
}

function SilenceBanner({ until }: { until: number }) {
  const ms = useCountdown(until);
  if (ms <= 0) return null;
  return (
    <div className="enter mb-5 flex items-center justify-between gap-3 rounded-xl border border-warn/40 bg-warn/[0.08] px-5 py-4">
      <div className="flex items-center gap-3">
        <MicOff size={20} className="text-warn" />
        <div>
          <div className="display font-bold text-warn">Radio silence</div>
          <div className="text-xs text-ink-300">No talking yet. Read your intel and think.</div>
        </div>
      </div>
      <span className="font-mono text-2xl font-bold tabular-nums text-warn">{fmtTime(ms)}</span>
    </div>
  );
}

function EyesOnly({ children, red, title }: { children: ReactNode; red?: boolean; title?: string }) {
  const [hidden, setHidden] = useState(false);
  return (
    <div className={cx('relative overflow-hidden rounded-xl border p-4', red ? 'border-signal-red/35 bg-signal-red/[0.06]' : 'border-signal-blue/30 bg-signal-blue/[0.05]')}>
      <div className="mb-2 flex items-center justify-between">
        <span className={cx('label', red ? 'text-signal-red' : 'text-signal-blue')}>{title ?? 'Eyes only · your private intel'}</span>
        <button className="text-ink-500 hover:text-ink-100" onClick={() => setHidden(!hidden)} aria-label={hidden ? 'Show intel' : 'Hide intel'}>
          {hidden ? <Eye size={14} /> : <EyeOff size={14} />}
        </button>
      </div>
      <div className={cx('transition', hidden && 'select-none blur-md')}>{children}</div>
    </div>
  );
}

function StageClock({ endsAt, label }: { endsAt: number; label: string }) {
  const ms = useCountdown(endsAt);
  return (
    <div className="flex items-center justify-between rounded-lg border hairline bg-navy-800/60 px-3 py-2">
      <span className="label text-ink-300">{label}</span>
      <span className={cx('font-mono text-sm font-bold', ms < 6000 ? 'text-signal-red' : 'text-ink-100')}>{fmtTime(ms)}</span>
    </div>
  );
}

/* ---------------- DEDUCTION ---------------- */
function Deduction({ pub, v, p }: { pub: PublicState; v: DeductionPub; p: DeductionPriv }) {
  const [sel, setSel] = useState<string | null>(null);
  const locked = p.myVote;
  const answer = v.options.find((o) => o.id === p.answer);
  return (
    <div className="stagger space-y-4">
      {answer ? (
        <EyesOnly red title="Traitor channel">
          <div className="text-sm text-ink-300">
            The correct answer is <span className="font-bold text-signal-red">{answer.label}</span>. Steer them elsewhere.
          </div>
          <div className="mt-2 rounded-md bg-black/30 p-2.5 font-mono text-[12px] leading-relaxed text-ink-300">
            Suggested cover story: “{p.cover}”
          </div>
        </EyesOnly>
      ) : (
        <EyesOnly>
          <ul className="space-y-1.5">
            {p.clues.map((c) => (
              <li key={c} className="flex gap-2 font-mono text-[13px] text-ink-100">
                <span className="text-signal-blue">›</span>
                {c}
              </li>
            ))}
          </ul>
          <div className="mt-2 text-xs text-ink-500">Share your intel out loud. Every agent’s intel is genuine.</div>
        </EyesOnly>
      )}

      <Panel className="p-4">
        <div className="display mb-3 text-base font-semibold">{v.prompt}</div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {v.options.map((o) => (
            <button
              key={o.id}
              className="choice flex items-center gap-3 py-4"
              data-on={(locked ?? sel) === o.id}
              disabled={!!locked}
              onClick={() => {
                sfx('click');
                setSel(o.id);
              }}
            >
              <span className="h-6 w-1.5 shrink-0 rounded-full" style={{ background: o.tone, boxShadow: `0 0 10px ${o.tone}88` }} />
              <span className="text-sm font-medium">{o.label}</span>
            </button>
          ))}
        </div>
      </Panel>

      {locked ? (
        <Waiting>
          Vote locked: <span className="font-semibold text-ink-100">{v.options.find((o) => o.id === locked)?.label}</span> ·{' '}
          {pub.players.filter((x) => x.done).length}/{pub.players.length} locked
        </Waiting>
      ) : (
        <button className="btn btn-primary w-full py-4" disabled={!sel} onClick={() => sel && act({ vote: sel })}>
          <Lock size={15} /> Lock vote
        </button>
      )}
    </div>
  );
}

/* ---------------- OPERATION ---------------- */
function Operation({ pub, v, p, you }: { pub: PublicState; v: OperationPub; p: OperationPriv; you: string }) {
  const [team, setTeam] = useState<string[]>([]);
  const leader = v.leaderId === you;
  useEffect(() => setTeam([]), [v.attempt]);
  const stages = v.variant === 'inspect' ? ['pick', 'approve', 'execute', 'inspect'] : ['pick', 'approve', 'execute'];
  const shown = stages.filter((s) => s !== 'approve' || !v.autoApproved || v.approvals);
  const idx = shown.indexOf(v.stage);
  const onTeam = v.team.includes(you);

  return (
    <div className="stagger space-y-4">
      <div className="flex gap-1.5">
        {shown.map((s, i) => (
          <div key={s} className="flex-1">
            <div className={cx('h-1 rounded-full', i < idx ? 'bg-signal-blue' : i === idx ? 'bg-signal-blue/70 pulse-dot' : 'bg-ink-700/60')} />
            <div className={cx('label mt-1.5 text-center', i === idx && 'text-ink-100')}>{s === 'pick' ? 'Assemble' : s === 'approve' ? 'Approve' : s === 'execute' ? 'Execute' : 'Inspect'}</div>
          </div>
        ))}
      </div>

      {v.stage !== 'done' && <StageClock endsAt={v.stageEndsAt} label={v.attempt > 1 ? `Attempt 2 · auto-approved` : 'Stage timer'} />}

      <Panel className="flex items-center gap-3 p-4">
        <Avatar name={pub.players[seatOf(pub, v.leaderId)]?.name ?? '?'} seat={seatOf(pub, v.leaderId)} size={44} />
        <div className="min-w-0 flex-1">
          <div className="label flex items-center gap-1.5">
            <Crown size={11} className="text-warn" /> Team leader
          </div>
          <div className="display text-lg font-semibold">
            {leader ? 'You' : <PlayerName pub={pub} id={v.leaderId} />}
          </div>
        </div>
        <div className="text-right">
          <div className="font-display text-2xl font-bold">{v.teamSize}</div>
          <div className="label">operatives</div>
        </div>
      </Panel>

      {v.approvals && (
        <div className="flex flex-wrap gap-1.5">
          {v.approvals.map((a) => (
            <span key={a.id} className={cx('flex items-center gap-1 rounded-full px-2.5 py-1 text-xs', a.approve ? 'bg-ok/10 text-ok' : 'bg-signal-red/10 text-signal-red')}>
              {a.approve ? <ThumbsUp size={11} /> : <ThumbsDown size={11} />} {pub.players.find((x) => x.id === a.id)?.name}
            </span>
          ))}
        </div>
      )}

      {v.stage === 'pick' &&
        (leader ? (
          <>
            <div className="text-sm text-ink-300">
              Choose <b className="text-ink-100">{v.teamSize}</b> operatives{v.teamSize === pub.players.length - 1 ? ' — the one you leave out stays behind' : ''}. You may include yourself.
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {pub.players.map((pl, i) => {
                const on = team.includes(pl.id);
                return (
                  <button
                    key={pl.id}
                    className="choice flex items-center gap-2"
                    data-on={on}
                    onClick={() => {
                      sfx('click');
                      setTeam(on ? team.filter((x) => x !== pl.id) : team.length < v.teamSize ? [...team, pl.id] : team);
                    }}
                  >
                    <Avatar name={pl.name} seat={i} size={28} />
                    <span className="truncate text-sm">{pl.id === you ? `${pl.name} (you)` : pl.name}</span>
                  </button>
                );
              })}
            </div>
            <button className="btn btn-primary w-full py-4" disabled={team.length !== v.teamSize} onClick={() => act({ pick: team })}>
              Propose team ({team.length}/{v.teamSize})
            </button>
          </>
        ) : (
          <Waiting>
            <PlayerName pub={pub} id={v.leaderId} /> is assembling a team of {v.teamSize}. Lobby them!
          </Waiting>
        ))}

      {v.stage !== 'pick' && v.team.length > 0 && (
        <Panel className="p-4">
          <div className="label mb-2">Proposed team</div>
          <div className="flex flex-wrap gap-2">
            {v.team.map((id) => (
              <span key={id} className="flex items-center gap-2 rounded-lg border hairline bg-navy-800/70 py-1 pl-1 pr-3 text-sm">
                <Avatar name={pub.players[seatOf(pub, id)]?.name ?? '?'} seat={seatOf(pub, id)} size={24} />
                {id === you ? 'You' : pub.players[seatOf(pub, id)]?.name}
              </span>
            ))}
          </div>
        </Panel>
      )}

      {v.stage === 'approve' &&
        (p.myApproval === undefined ? (
          <div className="grid grid-cols-2 gap-3">
            <button className="btn btn-ghost py-4 text-signal-red" onClick={() => act({ approve: false })}>
              <ThumbsDown size={16} /> Reject
            </button>
            <button className="btn btn-primary py-4" onClick={() => act({ approve: true })}>
              <ThumbsUp size={16} /> Approve
            </button>
          </div>
        ) : (
          <Waiting>You voted {p.myApproval ? 'APPROVE' : 'REJECT'} · votes are revealed together</Waiting>
        ))}

      {v.stage === 'execute' &&
        (onTeam ? (
          p.myCard ? (
            <Waiting>Card played. Awaiting the rest of the team…</Waiting>
          ) : (
            <EyesOnly red={p.canSabotage} title="Eyes only · play your card">
              <div className="grid grid-cols-2 gap-3">
                <button className="flex flex-col items-center gap-2 rounded-xl border border-signal-blue/40 bg-signal-blue/10 p-6 transition hover:-translate-y-0.5 hover:bg-signal-blue/20 hover:shadow-[0_14px_40px_-16px_rgba(62,139,255,0.8)]" onClick={() => act({ card: 'secure' })}>
                  <ShieldCheck size={32} className="text-signal-blue" />
                  <span className="display text-sm font-bold">Secure</span>
                </button>
                <button
                  className="flex flex-col items-center gap-2 rounded-xl border border-signal-red/40 bg-signal-red/10 p-6 transition enabled:hover:-translate-y-0.5 enabled:hover:bg-signal-red/20 enabled:hover:shadow-[0_14px_40px_-16px_rgba(229,72,77,0.8)] disabled:opacity-30"
                  disabled={!p.canSabotage}
                  onClick={() => act({ card: 'sabotage' })}
                >
                  {p.canSabotage ? <ShieldAlert size={32} className="text-signal-red" /> : <Ban size={32} className="text-ink-500" />}
                  <span className="display text-sm font-bold">Sabotage</span>
                </button>
              </div>
              {!p.canSabotage && <div className="mt-2 text-center text-xs text-ink-500">Agents can only play SECURE.</div>}
            </EyesOnly>
          )
        ) : (
          <Waiting>The team is in the field. Watch their faces…</Waiting>
        ))}

      {v.stage === 'inspect' &&
        (leader ? (
          <EyesOnly title="Eyes only · inspect one teammate">
            <div className="grid grid-cols-2 gap-2">
              {v.team
                .filter((id) => id !== you)
                .map((id) => (
                  <button key={id} className="choice flex items-center gap-2" onClick={() => act({ inspect: id })}>
                    <ScanEye size={16} className="text-signal-blue" />
                    <span className="text-sm">{pub.players[seatOf(pub, id)]?.name}</span>
                  </button>
                ))}
            </div>
          </EyesOnly>
        ) : (
          <Waiting>
            <PlayerName pub={pub} id={v.leaderId} /> is reviewing security footage of one teammate.
          </Waiting>
        ))}
    </div>
  );
}

/* ---------------- OBSERVATION ---------------- */
function Observation({ v, p }: { v: ObservationPub; p: ObservationPriv }) {
  const [n, setN] = useState(0);
  const ms = useCountdown(v.stage === 'memorize' ? v.stageEndsAt : null);
  const targetName = `${v.target.color} ${GLYPH_NAMES[v.glyphSet][v.target.glyph]}s`;
  return (
    <div className="stagger space-y-4">
      <Panel className="flex items-center gap-3 p-4">
        <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-navy-700/80">
          <Glyph set={v.glyphSet} cell={v.target} size={28} />
        </div>
        <div className="flex-1">
          <div className="label">Count every</div>
          <div className="display text-lg font-bold" style={{ color: v.target.color === 'red' ? '#e5484d' : '#3e8bff' }}>
            {targetName}
          </div>
        </div>
        <div className="text-right">
          <div className="label">Your feed</div>
          <div className="font-display font-semibold">Sector {p.sectorName}</div>
        </div>
      </Panel>

      {v.stage === 'memorize' ? (
        <div className="relative mx-auto max-w-lg overflow-hidden rounded-xl border border-signal-blue/30 bg-black/40 p-3 shadow-[0_0_60px_-20px_rgba(62,139,255,0.5)]">
          <div className="mb-2 flex items-center justify-between">
            <span className="label flex items-center gap-1.5 text-signal-red">
              <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-signal-red" /> Live feed
            </span>
            <span className={cx('font-mono text-sm font-bold', ms < 3000 ? 'text-signal-red' : 'text-ink-100')}>{fmtTime(ms)}</span>
          </div>
          <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${v.gridSize}, minmax(0, 1fr))` }}>
            {(p.sector ?? []).map((c, i) => (
              <div key={i} className="flex aspect-square items-center justify-center rounded-md bg-navy-800/80">
                <Glyph set={v.glyphSet} cell={c} size={v.gridSize > 4 ? 20 : 26} />
              </div>
            ))}
          </div>
          <div className="scanbar pointer-events-none" />
        </div>
      ) : (
        <>
          <div className="flex h-24 items-center justify-center rounded-xl border border-dashed border-ink-700 px-4 text-center font-mono text-xs tracking-[0.25em] text-ink-500">
            FEED TERMINATED · POOL YOUR COUNTS
          </div>
          {p.trueTotal !== undefined && (
            <EyesOnly red title="Traitor channel">
              <div className="text-sm text-ink-300">
                The true total is <b className="text-signal-red">{p.trueTotal}</b>. Misreport your sector to throw them off.
              </div>
            </EyesOnly>
          )}
          <Panel className="p-5">
            <div className="display mb-4 text-center text-sm font-semibold">{v.question}</div>
            {p.myAnswer !== undefined ? (
              <Waiting>Answer locked: {p.myAnswer}</Waiting>
            ) : (
              <>
                <div className="flex items-center justify-center gap-5">
                  <button className="btn btn-ghost h-14 w-14 p-0" onClick={() => (sfx('click'), setN(Math.max(0, n - 1)))} aria-label="Decrease">
                    <Minus size={20} />
                  </button>
                  <div className="w-24 text-center font-display text-6xl font-bold tabular-nums">{n}</div>
                  <button className="btn btn-ghost h-14 w-14 p-0" onClick={() => (sfx('click'), setN(Math.min(99, n + 1)))} aria-label="Increase">
                    <Plus size={20} />
                  </button>
                </div>
                <button className="btn btn-primary mt-5 w-full py-4" onClick={() => act({ answer: n })}>
                  <Lock size={15} /> Lock answer
                </button>
              </>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}

/* ---------------- ALLOCATION ---------------- */
function Allocation({ v, p }: { v: AllocationPub; p: AllocationPriv }) {
  const [n, setN] = useState<number | null>(null);
  const traitorish = p.objective.startsWith('Make the pool');
  return (
    <div className="stagger space-y-4">
      <Panel className="grid grid-cols-2 divide-x divide-ink-700/40 p-0">
        <div className="p-4 text-center">
          <div className="label">Pool target</div>
          <div className="font-display text-4xl font-bold">{v.target}</div>
          <div className="text-xs text-ink-500">{v.resource}</div>
        </div>
        <div className="p-4 text-center">
          <div className="label">Your reserve</div>
          <div className="mt-2 flex justify-center gap-1.5">
            {[0, 1, 2].map((i) => (
              <div key={i} className={cx('h-8 w-5 rounded-sm border', n !== null && i < n ? 'border-signal-blue bg-signal-blue/40' : 'border-ink-700 bg-navy-700/60')} />
            ))}
          </div>
          <div className="mt-1 text-xs text-ink-500">3 {v.resource}</div>
        </div>
      </Panel>
      <EyesOnly red={traitorish} title={traitorish ? 'Traitor channel' : 'Eyes only · personal directive'}>
        <div className="text-sm text-ink-100">{p.objective}</div>
      </EyesOnly>
      {p.myCommit !== undefined ? (
        <Waiting>You committed {p.myCommit}. Only the total will be published.</Waiting>
      ) : (
        <>
          <div className="label">Commit to the pool (secret)</div>
          <div className="grid grid-cols-4 gap-2">
            {[0, 1, 2, 3].map((x) => (
              <button key={x} className="choice py-5 text-center font-display text-2xl font-bold" data-on={n === x} onClick={() => (sfx('click'), setN(x))}>
                {x}
              </button>
            ))}
          </div>
          <button className="btn btn-primary w-full py-4" disabled={n === null} onClick={() => n !== null && act({ commit: n })}>
            <Lock size={15} /> Commit {n ?? ''} {v.resource}
          </button>
        </>
      )}
    </div>
  );
}

/* ---------------- RELAY ---------------- */
function Seq({ s, len, dim }: { s: (number | undefined)[]; len: number; dim?: boolean }) {
  return (
    <div className="flex justify-center gap-2">
      {Array.from({ length: len }, (_, i) => (
        <div
          key={i}
          className={cx(
            'flex h-14 w-12 items-center justify-center rounded-lg border font-display text-2xl font-bold',
            s[i] === undefined ? 'border-dashed border-ink-700 text-ink-700' : dim ? 'hairline bg-navy-800/60 text-ink-300' : 'border-signal-blue/50 bg-signal-blue/10 text-ink-100',
          )}
        >
          {s[i] === undefined ? '·' : CIPHER[s[i]!]}
        </div>
      ))}
    </div>
  );
}

function Relay({ pub, v, p, you }: { pub: PublicState; v: RelayPub; p: RelayPriv; you: string }) {
  const [out, setOut] = useState<number[]>([]);
  const myTurn = v.order[v.step] === you;
  const ms = useCountdown(v.step < v.order.length ? v.stepEndsAt : null);
  return (
    <div className="stagger space-y-4">
      <div className="no-scrollbar flex items-center gap-1 overflow-x-auto pb-1">
        {v.order.map((id, i) => (
          <div key={id} className="flex items-center gap-1">
            <div className={cx('flex flex-col items-center gap-1 rounded-lg px-1.5 py-1.5', i === v.step && 'bg-signal-blue/15 ring-1 ring-signal-blue/50', i < v.step && 'opacity-50')}>
              <Avatar name={pub.players[seatOf(pub, id)]?.name ?? '?'} seat={seatOf(pub, id)} size={30} />
              <span className="max-w-[56px] truncate text-[10px]">{id === you ? 'You' : pub.players[seatOf(pub, id)]?.name}</span>
            </div>
            {i < v.order.length - 1 && <ArrowRight size={12} className="shrink-0 text-ink-700" />}
          </div>
        ))}
        <ArrowRight size={12} className="shrink-0 text-ink-700" />
        <div className="flex flex-col items-center gap-1 px-1.5">
          <div className="flex h-[30px] w-[30px] items-center justify-center rounded-md border border-signal-red/50 text-signal-red">
            <Radio size={14} />
          </div>
          <span className="text-[10px] text-signal-red">HQ</span>
        </div>
      </div>

      <EyesOnly title={`Eyes only · link ${p.position + 1} rule`}>
        <div className="text-sm font-medium text-ink-100">{p.rule}</div>
        <div className="mt-1 text-xs text-ink-500">Key order: {CIPHER.join(' → ')} → Δ</div>
      </EyesOnly>

      {myTurn && p.incoming ? (
        <Panel className="space-y-4 p-4">
          <div className="flex items-center justify-between">
            <span className="label text-signal-blue">Incoming transmission</span>
            <span className={cx('font-mono text-sm font-bold', ms < 6000 ? 'text-signal-red' : 'text-ink-100')}>{fmtTime(ms)}</span>
          </div>
          <Seq s={p.incoming} len={v.length} dim />
          <div className="label text-center">Apply your rule · compose outgoing</div>
          <Seq s={out} len={v.length} />
          <div className="grid grid-cols-6 gap-1.5">
            {CIPHER.map((c, i) => (
              <button
                key={c}
                className="choice py-3 text-center font-display text-xl font-bold"
                disabled={out.length >= v.length}
                onClick={() => (sfx('click'), setOut([...out, i]))}
              >
                {c}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-2">
            <button className="btn btn-ghost px-2 py-3 text-[11px]" onClick={() => setOut(p.incoming!.slice())}>
              Copy in
            </button>
            <button className="btn btn-ghost px-2 py-3 text-[11px]" onClick={() => setOut(out.slice(0, -1))} disabled={!out.length}>
              <Delete size={14} /> Undo
            </button>
            <button className="btn btn-primary px-2 py-3 text-[11px]" disabled={out.length !== v.length} onClick={() => act({ send: out })}>
              <Send size={14} /> Send
            </button>
          </div>
        </Panel>
      ) : p.sent ? (
        <Panel className="space-y-3 p-4">
          <div className="label flex items-center gap-1.5 text-ok">
            <Check size={12} /> Transmitted
          </div>
          <Seq s={p.sent} len={v.length} dim />
          <Waiting>{v.step < v.order.length ? <>Code is with <PlayerName pub={pub} id={v.order[v.step]} /></> : 'Code delivered to HQ'}</Waiting>
        </Panel>
      ) : (
        <Waiting>
          Awaiting transmission from <PlayerName pub={pub} id={v.order[v.step]} /> · {fmtTime(ms)}
        </Waiting>
      )}
    </div>
  );
}
