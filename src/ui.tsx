import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  BadgeCheck,
  Briefcase,
  Car,
  Check,
  Circle,
  Coins,
  Crosshair,
  Crown,
  Diamond,
  Eye,
  EyeOff,
  Music,
  PersonStanding,
  Plane,
  Puzzle,
  Radio,
  Sailboat,
  ScanEye,
  ShieldHalf,
  Square,
  Triangle,
  Truck,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import type { Cell, Engine, GlyphSet, Phase, PrivateState, PublicPlayer, PublicState } from '../shared/types';
import { serverNow, useNet } from './net';
import { setMusic, setSfx, sfx, useAudioPrefs } from './audio';

export const SEAT_COLORS = ['#5aa2ff', '#3ecf8e', '#f5b041', '#a78bfa', '#2dd4bf'];
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/* ================= background ================= */
export function Backdrop({ tone }: { tone?: 'traitor' | 'agent' }) {
  return (
    <div className={cx('bg-ops', tone === 'traitor' && 'tone-traitor')} aria-hidden>
      <div className="bg-grid" />
      <div className="bg-sweep" />
      <div className="bg-scan" />
      <div className="bg-grain" />
      <div className="bg-vignette" />
    </div>
  );
}

/* ================= emblem ================= */
export function Emblem({ size = 120, animate = true, tone = 'blue' }: { size?: number; animate?: boolean; tone?: 'blue' | 'red' }) {
  const main = tone === 'red' ? '#e5484d' : '#3e8bff';
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" aria-hidden>
      <circle cx="60" cy="60" r="56" fill="none" stroke="rgb(120 140 190 / 0.15)" strokeWidth="1" />
      <circle
        cx="60"
        cy="60"
        r="56"
        fill="none"
        stroke={main}
        strokeWidth="1.2"
        pathLength={1}
        className={animate ? 'draw' : undefined}
        strokeDasharray={animate ? undefined : '0'}
        transform="rotate(-90 60 60)"
      />
      <g style={{ transformOrigin: '60px 60px' }} className={animate ? 'animate-[spin_24s_linear_infinite]' : undefined}>
        {Array.from({ length: 36 }, (_, i) => (
          <line
            key={i}
            x1="60"
            y1="9"
            x2="60"
            y2={i % 3 === 0 ? 15 : 12}
            stroke="rgb(120 140 190 / 0.35)"
            strokeWidth="1"
            transform={`rotate(${i * 10} 60 60)`}
          />
        ))}
      </g>
      <path
        d="M60 24l24 9.5v17C84 67 74.5 79 60 83 45.5 79 36 67 36 50.5v-17z"
        fill="none"
        stroke="#e5484d"
        strokeWidth="1.6"
        pathLength={1}
        className={animate ? 'draw' : undefined}
        style={animate ? { animationDelay: '0.3s' } : undefined}
      />
      <path d="M60 36l13 5.2v9.3c0 8.6-5.2 14.8-13 17-7.8-2.2-13-8.4-13-17v-9.3z" fill={`${main}1f`} stroke={main} strokeWidth="1.1" />
      <circle cx="60" cy="52" r="4.2" fill={main} />
      <circle cx="60" cy="52" r="9" fill="none" stroke={main} strokeOpacity="0.4" />
    </svg>
  );
}

export function Logo({ small }: { small?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <svg width={small ? 24 : 30} height={small ? 24 : 30} viewBox="0 0 32 32" aria-hidden>
        <path d="M16 3l11 4.5v8C27 23 22 28 16 29 10 28 5 23 5 15.5v-8z" fill="none" stroke="#e5484d" strokeWidth="1.8" />
        <path d="M16 9l6 2.4v4.4c0 4-2.6 6.7-6 7.4-3.4-.7-6-3.4-6-7.4v-4.4z" fill="#3e8bff22" stroke="#3e8bff" strokeWidth="1.2" />
        <circle cx="16" cy="15" r="2.2" fill="#3e8bff" />
      </svg>
      <div className={cx('whitespace-nowrap font-display font-bold leading-none tracking-[0.22em]', small ? 'text-[11px]' : 'text-sm')}>
        PROJECT<span className="text-signal-red">:</span> DECEPTION
      </div>
    </div>
  );
}

