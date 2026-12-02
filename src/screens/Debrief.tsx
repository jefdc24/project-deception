import { useEffect, useState } from 'react';
import { Check, CircleCheck, CircleX, Flag, Gavel, PenTool } from 'lucide-react';
import type { PrivateState, PublicState } from '../../shared/types';
import { send } from '../net';
import { sfx } from '../audio';
import { Avatar, Eyebrow, Panel, PlayerStrip, Screen, cx } from '../ui';

export function Debrief({ pub, priv }: { pub: PublicState; priv: PrivateState }) {
  const r = pub.reports[pub.reports.length - 1];
  const d = priv.debrief;
  const [sel, setSel] = useState<string | null>(null);
  const [bid, setBid] = useState(0);
  const auction = pub.missionIndex === 0;
  const myScore = pub.players.find((p) => p.id === priv.you)?.score ?? 0;
  const lock = (target: string | null) => {
    sfx('confirm');
    send({ t: 'debrief', target, ...(auction ? { bid } : {}) });
  };
  useEffect(() => {
    const t = setTimeout(() => sfx(r?.success ? 'victory' : 'defeat'), 350);
    return () => clearTimeout(t);
  }, [r?.index, r?.success]);
  if (!r || !d) return null;
  const forge = d.mode === 'forge';
  const targets = pub.players.filter((p) => forge || p.id !== priv.you);
  const good = r.success;

  return (
    <Screen>
      <div className="grid grid-cols-1 gap-6 2xl:grid-cols-[1.1fr_0.9fr] [&>*]:min-w-0">
        <div className="stagger space-y-5">
          <div className={cx('glass-strong corner relative overflow-hidden rounded-2xl p-5 text-center sm:p-8', !good && 'corner-red')}>
            <div className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(500px 220px at 50% 0%, ${good ? 'rgba(62,207,142,0.16)' : 'rgba(229,72,77,0.18)'}, transparent 70%)` }} />
            <Eyebrow className="relative justify-center">
              Debrief · Mission {r.index + 1} · {r.title}
            </Eyebrow>
            <div className="relative mt-6 flex justify-center">
              <div
                className={cx(
                  'stamp max-w-full rounded-lg border-[3px] px-4 py-2.5 font-display text-[26px] font-bold tracking-[0.12em] sm:px-7 sm:py-3 sm:text-5xl sm:tracking-[0.2em]',
                  good ? 'border-ok text-ok' : 'border-signal-red text-signal-red',
                )}
                style={{ textShadow: `0 0 30px ${good ? '#3ecf8e' : '#e5484d'}88` }}
              >
                {good ? 'SUCCESS' : 'COMPROMISED'}
              </div>
            </div>
            <p className="relative mx-auto mt-6 max-w-md text-[15px] leading-relaxed text-ink-100">{r.headline}</p>
            <p className="relative mt-2 text-xs text-ink-500">
              {good
                ? 'Genuine intercept recovered — it unlocks in the investigation.'
                : 'Intel channel breached — something may have been planted. HQ ran a counter-intel sweep: a genuine shortlist unlocks in the investigation.'}
            </p>
          </div>

          <Panel className="p-5">
            <div className="label mb-3">Mission log</div>
            <ul className="space-y-2 text-[13px] text-ink-300">
              {r.facts.map((f, i) => (
                <li key={i} className="flex gap-2.5">
                  {good ? <CircleCheck size={14} className="mt-0.5 shrink-0 text-ink-700" /> : <CircleX size={14} className="mt-0.5 shrink-0 text-ink-700" />}
                  {f}
                </li>
              ))}
            </ul>
          </Panel>
        </div>

        <div className="stagger space-y-4">
          <div className={cx('relative overflow-hidden rounded-2xl border p-6', forge ? 'border-signal-red/40 bg-gradient-to-b from-signal-red/[0.1] to-transparent' : 'glass hairline')}>
            <div className={cx('label mb-2 flex items-center gap-2', forge ? 'text-signal-red' : 'text-ink-300')}>
              {forge ? <PenTool size={13} /> : <Flag size={13} />}
              {forge ? 'Traitor channel · forge intel' : 'Private hunch · only you see this'}
            </div>
            <p className="mb-5 text-sm leading-relaxed text-ink-300">
              {forge
                ? 'Plant a fake intercept. Choose who it will claim is “verified loyal”. It will look exactly like real intel.'
                : 'Quietly flag who you suspect. Nobody sees this — it only counts toward your secret directive.'}
            </p>
            {d.locked ? (
              <div className="flex items-center gap-3 rounded-lg border hairline bg-navy-800/50 px-4 py-3.5 text-sm text-ink-100">
                <Check size={16} className="text-ok" />
                {d.picked ? (
                  <>
                    Locked: <b>{pub.players.find((p) => p.id === d.picked)?.name}</b>
                  </>
                ) : (
                  'Locked: no suspect'
                )}
                {auction && <span className="ml-auto text-xs text-warn">Bid: {priv.bid ? `${priv.bid} pt` : 'pass'}</span>}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 2xl:grid-cols-2">
                  {targets.map((p) => (
                    <button key={p.id} className={cx('choice flex items-center gap-2.5 py-2.5', forge && 'choice-red')} data-on={sel === p.id} onClick={() => (sfx('click'), setSel(p.id))}>
                      <Avatar name={p.name} seat={pub.players.indexOf(p)} size={28} />
                      <span className="truncate text-sm">{p.id === priv.you ? `${p.name} (you)` : p.name}</span>
                    </button>
                  ))}
                </div>
                {auction && (
                  <div className="mt-5 rounded-lg border border-warn/30 bg-warn/[0.06] p-4">
                    <div className="label mb-1 flex items-center gap-2 text-warn">
                      <Gavel size={12} /> Intel auction · secret bid
                    </div>
                    <p className="mb-3 text-xs leading-relaxed text-ink-300">
                      Highest bid buys a private, genuine tip — and pays from their score. Everyone will see who won. If the traitor wins, they get nothing… and can claim anything.
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {[0, 1, 2].map((b) => (
                        <button key={b} className="choice py-2 text-center text-sm font-semibold" data-on={bid === b} onClick={() => (sfx('click'), setBid(b))}>
                          {b === 0 ? 'Pass' : `${b} pt${b > 1 ? 's' : ''}`}
                        </button>
                      ))}
                    </div>
                    <div className="mt-2 text-[11px] text-ink-500">Your score: {myScore} pts (can go negative)</div>
                  </div>
                )}
                <div className="mt-4 flex gap-2.5">
                  {!forge && (
                    <button className="btn btn-ghost flex-1 py-3 text-[11px]" onClick={() => lock(null)}>
                      No hunch
                    </button>
                  )}
                  <button
                    className={cx('btn flex-1 py-3 text-[11px]', forge ? 'btn-danger' : 'btn-primary')}
                    disabled={!sel}
                    onClick={() => lock(sel)}
                  >
                    {forge ? 'Plant forgery' : 'Flag suspect'}
                  </button>
                </div>
              </>
            )}
          </div>
          <PlayerStrip pub={pub} you={priv.you} />
        </div>
      </div>
    </Screen>
  );
}
