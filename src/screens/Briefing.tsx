import { useEffect } from 'react';
import { AlertTriangle, Check, ChevronRight, FileLock2, Flame, MicOff, Timer, UserCheck, Video } from 'lucide-react';
import type { PrivateState, PublicMission, PublicState } from '../../shared/types';
import { send } from '../net';
import { sfx } from '../audio';
import { ENGINE_ICON, ENGINE_LABEL, Panel, PlayerStrip, ScrambleText, Screen, cx } from '../ui';

/** The signature mission dossier card — used on the briefing and (compact) during the mission. */
export function MissionCard({ m, compact }: { m: PublicMission; compact?: boolean }) {
  const Icon = ENGINE_ICON[m.engine];
  return (
    <div className={cx('glass-strong corner relative overflow-hidden rounded-2xl', compact ? 'p-5' : 'p-7 sm:p-9')}>
      {/* art */}
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        <div className="absolute -right-24 -top-24 h-80 w-80 rounded-full bg-signal-blue/10 blur-3xl" />
        <div
          className="absolute inset-0 opacity-60"
          style={{
            backgroundImage: 'linear-gradient(rgb(120 140 190 / 0.05) 1px, transparent 1px), linear-gradient(90deg, rgb(120 140 190 / 0.05) 1px, transparent 1px)',
            backgroundSize: '28px 28px',
            maskImage: 'linear-gradient(120deg, transparent 35%, black 100%)',
          }}
        />
        <Icon className={cx('absolute text-signal-blue/[0.07]', compact ? '-bottom-6 -right-4 h-32 w-32' : '-bottom-10 -right-6 h-64 w-64')} strokeWidth={0.8} />
        {!compact && (
          <div className="absolute right-7 top-7 hidden rotate-[-8deg] sm:block rounded border-2 border-signal-red/50 px-3 py-1 font-display text-xs font-bold tracking-[0.3em] text-signal-red/70">
            CLASSIFIED
          </div>
        )}
      </div>

      <div className="relative">
        <div className="flex items-center gap-3">
          <span className={cx('outline-num font-display font-bold leading-none', compact ? 'text-4xl' : 'text-7xl')}>0{m.index + 1}</span>
          <div>
            <div className="font-mono text-[11px] tracking-[0.3em] text-signal-red">
              <ScrambleText text={m.codename} duration={800} />
            </div>
            <div className="label mt-1">
              Mission {m.index + 1} of 2 · {m.category}
            </div>
          </div>
        </div>
        <h2 className={cx('headline mt-5', compact ? 'text-2xl' : 'text-4xl sm:text-5xl')}>{m.title}</h2>
        {!compact && <p className="mt-4 max-w-xl text-[17px] leading-relaxed text-ink-300">{m.brief}</p>}
        <div className={cx('flex flex-wrap gap-2', compact ? 'mt-3' : 'mt-6')}>
          <span className="flex items-center gap-1.5 rounded-full border border-signal-blue/30 bg-signal-blue/10 px-3 py-1 text-xs text-signal-blue">
            <Icon size={13} /> {ENGINE_LABEL[m.engine]}
          </span>
          <span className="rounded-full border hairline bg-navy-800/60 px-3 py-1 text-xs text-ink-300">{m.category}</span>
        </div>
      </div>
    </div>
  );
}

const MOD_ICON = { rush: Timer, classified: FileLock2, bodycam: Video, highstakes: Flame, silence: MicOff, insider: UserCheck } as const;

/** Announces this mission's random twist. */
export function ModifierBanner({ m, compact }: { m: PublicMission; compact?: boolean }) {
  const mod = m.modifier!;
  const Icon = MOD_ICON[mod.id];
  const tone = mod.favours === 'agents' ? 'text-signal-blue border-signal-blue/35 from-signal-blue/[0.1]' : mod.favours === 'traitor' ? 'text-signal-red border-signal-red/35 from-signal-red/[0.1]' : 'text-warn border-warn/35 from-warn/[0.1]';
  return (
    <div className={cx('flex items-center gap-4 rounded-xl border bg-gradient-to-r to-transparent', compact ? 'p-3' : 'p-5', tone)}>
      <span className={cx('flex shrink-0 items-center justify-center rounded-lg',compact ? 'h-9 w-9' : 'h-12 w-12')} style={{ background: 'color-mix(in srgb, currentColor 12%, transparent)' }}>
        <Icon size={compact ? 16 : 22} />
      </span>
      <div className="min-w-0">
        <div className="label text-current">Mission twist · {mod.favours === 'neutral' ? 'wildcard' : `favours the ${mod.favours}`}</div>
        <div className={cx('display font-bold text-ink-100', compact ? 'text-sm' : 'text-lg')}>{mod.name}</div>
        {!compact && <p className="mt-0.5 text-sm text-ink-300">{mod.text}</p>}
      </div>
    </div>
  );
}

export function Briefing({ pub, priv }: { pub: PublicState; priv: PrivateState }) {
  const m = pub.mission!;
  const acked = pub.players.find((p) => p.id === priv.you)?.done;
  const ready = pub.players.filter((p) => p.done).length;
  useEffect(() => {
    const t = setTimeout(() => sfx('mission'), 900);
    return () => clearTimeout(t);
  }, [m.index]);
  return (
    <Screen>
      <div className="stagger space-y-6">
        <MissionCard m={m} />
        {m.modifier ? <ModifierBanner m={m} /> : null}

        <div className="grid gap-6 xl:grid-cols-[1fr_0.8fr]">
          <Panel className="p-6">
            <div className="label mb-5">Procedure</div>
            <ol className="relative space-y-5">
              <span className="absolute bottom-3 left-[13px] top-3 w-px bg-gradient-to-b from-signal-blue/50 to-transparent" />
              {m.steps.map((s, i) => (
                <li key={i} className="relative flex gap-4">
                  <span className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-signal-blue/40 bg-abyss font-mono text-[11px] text-signal-blue">
                    {i + 1}
                  </span>
                  <span className="pt-1 text-[15px] leading-relaxed text-ink-100">{s}</span>
                </li>
              ))}
            </ol>
          </Panel>

          <div className="space-y-4">
            <div className="rounded-xl border border-signal-red/25 bg-gradient-to-b from-signal-red/[0.08] to-transparent p-6">
              <div className="label mb-2 flex items-center gap-2 text-signal-red">
                <AlertTriangle size={13} /> Threat assessment
              </div>
              <p className="text-[15px] leading-relaxed text-ink-300">{m.traitorHint}</p>
            </div>
            <button
              className="btn btn-primary w-full py-4"
              disabled={acked}
              onClick={() => {
                sfx('confirm');
                send({ t: 'ack' });
              }}
            >
              {acked ? (
                <>
                  <Check size={16} /> Ready · waiting for {pub.players.length - ready} more
                </>
              ) : (
                <>
                  Ready up · {ready}/{pub.players.length} <ChevronRight size={16} />
                </>
              )}
            </button>
            <div className="flex justify-center gap-1.5">
              {pub.players.map((p) => (
                <span key={p.id} className={cx('h-1.5 w-6 rounded-full transition duration-300', p.done ? 'bg-ok shadow-[0_0_8px_#3ecf8e]' : 'bg-ink-700/60')} />
              ))}
            </div>
            <div className="text-center text-xs leading-relaxed text-ink-500">
              Take your time to read. The mission starts when everyone is ready — or when the timer runs out.
            </div>
          </div>
        </div>
        <PlayerStrip pub={pub} you={priv.you} />
      </div>
    </Screen>
  );
}
