import { useEffect, useRef, useState } from 'react';
import { BookLock, Check, Cpu, EyeOff, Fingerprint, Lock, Search, ShieldAlert, ShieldCheck, Sparkles, Target } from 'lucide-react';
import type { PrivateState, PublicState } from '../../shared/types';
import { send } from '../net';
import { buzz, sfx } from '../audio';
import { Eyebrow, Panel, PlayerStrip, ScrambleText, Screen, cx } from '../ui';

const HOLD_MS = 1100;

export function Reveal({ pub, priv }: { pub: PublicState; priv: PrivateState }) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(false);
  const [progress, setProgress] = useState(0);
  const [burst, setBurst] = useState(0);
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  const holding = useRef(false);
  const raf = useRef(0);
  const traitor = priv.role === 'traitor';
  const acked = pub.players.find((p) => p.id === priv.you)?.done;
  const accent = traitor ? '#e5484d' : '#3e8bff';

  const complete = () => {
    holding.current = false;
    setProgress(0);
    setOpen(true);
    if (!seen) {
      setSeen(true);
      setBurst((b) => b + 1);
      sfx('decrypt');
      setTimeout(() => sfx(traitor ? 'revealTraitor' : 'revealAgent'), 120);
      buzz(traitor ? [60, 80, 60, 80, 220] : [140]);
    } else sfx('click');
  };

  const startHold = () => {
    if (open || holding.current) return;
    holding.current = true;
    if (!seen) sfx('charge');
    const t0 = performance.now();
    const loop = (now: number) => {
      if (!holding.current) return;
      const p = Math.min(1, (now - t0) / (seen ? 250 : HOLD_MS));
      setProgress(p);
      if (p >= 1) complete();
      else raf.current = requestAnimationFrame(loop);
    };
    raf.current = requestAnimationFrame(loop);
  };
  const endHold = () => {
    if (!holding.current) return;
    holding.current = false;
    cancelAnimationFrame(raf.current);
    setProgress(0);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    const r = e.currentTarget.getBoundingClientRect();
    setTilt({ x: ((e.clientY - r.top) / r.height - 0.5) * -8, y: ((e.clientX - r.left) / r.width - 0.5) * 10 });
  };

  const R = 62;
  const C = 2 * Math.PI * R;
  const tips = traitor
    ? [
        [Target, 'Sabotage when the cover is good — not every time.'],
        [Sparkles, 'Each failed mission lets you plant a forged “verified loyal” intercept.'],
        [Lock, 'Act like an agent. Accuse others. Never confess.'],
      ]
    : [
        [Search, 'Watch who steers decisions — and what they claim to know.'],
        [Sparkles, 'Successful missions earn genuine intel. Failed ones let the traitor forge.'],
        [Target, 'Vote together. A split vote helps the traitor.'],
      ];

  return (
    <Screen>
      <div className="enter mb-8 text-center lg:text-left">
        <Eyebrow className="justify-center lg:justify-start">
          <span className="h-1.5 w-1.5 rounded-full bg-signal-red pulse-dot" /> Personal clearance · Shield your screen
        </Eyebrow>
        <h1 className="headline mt-3 text-4xl sm:text-5xl">Your assignment</h1>
      </div>

      <div className="grid items-start gap-8 lg:grid-cols-[400px_1fr] lg:gap-12">
        {/* ---- the card ---- */}
        <div className="relative mx-auto w-full max-w-[400px]" style={{ perspective: 1200 }} onPointerMove={onMove} onPointerLeave={() => setTilt({ x: 0, y: 0 })}>
          {burst > 0 && (
            <div key={burst} className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center" onAnimationEnd={(e) => e.target === e.currentTarget.lastChild && setBurst(-burst)}>
              <div className="shockwave absolute h-40 w-40 rounded-full border-2" style={{ borderColor: accent }} />
              <div className="shockwave absolute h-40 w-40 rounded-full border" style={{ borderColor: accent, animationDelay: '0.15s' }} />
              <div className="reveal-flash absolute -inset-10 rounded-3xl" style={{ background: `radial-gradient(circle, ${accent}cc, transparent 65%)` }} />
            </div>
          )}
          <div
            className="reveal-card relative aspect-[3/4] w-full"
            style={{ transform: `rotateX(${tilt.x}deg) rotateY(${tilt.y}deg)` }}
          >
            {!open ? (
              <button
                className="glass-strong corner absolute inset-0 flex select-none flex-col items-center justify-center overflow-hidden rounded-2xl outline-none"
                onPointerDown={startHold}
                onPointerUp={endHold}
                onPointerLeave={endHold}
                onPointerCancel={endHold}
                onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && !e.repeat && startHold()}
                onKeyUp={endHold}
                onContextMenu={(e) => e.preventDefault()}
                aria-label="Press and hold to decrypt your role"
              >
                <div className="scanbar" />
                <div className="label absolute left-5 top-5">File {String(pub.gameNumber).padStart(2, '0')}-{pub.code}</div>
                <div className="label absolute right-5 top-5 text-signal-red">Top secret</div>
                <div className="absolute inset-x-5 bottom-5 flex justify-between font-mono text-[9px] tracking-[0.2em] text-ink-700">
                  <span>BIOMETRIC LOCK</span>
                  <span>{Math.round(progress * 100)}%</span>
                </div>
                <div className="relative flex h-[150px] w-[150px] items-center justify-center">
                  <svg width="150" height="150" className="absolute -rotate-90">
                    <circle cx="75" cy="75" r={R} fill="none" stroke="rgb(120 140 190 / 0.15)" strokeWidth="2" />
                    <circle
                      cx="75"
                      cy="75"
                      r={R}
                      fill="none"
                      stroke="#3e8bff"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeDasharray={C}
                      strokeDashoffset={C * (1 - progress)}
                      style={{ filter: 'drop-shadow(0 0 8px #3e8bff)' }}
                    />
                  </svg>
                  {progress === 0 && <div className="ring-pulse absolute h-24 w-24 rounded-full border border-signal-blue/40" />}
                  <Fingerprint
                    size={64}
                    strokeWidth={1.1}
                    className="text-signal-blue transition-transform duration-150"
                    style={{ transform: `scale(${1 + progress * 0.12})`, filter: `drop-shadow(0 0 ${progress * 18}px #3e8bff)` }}
                  />
                </div>
                <div className="display mt-8 text-lg font-semibold">{seen ? 'Hold to view again' : 'Press & hold to decrypt'}</div>
                <div className="mt-2 text-xs text-ink-500">Make sure nobody can see your screen</div>
              </button>
            ) : (
              <div
                className={cx('glass-strong corner absolute inset-0 flex flex-col overflow-hidden rounded-2xl p-7', traitor && 'corner-red')}
                style={{ borderColor: `${accent}66`, boxShadow: `0 0 120px -30px ${accent}, 0 1px 0 rgba(255,255,255,0.06) inset` }}
              >
                <div className="absolute -right-16 -top-16 h-56 w-56 rounded-full blur-3xl" style={{ background: `${accent}22` }} />
                <div className="relative flex items-center justify-between">
                  <span className="label">Role assignment</span>
                  <button className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-ink-500 transition hover:text-ink-100" onClick={() => (sfx('click'), setOpen(false))}>
                    <EyeOff size={12} /> Hide
                  </button>
                </div>
                <div className="relative mt-auto">
                  {traitor ? <ShieldAlert size={56} strokeWidth={1.1} className="text-signal-red" /> : <ShieldCheck size={56} strokeWidth={1.1} className="text-signal-blue" />}
                  <div className={cx('mt-4 font-display text-5xl font-bold tracking-[0.14em]', traitor ? 'glitch text-signal-red' : 'text-signal-blue')} style={{ textShadow: `0 0 40px ${accent}88` }}>
                    <ScrambleText text={traitor ? 'TRAITOR' : 'AGENT'} duration={700} />
                  </div>
                  <div className="mt-3 font-mono text-[11px] uppercase tracking-[0.2em] text-ink-500">
                    {traitor ? 'You work for the other side' : 'Loyal to the Directorate'}
                  </div>
                </div>
                <div className="tick-rule relative mt-6" />
                <div className="relative mt-4 flex items-center justify-between font-mono text-[10px] tracking-[0.2em] text-ink-500">
                  <span>CLEARANCE {traitor ? 'Ω' : 'Δ'}</span>
                  <span>OPERATION {pub.code}</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ---- details ---- */}
        <div className="space-y-5">
          <Panel className="p-6">
            <div className="label mb-3">Objective</div>
            {seen ? (
              <p className="redact text-[15px] leading-relaxed text-ink-100" style={{ animationDelay: '0.3s' }}>
                {priv.objective}
              </p>
            ) : (
              <Redacted lines={2} />
            )}
          </Panel>
          <Panel className="p-6">
            <div className="label mb-4">Field notes</div>
            {seen ? (
              <ul className="space-y-3.5">
                {tips.map(([I, t], i) => {
                  const Icon = I as typeof Lock;
                  return (
                    <li key={i} className="flex gap-3 text-sm">
                      <span className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-md', traitor ? 'bg-signal-red/10 text-signal-red' : 'bg-signal-blue/10 text-signal-blue')}>
                        <Icon size={14} />
                      </span>
                      <span className="redact block pt-1 text-ink-300" style={{ animationDelay: `${0.45 + i * 0.12}s` }}>
                        {t as string}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <Redacted lines={3} />
            )}
          </Panel>
          <div className="rounded-xl border border-warn/25 bg-warn/[0.05] p-5">
            <div className="label mb-2 text-warn">Secret directive · +1 point</div>
            {seen ? (
              <div className="redact text-sm text-ink-100" style={{ animationDelay: '0.85s' }}>
                {priv.directive}
              </div>
            ) : (
              <Redacted lines={1} />
            )}
          </div>

          <div className={cx('rounded-xl border p-5', traitor ? 'border-signal-red/30 bg-signal-red/[0.05]' : 'border-signal-blue/30 bg-signal-blue/[0.05]')}>
            <div className={cx('label mb-2 flex items-center gap-2', traitor ? 'text-signal-red' : 'text-signal-blue')}>
              <Cpu size={12} /> {traitor ? 'Counter-intelligence' : 'Field gadget · use it in the investigation'}
            </div>
            {!seen ? (
              <Redacted lines={2} />
            ) : traitor ? (
              <div className="redact space-y-2 text-sm" style={{ animationDelay: '1s' }}>
                <p className="text-ink-300">You hold no gadget — but you know exactly who holds what. Claim a gadget nobody has, and discredit the agents who hold real ones.</p>
                <ul className="space-y-1 font-mono text-[12px] text-ink-100">
                  {priv.registry?.map((r) => (
                    <li key={r}>› {r}</li>
                  ))}
                </ul>
              </div>
            ) : priv.gadget ? (
              <div className="redact text-sm" style={{ animationDelay: '1s' }}>
                <div className="display font-bold text-ink-100">{priv.gadget.name}</div>
                <p className="mt-1 text-ink-300">{priv.gadget.text}</p>
              </div>
            ) : null}
          </div>

          {seen && (priv.handler || traitor) && (
            <div className="enter rounded-xl border border-warn/40 bg-gradient-to-r from-warn/[0.1] to-transparent p-5">
              <div className="label mb-2 flex items-center gap-2 text-warn">
                <BookLock size={12} /> {priv.handler ? 'You are also the Handler' : 'Beware the Handler'}
              </div>
              {priv.handler ? (
                <>
                  <p className="text-sm text-ink-100">
                    Your dossier: the traitor is{' '}
                    {priv.handler.dossier.map((id, i) => (
                      <span key={id}>
                        {i > 0 && ' or '}
                        <b className="text-warn">{pub.players.find((p) => p.id === id)?.name}</b>
                      </span>
                    ))}
                    .
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-ink-300">
                    Steer the team without exposing yourself: if the traitor is caught, they get one guess at who the Handler is — and a correct guess steals the win. +2 points if the agents win.
                  </p>
                </>
              ) : (
                <p className="text-sm text-ink-300">
                  One agent secretly holds a dossier naming you and one innocent. If you get caught, you get one last shot: name the Handler and you still win. Watch who steers the table.
                </p>
              )}
            </div>
          )}

          <button
            className={cx('btn w-full py-4', traitor && seen ? 'btn-danger' : 'btn-primary')}
            disabled={!seen || acked}
            onClick={() => {
              sfx('confirm');
              setOpen(false);
              send({ t: 'ack' });
            }}
          >
            {acked ? (
              <>
                <Check size={16} /> Standing by for briefing
              </>
            ) : seen ? (
              'Understood — begin'
            ) : (
              'Decrypt your file first'
            )}
          </button>
          <PlayerStrip pub={pub} you={priv.you} />
        </div>
      </div>
    </Screen>
  );
}

function Redacted({ lines }: { lines: number }) {
  return (
    <div className="space-y-2.5" aria-label="Redacted">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="h-3.5 rounded-sm bg-ink-700/50" style={{ width: `${[92, 78, 64][i % 3]}%` }} />
      ))}
    </div>
  );
}