/* ================= text effects ================= */
const SCRAMBLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&$@';
export function ScrambleText({ text, duration = 900, delay = 0, className }: { text: string; duration?: number; delay?: number; className?: string }) {
  const [out, setOut] = useState(() => text.replace(/\S/g, ' '));
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setOut(text);
      return;
    }
    let raf = 0;
    const start = performance.now() + delay;
    const loop = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - start) / duration));
      const fixed = Math.floor(t * text.length);
      setOut(
        text
          .split('')
          .map((ch, i) => (ch === ' ' ? ' ' : i < fixed ? ch : now < start ? ' ' : SCRAMBLE[(Math.random() * SCRAMBLE.length) | 0]))
          .join(''),
      );
      if (t < 1) raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [text, duration, delay]);
  return (
    <span className={className} aria-label={text}>
      {out}
    </span>
  );
}

/* ================= time ================= */
export function useCountdown(endsAt: number | null | undefined) {
  const [, force] = useState(0);
  useEffect(() => {
    if (!endsAt) return;
    const i = setInterval(() => force((x) => x + 1), 200);
    return () => clearInterval(i);
  }, [endsAt]);
  if (!endsAt) return 0;
  return Math.max(0, endsAt - serverNow());
}

export const fmtTime = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function TimerRing({ endsAt, duration, size = 52, tick = false }: { endsAt: number | null; duration: number; size?: number; tick?: boolean }) {
  const ms = useCountdown(endsAt);
  const secs = Math.ceil(ms / 1000);
  const last = useRef(secs);
  useEffect(() => {
    if (secs !== last.current && endsAt) {
      last.current = secs;
      if (tick && secs > 0 && secs <= 10) sfx(secs <= 5 ? 'tickUrgent' : 'tick');
    }
  }, [secs, tick, endsAt]);
  if (!endsAt) return null;
  const r = size / 2 - 3;
  const C = 2 * Math.PI * r;
  const frac = duration ? Math.min(1, ms / duration) : 0;
  const urgent = secs <= 10;
  return (
    <div className="relative" style={{ width: size, height: size }} aria-label={`${secs} seconds left`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} stroke="rgb(120 140 190 / 0.14)" strokeWidth="2.5" fill="none" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={urgent ? '#e5484d' : '#3e8bff'}
          strokeWidth="2.5"
          fill="none"
          strokeLinecap="round"
          strokeDasharray={C}
          strokeDashoffset={C * (1 - frac)}
          style={{ transition: 'stroke-dashoffset 0.25s linear, stroke 0.3s', filter: `drop-shadow(0 0 6px ${urgent ? '#e5484d' : '#3e8bff'}88)` }}
        />
      </svg>
      <span className={cx('absolute inset-0 flex items-center justify-center font-mono text-[13px] font-bold tabular-nums', urgent ? 'text-signal-red' : 'text-ink-100')}>
        {fmtTime(ms)}
      </span>
    </div>
  );
}

/* ================= avatars ================= */
export function seatOf(pub: PublicState, id: string) {
  return Math.max(0, pub.players.findIndex((p) => p.id === id));
}

export function Avatar({ name, seat, size = 40, dim, traitor }: { name: string; seat: number; size?: number; dim?: boolean; traitor?: boolean }) {
  const color = traitor ? '#e5484d' : SEAT_COLORS[seat % SEAT_COLORS.length];
  const initials = name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return (
    <div
      className={cx('relative flex shrink-0 items-center justify-center font-display font-bold', dim && 'opacity-40')}
      style={{
        width: size,
        height: size,
        fontSize: size * 0.36,
        color,
        background: `linear-gradient(160deg, ${color}30, ${color}0a)`,
        boxShadow: `0 0 0 1px ${color}60 inset, 0 0 ${size / 2}px -${size / 4}px ${color}`,
        clipPath: 'polygon(14% 0, 100% 0, 100% 86%, 86% 100%, 0 100%, 0 14%)',
      }}
    >
      {initials || '?'}
    </div>
  );
}

export function PlayerName({ pub, id, className }: { pub: PublicState; id: string; className?: string }) {
  const seat = seatOf(pub, id);
  const p = pub.players[seat];
  return (
    <span className={cx('font-semibold', className)} style={{ color: SEAT_COLORS[seat % SEAT_COLORS.length] }}>
      {p?.name ?? '???'}
    </span>
  );
}

