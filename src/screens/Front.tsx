import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, Clock, Eye, Fingerprint, HelpCircle, KeyRound, Radio, Shield, Users, Vote } from 'lucide-react';
import { clearLastSession, getLastSession, send, useNet } from '../net';
import { sfx } from '../audio';
import { AudioToggles, Emblem, Logo, Modal, Panel, cx } from '../ui';

const NAME_KEY = 'pd.name';
const getName = () => {
  try {
    return localStorage.getItem(NAME_KEY) || '';
  } catch {
    return '';
  }
};
const saveName = (n: string) => {
  try {
    localStorage.setItem(NAME_KEY, n);
  } catch {
    /* ignore */
  }
};

/* ================= 1. Loading / intro ================= */
const BOOT = ['Establishing secure channel', 'Routing through 7 proxies', 'Decrypting operative dossiers', 'Loyalty scan: inconclusive'];

export function Intro({ onDone }: { onDone: () => void }) {
  const [pct, setPct] = useState(0);
  const { status } = useNet();
  const ready = pct >= 100 && status === 'online';
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const loop = (now: number) => {
      // eased progress over ~2.4s
      const t = Math.min(1, (now - t0) / 2400);
      setPct(Math.round((1 - Math.pow(1 - t, 3)) * 100));
      if (t < 1) raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  useEffect(() => {
    if (!ready) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') enter();
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  });
  const enter = () => {
    sfx('transition');
    onDone();
  };
  const lines = BOOT.filter((_, i) => pct >= (i + 1) * 22);

  return (
    <div className="relative z-10 flex min-h-[100dvh] flex-col items-center justify-center px-6">
      <div className="absolute right-4 top-4">
        <AudioToggles />
      </div>
      <div className="relative">
        <div className="absolute inset-0 m-auto h-24 w-24 rounded-full bg-signal-blue/10 blur-2xl" />
        <Emblem size={148} />
      </div>
      <div className="mt-8 text-center">
        <div className="font-display text-2xl font-bold tracking-[0.32em] sm:text-3xl">
          PROJECT<span className="text-signal-red">:</span> DECEPTION
        </div>
        <div className="label mt-2 text-ink-700">Directorate of Covert Operations · Terminal 07</div>
      </div>

      <div className="mt-10 w-full max-w-md">
        <div className="h-[76px] space-y-1.5 font-mono text-[11px] uppercase tracking-[0.18em] text-ink-500">
          {lines.map((l, i) => (
            <div key={l} className="enter flex justify-between">
              <span>› {l}</span>
              <span className={i === BOOT.length - 1 ? 'text-signal-red' : 'text-ok'}>{i === BOOT.length - 1 ? 'WARN' : 'OK'}</span>
            </div>
          ))}
        </div>
        <div className="mt-4 flex items-center gap-3">
          <div className="relative h-[3px] flex-1 overflow-hidden rounded-full bg-ink-700/40">
            <div className="absolute inset-y-0 left-0 rounded-full bg-signal-blue shadow-[0_0_12px_rgba(62,139,255,0.9)]" style={{ width: `${pct}%` }} />
          </div>
          <span className="w-10 text-right font-mono text-xs tabular-nums text-ink-300">{pct}%</span>
        </div>
      </div>

      <div className="mt-10 h-14">
        {ready ? (
          <button className="btn btn-ghost enter px-10 py-3.5" onClick={enter} autoFocus>
            <Fingerprint size={16} className="text-signal-blue" /> Enter terminal
          </button>
        ) : (
          <div className="label pt-4 text-ink-700">{status === 'online' ? 'Initialising' : 'Contacting server'}<span className="blink">_</span></div>
        )}
      </div>
    </div>
  );
}

/* ================= 2. Main menu ================= */
export function Menu({ go }: { go: (v: 'create' | 'join') => void }) {
  const [help, setHelp] = useState(false);
  const { status } = useNet();
  const last = getLastSession();
  return (
    <div className="relative z-10 mx-auto flex min-h-[100dvh] max-w-7xl flex-col px-5 pb-8 pt-5 lg:px-10">
      <header className="flex items-center justify-between">
        <Logo small />
        <div className="flex items-center gap-4">
          <span className="label hidden items-center gap-2 sm:flex">
            <span className={cx('h-1.5 w-1.5 rounded-full', status === 'online' ? 'bg-ok shadow-[0_0_8px_#3ecf8e]' : 'pulse-dot bg-warn')} />
            {status === 'online' ? 'Secure link active' : 'Connecting'}
          </span>
          <AudioToggles />
        </div>
      </header>

      <div className="grid flex-1 items-center gap-12 py-10 lg:grid-cols-[1.1fr_0.9fr] lg:py-0">
        <div className="stagger">
          <div className="label mb-6 flex items-center gap-3 text-signal-red">
            <span className="h-px w-8 bg-signal-red/60" /> Classified · Eyes only
          </div>
          <h1 className="headline text-[52px] sm:text-7xl xl:text-[96px]">
            <span className="text-gradient">Project</span>
            <span className="text-signal-red">:</span>
            <br />
            <span className="glitch inline-block text-white">Deception</span>
          </h1>
          <p className="mt-6 max-w-md text-lg leading-relaxed text-ink-300">
            Five operatives. Two missions. <span className="text-ink-100">One of you is lying.</span>
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            {(
              [
                [Users, '4–5 players'],
                [Clock, '12–15 minutes'],
                [Radio, 'One device each'],
              ] as const
            ).map(([Icon, t]) => (
              <span key={t} className="flex items-center gap-1.5 rounded-full border hairline bg-navy-800/50 px-3 py-1.5 text-xs text-ink-300">
                <Icon size={13} className="text-signal-blue" /> {t}
              </span>
            ))}
          </div>

          <div className="mt-10 grid max-w-md gap-3 sm:grid-cols-2">
            <button className="btn btn-primary py-4" onClick={() => (sfx('click'), go('create'))}>
              <Shield size={16} /> Create operation
            </button>
            <button className="btn btn-ghost py-4" onClick={() => (sfx('click'), go('join'))}>
              <KeyRound size={16} /> Join with code
            </button>
          </div>
          {last && (
            <button
              className="mt-3 flex w-full max-w-md items-center justify-between rounded-lg border border-warn/35 bg-warn/[0.06] px-4 py-3 text-left text-sm transition hover:border-warn/60"
              onClick={() => (sfx('click'), go('join'))}
            >
              <span>
                <span className="label block text-warn">Unfinished operation</span>
                Rejoin <b>{last.code}</b> as <b>{last.name}</b>
              </span>
              <KeyRound size={16} className="text-warn" />
            </button>
          )}
          <button className="btn btn-quiet mt-3 px-0 py-2 text-[11px]" onClick={() => (sfx('click'), setHelp(true))}>
            <HelpCircle size={15} /> Field manual — how to play
          </button>
        </div>

        <DossierStack />
      </div>

      <footer className="flex items-center justify-between border-t hairline pt-4 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-700">
        <span>Social deduction · Real-time</span>
        <span className="hidden sm:inline">Build 1.1 · All transmissions encrypted</span>
      </footer>
      <HowToPlay open={help} onClose={() => setHelp(false)} />
    </div>
  );
}

/** Decorative stack of personnel files for the menu hero (desktop). */
function DossierStack() {
  const cards = [
    { id: 'A-117', name: 'NIGHTJAR', status: 'CLEARED', rot: -8, x: -120, y: 60, red: false },
    { id: 'A-204', name: 'MERIDIAN', status: 'CLEARED', rot: 7, x: 120, y: 30, red: false },
    { id: 'X-000', name: '??????', status: 'UNDER REVIEW', rot: -2, x: 0, y: -20, red: true },
  ];
  return (
    <div className="relative hidden h-[440px] items-center justify-center lg:flex" aria-hidden>
      <div className="absolute h-[380px] w-[380px] rounded-full border border-signal-blue/10" />
      <div className="absolute h-[260px] w-[260px] rounded-full border border-signal-blue/10" />
      <div className="ring-pulse absolute h-[200px] w-[200px] rounded-full border border-signal-red/20" />
      {cards.map((c, i) => (
        <div
          key={c.id}
          className="float absolute"
          style={{ transform: `translate(${c.x}px, ${c.y}px)`, animationDelay: `${i * 0.8}s` }}
        >
          <div
            className={cx('corner w-[230px] rounded-xl border p-5', c.red ? 'corner-red border-signal-red/30' : 'border-ink-700/60')}
            style={{
              transform: `rotate(${c.rot}deg)`,
              background: 'linear-gradient(180deg, #121b30, #0b111f)',
              boxShadow: c.red ? '0 30px 80px -30px rgba(229,72,77,0.55), 0 1px 0 rgba(255,255,255,0.06) inset' : '0 30px 60px -30px rgba(0,0,0,0.9), 0 1px 0 rgba(255,255,255,0.05) inset',
            }}
          >
            <div className="flex items-center justify-between">
              <span className="label">File {c.id}</span>
              <span className={cx('font-mono text-[9px] tracking-[0.2em]', c.red ? 'text-signal-red' : 'text-ok')}>{c.status}</span>
            </div>
            <div className="mt-4 flex items-center gap-3">
              <div className={cx('flex h-12 w-12 items-center justify-center rounded-md border', c.red ? 'border-signal-red/40 text-signal-red' : 'border-signal-blue/30 text-signal-blue')}>
                {c.red ? <Eye size={20} /> : <Fingerprint size={20} />}
              </div>
              <div>
                <div className={cx('font-display text-lg font-bold tracking-[0.12em]', c.red && 'text-signal-red')}>{c.name}</div>
                <div className="mt-1 h-1.5 w-20 rounded bg-ink-700/70" />
              </div>
            </div>
            <div className="mt-4 space-y-1.5">
              <div className="h-1.5 w-full rounded bg-ink-700/50" />
              <div className="h-1.5 w-4/5 rounded bg-ink-700/50" />
              <div className="h-1.5 w-3/5 rounded bg-ink-700/50" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function HowToPlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const rows: [typeof Eye, string, string][] = [
    [Eye, 'Secret roles', 'One player is the TRAITOR. Everyone else is an AGENT. Only you see your role.'],
    [Shield, 'Two missions', 'Each game draws 2 of 16 missions, usually with a random twist (rush, sealed log, body-cam…). The traitor can quietly sabotage them — and field kit sometimes fails on its own.'],
    [Radio, 'Intel', 'Success earns a genuine “verified loyal” intercept. Failure lets the traitor forge one — but also yields a genuine counter-intel sweep naming 3 suspects.'],
    [Users, 'Gadgets & investigation', 'Every agent gets one gadget: Wiretap, Polygraph, Tracker or Double ballot. The traitor gets none — but knows who holds what. Claim, bluff, argue — out loud.'],
    [Eye, 'The Handler', 'One agent secretly holds a dossier naming the traitor and one innocent. If the traitor is caught, they get one last shot: name the Handler and they still win.'],
    [Radio, 'Table talk', 'Once per game, everyone may publish one HQ-verified line of their own file, and post one anonymous tip. After mission 1, a secret intel auction sells a private clue for points.'],
    [Vote, 'Final vote', 'Everyone votes privately — optionally all-in (+2 / −2). Most votes is detained. A tie triggers a runoff; a second tie lets the traitor escape.'],
  ];
  return (
    <Modal open={open} onClose={onClose} title="Field manual">
      <ol className="relative space-y-5 border-l hairline pl-6">
        {rows.map(([Icon, t, d], i) => (
          <li key={t} className="relative">
            <span className="absolute -left-[37px] flex h-6 w-6 items-center justify-center rounded-full border border-signal-blue/40 bg-abyss text-signal-blue">
              <Icon size={12} />
            </span>
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-[10px] text-ink-700">0{i + 1}</span>
              <span className="display text-sm font-semibold">{t}</span>
            </div>
            <p className="mt-1 text-sm leading-relaxed text-ink-300">{d}</p>
          </li>
        ))}
      </ol>
      <div className="mt-6 rounded-lg border border-signal-red/25 bg-signal-red/[0.06] p-4 text-sm leading-relaxed text-ink-300">
        <span className="font-semibold text-signal-blue">Agents win</span> by detaining the traitor.{' '}
        <span className="font-semibold text-signal-red">The traitor wins</span> by surviving the vote. Bonus points come from missions, correct votes and secret directives.
      </div>
    </Modal>
  );
}

/* ================= shared form shell ================= */
function FormShell({ onBack, step, children, aside }: { onBack: () => void; step: string; children: React.ReactNode; aside: React.ReactNode }) {
  return (
    <div className="relative z-10 mx-auto flex min-h-[100dvh] max-w-6xl flex-col px-5 pb-8 pt-5 lg:px-10">
      <header className="flex items-center justify-between">
        <button className="flex items-center gap-1.5 rounded-md py-2 pr-3 text-sm text-ink-300 transition hover:text-ink-100" onClick={() => (sfx('click'), onBack())}>
          <ArrowLeft size={16} /> Back
        </button>
        <span className="label hidden sm:block">{step}</span>
        <AudioToggles />
      </header>
      <div className="grid flex-1 items-center gap-10 py-8 lg:grid-cols-[1fr_380px] lg:gap-16">
        <div className="mx-auto w-full max-w-lg lg:mx-0">{children}</div>
        <div className="hidden lg:block">{aside}</div>
      </div>
    </div>
  );
}

function NameField({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <label className="block">
      <span className="label mb-2 flex justify-between">
        <span>Your codename</span>
        <span className="text-ink-700">{value.length}/14</span>
      </span>
      <input className="field" value={value} maxLength={14} autoFocus={autoFocus} autoComplete="off" spellCheck={false} placeholder="e.g. NIGHTJAR" onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function useSubmitting() {
  const { error, pub } = useNet();
  const [busy, setBusy] = useState(false);
  const since = useRef(0);
  useEffect(() => {
    if (error && error.at > since.current) setBusy(false);
  }, [error]);
  useEffect(() => {
    if (pub) setBusy(false);
  }, [pub]);
  return {
    busy,
    start: () => {
      since.current = Date.now();
      setBusy(true);
    },
  };
}

function AsideCard({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <Panel strong className="p-6">
      <div className="label mb-5">{title}</div>
      <ol className="space-y-4">
        {rows.map(([a, b], i) => (
          <li key={a} className="flex gap-4">
            <span className="w-9 shrink-0 font-display text-2xl font-bold text-ink-700">0{i + 1}</span>
            <div>
              <div className="display text-sm font-semibold">{a}</div>
              <div className="mt-0.5 text-sm leading-relaxed text-ink-500">{b}</div>
            </div>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

/* ================= 3. Create ================= */
export function Create({ onBack }: { onBack: () => void }) {
  const [name, setName] = useState(getName());
  const { busy, start } = useSubmitting();
  const ok = name.trim().length >= 2;
  const submit = () => {
    if (!ok || busy) return;
    saveName(name.trim());
    sfx('confirm');
    start();
    send({ t: 'create', name: name.trim() });
  };
  return (
    <FormShell
      onBack={onBack}
      step="New operation"
      aside={
        <AsideCard
          title="What happens next"
          rows={[
            ['Share the code', 'A 4-letter room code appears. Friends join from their own devices.'],
            ['Everyone readies up', 'You need 4 or 5 operatives. Everyone must be ready.'],
            ['Launch', 'As host, you launch the operation. Roles are assigned in secret.'],
          ]}
        />
      }
    >
      <form
        className="stagger space-y-7"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div>
          <div className="label mb-3 text-signal-blue">Host clearance</div>
          <h1 className="headline text-4xl sm:text-5xl">Open a secure room</h1>
          <p className="mt-3 text-ink-300">You’ll host the operation. Pick the codename everyone will see.</p>
        </div>
        <NameField value={name} onChange={setName} autoFocus />
        <div className="grid grid-cols-3 gap-3">
          {[
            ['4–5', 'Players'],
            ['2', 'Missions'],
            ['1', 'Traitor'],
          ].map(([a, b]) => (
            <div key={b} className="rounded-lg border hairline bg-navy-800/40 py-3 text-center">
              <div className="font-display text-2xl font-bold">{a}</div>
              <div className="label mt-1">{b}</div>
            </div>
          ))}
        </div>
        <button className="btn btn-primary w-full py-4" disabled={!ok || busy}>
          {busy ? 'Generating secure code…' : 'Generate room code'} <ChevronRight size={16} />
        </button>
      </form>
    </FormShell>
  );
}

/* ================= 4. Join ================= */
export function Join({ onBack, initialCode }: { onBack: () => void; initialCode?: string }) {
  const last = getLastSession();
  const resume = last && (!initialCode || initialCode.toUpperCase() === last.code) ? last : null;
  const [name, setName] = useState(resume?.name || getName());
  const [code, setCode] = useState((initialCode || resume?.code || '').toUpperCase().slice(0, 4));
  const [pin, setPin] = useState(resume?.pin ?? '');
  const [focus, setFocus] = useState(false);
  const { busy, start } = useSubmitting();
  const { error } = useNet();
  // A remembered room that no longer exists shouldn't keep offering "Rejoin" forever.
  useEffect(() => {
    if (error?.message === 'No room with that code' && resume && resume.code === code) clearLastSession();
  }, [error, resume, code]);
  const ok = name.trim().length >= 2 && code.length === 4;
  const submit = () => {
    if (!ok || busy) return;
    saveName(name.trim());
    sfx('confirm');
    start();
    send({ t: 'join', code, name: name.trim(), ...(pin ? { pin } : {}) });
  };
  return (
    <FormShell
      onBack={onBack}
      step="Join operation"
      aside={
        <AsideCard
          title="Before you join"
          rows={[
            ['Use your own device', 'Your role is secret. Never share your screen.'],
            ['Talk out loud', 'Sit together or join a voice call — persuasion is the game.'],
            ['Dropped out?', 'Rejoin with the same code, codename and your private 4-digit rejoin PIN (shown in the lobby).'],
          ]}
        />
      }
    >
      <form
        className="stagger space-y-7"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div>
          <div className="label mb-3 text-signal-blue">Field access</div>
          <h1 className="headline text-4xl sm:text-5xl">Enter room code</h1>
          <p className="mt-3 text-ink-300">Ask the host for the 4-letter code on their screen.</p>
        </div>
        <label className="relative block">
          <span className="label mb-2 block">Room code</span>
          <div className="grid grid-cols-4 gap-2.5">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className={cx(
                  'flex h-[72px] items-center justify-center rounded-lg border bg-navy-800/70 font-display text-4xl font-bold transition duration-200',
                  focus && code.length === i ? 'border-signal-blue/80 shadow-[0_0_24px_-6px_rgba(62,139,255,0.7)]' : code[i] ? 'border-ink-500/40' : 'hairline',
                )}
              >
                {code[i] ?? (focus && code.length === i ? <span className="blink text-signal-blue">_</span> : '')}
              </div>
            ))}
          </div>
          <input
            className="absolute inset-x-0 bottom-0 h-[72px] w-full cursor-text opacity-0"
            value={code}
            autoFocus={!initialCode}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            aria-label="Room code"
            onFocus={() => setFocus(true)}
            onBlur={() => setFocus(false)}
            onChange={(e) => {
              const v = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
              if (v.length > code.length) sfx('click');
              setCode(v);
            }}
          />
        </label>
        <NameField value={name} onChange={setName} autoFocus={!!initialCode} />
        <label className="block">
          <span className="label mb-2 flex justify-between">
            <span>Rejoin PIN</span>
            <span className="text-ink-700">only when reclaiming your seat</span>
          </span>
          <input
            className="field tracking-[0.5em]"
            value={pin}
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            placeholder="····"
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
          />
        </label>
        <button className="btn btn-primary w-full py-4" disabled={!ok || busy}>
          {busy ? 'Connecting…' : resume && resume.code === code ? 'Rejoin operation' : 'Join operation'} <ChevronRight size={16} />
        </button>
        <p className="text-center text-xs text-ink-500 lg:hidden">Dropped out mid-game? Use the same code, codename and your 4-digit rejoin PIN.</p>
      </form>
    </FormShell>
  );
}