/** Mobile-only roster strip (desktop shows the sidebar instead). */
export function PlayerStrip({ pub, you }: { pub: PublicState; you: string }) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 lg:hidden">
      {pub.players.map((p, i) => (
        <PlayerPip key={p.id} p={p} seat={i} you={p.id === you} />
      ))}
    </div>
  );
}
function PlayerPip({ p, seat, you }: { p: PublicPlayer; seat: number; you: boolean }) {
  return (
    <div
      className={cx(
        'flex items-center gap-1.5 rounded-full border py-1 pl-1 pr-2.5 text-xs transition duration-300',
        p.done ? 'border-ok/40 bg-ok/10' : 'hairline bg-navy-800/60',
        !p.connected && 'opacity-40',
      )}
    >
      <Avatar name={p.name} seat={seat} size={20} />
      <span className={cx('max-w-[78px] truncate', you && 'text-white')}>{p.name}</span>
      {!p.connected ? <WifiOff size={11} className="text-signal-red" /> : p.done ? <Check size={11} className="text-ok" /> : <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-ink-500" />}
    </div>
  );
}

/* ================= top bar ================= */
export const PHASE_LABEL: Record<Phase, string> = {
  lobby: 'Staging',
  reveal: 'Clearance',
  briefing: 'Briefing',
  mission: 'Live operation',
  debrief: 'Debrief',
  investigation: 'Investigation',
  vote: 'Final vote',
  runoff: 'Runoff vote',
  lastshot: 'Last shot',
  results: 'Declassified',
};
const TRACK = ['Clearance', 'Mission I', 'Mission II', 'Investigation', 'Verdict'];
function trackIndex(pub: PublicState): number {
  switch (pub.phase) {
    case 'reveal':
      return 0;
    case 'briefing':
    case 'mission':
    case 'debrief':
      return pub.missionIndex + 1;
    case 'investigation':
      return 3;
    case 'vote':
    case 'runoff':
    case 'lastshot':
      return 4;
    case 'results':
      return 5;
    default:
      return -1;
  }
}

export function AudioToggles() {
  const a = useAudioPrefs();
  return (
    <div className="flex items-center gap-0.5">
      <button
        className={cx('rounded-md p-2 transition hover:bg-navy-700/80', a.music ? 'text-signal-blue' : 'text-ink-500')}
        onClick={() => setMusic(!a.music)}
        aria-label={a.music ? 'Turn music off' : 'Turn music on'}
        title={a.music ? 'Music on' : 'Music off'}
      >
        <Music size={16} />
      </button>
      <button
        className={cx('rounded-md p-2 transition hover:bg-navy-700/80', a.sfx ? 'text-ink-100' : 'text-ink-500')}
        onClick={() => {
          setSfx(!a.sfx);
          if (!a.sfx) sfx('click');
        }}
        aria-label={a.sfx ? 'Mute sound effects' : 'Unmute sound effects'}
        title={a.sfx ? 'Sound on' : 'Sound muted'}
      >
        {a.sfx ? <Volume2 size={16} /> : <VolumeX size={16} />}
      </button>
    </div>
  );
}

export function TopBar({ pub, tickTimer }: { pub: PublicState; tickTimer?: boolean }) {
  const { status } = useNet();
  const step = trackIndex(pub);
  return (
    <header className="sticky top-0 z-30 border-b hairline bg-void/75 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 lg:px-8">
        <div className="flex min-w-0 items-center gap-4">
          <Logo small />
          <span className="hidden items-center gap-2 rounded-md border hairline bg-navy-800/60 px-2.5 py-1 md:flex">
            <span className="label">Room</span>
            <span className="font-mono text-xs font-bold tracking-[0.3em] text-ink-100">{pub.code}</span>
          </span>
        </div>

        {step >= 0 && (
          <nav className="hidden flex-1 items-center justify-center 2xl:flex" aria-label="Game progress">
            {TRACK.map((t, i) => (
              <div key={t} className="flex items-center">
                <div className="flex items-center gap-2">
                  <span
                    className={cx(
                      'flex h-5 w-5 items-center justify-center rounded-full border font-mono text-[9px] transition duration-500',
                      i < step ? 'border-signal-blue bg-signal-blue text-white' : i === step ? 'border-signal-blue text-signal-blue shadow-[0_0_14px_rgba(62,139,255,0.6)]' : 'border-ink-700 text-ink-700',
                    )}
                  >
                    {i < step ? <Check size={11} /> : i + 1}
                  </span>
                  <span className={cx('whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.18em] transition', i === step ? 'text-ink-100' : i < step ? 'text-ink-300' : 'text-ink-700')}>{t}</span>
                </div>
                {i < TRACK.length - 1 && <span className={cx('mx-3 h-px w-6 transition duration-700 2xl:w-12', i < step ? 'bg-signal-blue' : 'bg-ink-700/60')} />}
              </div>
            ))}
          </nav>
        )}

        <div className="flex items-center gap-3">
          {status !== 'online' && (
            <span className="flex items-center gap-1.5 rounded-md bg-signal-red/15 px-2.5 py-1 font-mono text-[10px] tracking-[0.2em] text-signal-red">
              <WifiOff size={12} /> <span className="hidden sm:inline">RECONNECTING</span>
            </span>
          )}
          {pub.phaseEndsAt && (
            <div className="flex items-center gap-3">
              <div className="label hidden whitespace-nowrap text-ink-300 sm:block">{PHASE_LABEL[pub.phase]}</div>
              <TimerRing endsAt={pub.phaseEndsAt} duration={pub.phaseDuration} size={46} tick={tickTimer} />
            </div>
          )}
          <span className="hidden h-6 w-px bg-ink-700/60 sm:block" />
          <AudioToggles />
        </div>
      </div>
      {step >= 0 && (
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 pb-2.5 lg:px-8 2xl:hidden">
          <span className="label whitespace-nowrap text-ink-300 sm:hidden">{PHASE_LABEL[pub.phase]}</span>
          <div className="flex flex-1 gap-1">
            {TRACK.map((t, i) => (
              <span key={t} className={cx('h-[2px] flex-1 rounded-full transition duration-500', i < step ? 'bg-signal-blue' : i === step ? 'bg-signal-blue/60 pulse-dot' : 'bg-ink-700/60')} />
            ))}
          </div>
        </div>
      )}
    </header>
  );
}

/* ================= desktop sidebar HUD ================= */
export function Sidebar({ pub, priv }: { pub: PublicState; priv: PrivateState }) {
  const [peek, setPeek] = useState(false);
  const traitor = priv.role === 'traitor';
  const elapsed = useElapsed(pub.gameStartedAt);
  const doneCount = pub.players.filter((p) => p.done).length;
  return (
    <aside className="sticky top-24 hidden space-y-4 self-start pt-8 lg:block">
      {priv.role && (
        <div
          className={cx('glass corner overflow-hidden rounded-xl', traitor && 'corner-red')}
          onMouseEnter={() => setPeek(true)}
          onMouseLeave={() => setPeek(false)}
        >
          <div className="flex items-center justify-between px-4 pt-3">
            <span className="label">Your clearance</span>
            <button className="text-ink-500 hover:text-ink-100" onClick={() => setPeek(!peek)} aria-label={peek ? 'Hide role' : 'Show role'}>
              {peek ? <EyeOff size={13} /> : <Eye size={13} />}
            </button>
          </div>
          <div className="px-4 pb-4 pt-1">
            <div className={cx('font-display text-2xl font-bold tracking-[0.14em] transition duration-300', !peek && 'select-none blur-md', traitor ? 'text-signal-red' : 'text-signal-blue')}>
              {traitor ? 'TRAITOR' : 'AGENT'}
            </div>
            {priv.handler && (
              <div className={cx('mt-1 font-mono text-[10px] tracking-[0.2em] text-warn transition duration-300', !peek && 'select-none blur-md')}>
                + HANDLER · {priv.handler.dossier.map((id) => pub.players.find((p) => p.id === id)?.name).join(' / ')}
              </div>
            )}
            <div className={cx('mt-1 text-xs leading-relaxed text-ink-500 transition duration-300', !peek && 'select-none blur-sm')}>{priv.directive}</div>
            {!peek && <div className="mt-2 text-[10px] text-ink-700">Hover to reveal · shield your screen</div>}
            {peek && priv.pin && <div className="mt-2 font-mono text-[10px] text-ink-500">Rejoin PIN {priv.pin}</div>}
          </div>
        </div>
      )}

      <div className="glass corner rounded-xl">
        <div className="panel-head">
          <span className="label">Operatives</span>
          <span className="font-mono text-[10px] text-ink-500">
            {doneCount}/{pub.players.length} ready
          </span>
        </div>
        <ul className="p-2">
          {pub.players.map((p, i) => (
            <li key={p.id} className={cx('flex items-center gap-3 rounded-lg px-2.5 py-2 transition', p.id === priv.you && 'bg-navy-700/40', !p.connected && 'opacity-45')}>
              <Avatar name={p.name} seat={i} size={30} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 truncate text-sm font-medium">
                  {p.name}
                  {p.isHost && <Crown size={11} className="shrink-0 text-warn" />}
                  {p.id === priv.you && <span className="text-[10px] text-ink-500">you</span>}
                </div>
                <div className="font-mono text-[10px] text-ink-500">
                  {p.score} pt{Math.abs(p.score) === 1 ? '' : 's'}
                </div>
              </div>
              {!p.connected ? (
                <span className="flex items-center gap-1 font-mono text-[9px] tracking-[0.15em] text-signal-red">
                  <WifiOff size={11} /> LOST
                </span>
              ) : p.done ? (
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ok/15 text-ok">
                  <Check size={11} />
                </span>
              ) : (
                <span className="flex gap-0.5">
                  {[0, 1, 2].map((d) => (
                    <span key={d} className="pulse-dot h-1 w-1 rounded-full bg-ink-500" style={{ animationDelay: `${d * 0.2}s` }} />
                  ))}
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div className="glass corner rounded-xl p-4">
        <div className="mb-3 flex items-center justify-between">
          <span className="label">Operation log</span>
          <span className="font-mono text-[10px] text-ink-500">T+{fmtTime(elapsed)}</span>
        </div>
        <div className="space-y-2">
          {[0, 1].map((i) => {
            const r = pub.reports[i];
            const active = !r && pub.missionIndex === i && ['briefing', 'mission', 'debrief'].includes(pub.phase);
            return (
              <div key={i} className="flex items-center gap-3">
                <span
                  className={cx(
                    'flex h-7 w-7 items-center justify-center rounded-md border font-mono text-[10px]',
                    r ? (r.success ? 'border-ok/50 bg-ok/10 text-ok' : 'border-signal-red/50 bg-signal-red/10 text-signal-red') : active ? 'border-signal-blue/60 text-signal-blue' : 'border-ink-700 text-ink-700',
                  )}
                >
                  {r ? (r.success ? <Check size={12} /> : <X size={12} />) : `0${i + 1}`}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-ink-100">{r?.title ?? (active ? pub.mission?.title : 'Classified')}</div>
                  <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-500">
                    {r ? (r.success ? 'Success' : 'Compromised') : active ? 'In progress' : 'Pending'}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <div className="tick-rule mt-4" />
        <div className="mt-2 font-mono text-[9px] tracking-[0.2em] text-ink-700">TARGET 12–15 MIN · HARD LIMIT 20</div>
      </div>
    </aside>
  );
}

function useElapsed(since: number | null) {
  const [, f] = useState(0);
  useEffect(() => {
    const i = setInterval(() => f((x) => x + 1), 1000);
    return () => clearInterval(i);
  }, []);
  return since ? Math.max(0, serverNow() - since) : 0;
}

/* ================= phase interstitial ================= */
export function PhaseInterstitial({ pub, role }: { pub: PublicState; role?: string }) {
  const [card, setCard] = useState<{ key: string; kicker: string; title: string; sub?: string; red?: boolean } | null>(null);
  const key = `${pub.gameNumber}-${pub.phase}-${pub.missionIndex}`;
  const last = useRef(key);
  useEffect(() => {
    if (key === last.current) return;
    last.current = key;
    let c: typeof card = null;
    const k = key;
    if (pub.phase === 'reveal') c = { key: k, kicker: `Operation ${String(pub.gameNumber).padStart(2, '0')}`, title: 'Clearance', sub: 'Your role is being assigned' };
    if (pub.phase === 'briefing' && pub.mission)
      c = { key: k, kicker: `Mission ${pub.missionIndex === 0 ? 'I' : 'II'} of II`, title: pub.mission.codename, sub: pub.mission.title };
    if (pub.phase === 'investigation') c = { key: k, kicker: 'Both missions complete', title: 'Investigation', sub: 'Four minutes. Find the liar.' };
    if (pub.phase === 'vote') c = { key: k, kicker: 'Secret ballot', title: 'Final vote', sub: 'One chance. Choose carefully.', red: true };
    if (pub.phase === 'runoff') c = { key: k, kicker: 'Deadlock', title: 'Runoff', sub: 'The tie must be broken', red: true };
    if (pub.phase === 'lastshot') c = { key: k, kicker: 'Traitor detained', title: 'Last shot', sub: 'One guess at the Handler can still steal the win', red: true };
    if (!c) return;
    setCard(c);
    sfx('transition');
    const t = setTimeout(() => setCard(null), 1900);
    return () => clearTimeout(t);
  }, [key, pub.phase, pub.mission, pub.missionIndex, pub.gameNumber]);
  void role;
  if (!card) return null;
  return (
    <div key={card.key} className="interstitial pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-void/92 backdrop-blur-sm" aria-hidden>
      <div className="w-full px-6 text-center">
        <div className="inter-line mx-auto mb-6 h-px max-w-xl" style={{ background: `linear-gradient(90deg, transparent, ${card.red ? '#e5484d' : '#3e8bff'}, transparent)` }} />
        <div className={cx('label mb-3', card.red ? 'text-signal-red' : 'text-signal-blue')}>{card.kicker}</div>
        <div className="inter-title font-display text-5xl font-bold uppercase text-white sm:text-7xl">{card.title}</div>
        {card.sub && <div className="mt-4 font-mono text-xs uppercase tracking-[0.3em] text-ink-500">{card.sub}</div>}
        <div className="inter-line mx-auto mt-6 h-px max-w-xl" style={{ background: `linear-gradient(90deg, transparent, ${card.red ? '#e5484d' : '#3e8bff'}, transparent)` }} />
      </div>
    </div>
  );
}

/* ================= layout primitives ================= */
export function Panel({ children, className, red, strong }: { children: ReactNode; className?: string; red?: boolean; strong?: boolean }) {
  return <div className={cx(strong ? 'glass-strong' : 'glass', 'corner rounded-xl', red && 'corner-red', className)}>{children}</div>;
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('label flex items-center gap-2', className)}>{children}</div>;
}

/** In-game screen body. The surrounding grid (App) gives it width + the desktop sidebar. */
export function Screen({ children, narrow }: { children: ReactNode; narrow?: boolean; wide?: boolean }) {
  return <main className={cx('relative z-10 w-full pb-16 pt-6 lg:pt-8', narrow && 'mx-auto max-w-2xl')}>{children}</main>;
}

export function Modal({ open, onClose, children, title }: { open: boolean; onClose: () => void; children: ReactNode; title: string }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-6" onClick={onClose}>
      <div className="glass-strong corner enter max-h-[88vh] w-full max-w-xl overflow-y-auto rounded-t-2xl p-6 sm:rounded-2xl sm:p-8" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="mb-6 flex items-center justify-between">
          <h2 className="display text-xl font-bold">{title}</h2>
          <button className="rounded-md p-1.5 text-ink-300 hover:bg-navy-700" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Large status note used while waiting on others. */
export function Waiting({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center justify-center gap-2.5 rounded-lg border hairline bg-navy-800/50 px-4 py-3.5 text-sm text-ink-300">
      <span className="relative flex h-2 w-2">
        <span className="ring-pulse absolute inset-0 rounded-full bg-signal-blue" />
        <span className="relative h-2 w-2 rounded-full bg-signal-blue" />
      </span>
      {children}
    </div>
  );
}

/* ================= mission art ================= */
export const ENGINE_ICON: Record<Engine, typeof Puzzle> = {
  deduction: Puzzle,
  operation: Crosshair,
  observation: ScanEye,
  allocation: Coins,
  relay: Radio,
};
export const ENGINE_LABEL: Record<Engine, string> = {
  deduction: 'Deduction',
  operation: 'Field operation',
  observation: 'Surveillance',
  allocation: 'Resource pool',
  relay: 'Cipher relay',
};

/* ================= glyphs ================= */
const GLYPHS: Record<Exclude<GlyphSet, 'cipher'>, typeof Circle[]> = {
  shapes: [Circle, Triangle, Square, Diamond],
  crowd: [Briefcase, ShieldHalf, PersonStanding, BadgeCheck],
  vehicles: [Car, Truck, Plane, Sailboat],
};
export const GLYPH_NAMES: Record<GlyphSet, string[]> = {
  shapes: ['circle', 'triangle', 'square', 'diamond'],
  crowd: ['courier', 'guard', 'civilian', 'officer'],
  vehicles: ['car', 'truck', 'aircraft', 'boat'],
  cipher: ['Δ', 'Σ', 'Ω', 'Ψ'],
};
export function Glyph({ set, cell, size = 22 }: { set: GlyphSet; cell: Cell; size?: number }) {
  const Icon = GLYPHS[set === 'cipher' ? 'shapes' : set][cell.glyph];
  const color = cell.color === 'red' ? '#e5484d' : '#3e8bff';
  return <Icon size={size} color={color} fill={set === 'shapes' ? `${color}33` : 'none'} strokeWidth={1.8} style={{ filter: `drop-shadow(0 0 6px ${color}66)` }} />;
}

export const CIPHER = ['Δ', 'Σ', 'Ω', 'Ψ', 'Φ', 'Λ'];
