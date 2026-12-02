import { useState } from 'react';
import { Check, Copy, Crown, LogOut, Pencil, Play, Share2, UserPlus, WifiOff } from 'lucide-react';
import type { PrivateState, PublicState } from '../../shared/types';
import { send } from '../net';
import { sfx } from '../audio';
import { Avatar, Panel, Screen, cx } from '../ui';

export function Lobby({ pub, priv }: { pub: PublicState; priv: PrivateState }) {
  const me = pub.players.find((p) => p.id === priv.you);
  const isHost = pub.hostId === priv.you;
  const connected = pub.players.filter((p) => p.connected);
  const allReady = connected.every((p) => p.ready);
  const readyCount = connected.filter((p) => p.ready).length;
  const canStart = isHost && connected.length >= 4 && connected.length <= 5 && allReady;
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(me?.name ?? '');
  const link = `${location.origin}/?room=${pub.code}`;
  const canShare = typeof (navigator as Navigator & { share?: unknown }).share === 'function' && matchMedia('(pointer: coarse)').matches;

  const share = async () => {
    sfx('click');
    try {
      if (canShare) await navigator.share({ title: 'Project: Deception', text: `Join my operation — code ${pub.code}`, url: link });
      else {
        await navigator.clipboard.writeText(link);
        setCopied(true);
        sfx('confirm');
        setTimeout(() => setCopied(false), 1800);
      }
    } catch {
      /* cancelled */
    }
  };

  let status: string;
  if (connected.length < 4) status = `Waiting for ${4 - connected.length} more operative${4 - connected.length > 1 ? 's' : ''}`;
  else if (!allReady) status = `Waiting for ${connected.length - readyCount} to ready up`;
  else status = isHost ? 'All operatives ready — launch when you are' : 'All ready — waiting for the host to launch';

  return (
    <Screen>
      <div className="grid items-start gap-8 lg:grid-cols-[1fr_440px] lg:gap-14 lg:pt-6">
        {/* left: room code hero */}
        <section className="stagger text-center lg:sticky lg:top-28 lg:text-left">
          <div className="label flex items-center justify-center gap-3 lg:justify-start">
            <span className="h-px w-8 bg-signal-blue/60" /> Staging area{pub.gameNumber > 0 && ` · Round ${pub.gameNumber + 1}`}
          </div>
          <div className="mt-5">
            <div className="label mb-1 text-ink-700">Room code</div>
            <button onClick={share} className="group inline-flex items-baseline gap-2" aria-label="Copy invite link">
              {pub.code.split('').map((ch, i) => (
                <span
                  key={i}
                  className="enter inline-flex h-[84px] w-[68px] items-center justify-center rounded-xl border border-signal-blue/25 bg-navy-800/60 font-display text-6xl font-bold shadow-[0_0_40px_-15px_rgba(62,139,255,0.7)] transition group-hover:border-signal-blue/60 sm:h-[104px] sm:w-[84px] sm:text-7xl"
                  style={{ animationDelay: `${0.1 + i * 0.08}s` }}
                >
                  {ch}
                </span>
              ))}
            </button>
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3 lg:justify-start">
            <button className="btn btn-ghost px-4 py-2.5 text-[11px]" onClick={share}>
              {copied ? <Check size={14} className="text-ok" /> : canShare ? <Share2 size={14} /> : <Copy size={14} />}
              {copied ? 'Invite link copied' : 'Copy invite link'}
            </button>
            <span className="hidden font-mono text-xs text-ink-500 sm:inline">{link.replace(/^https?:\/\//, '')}</span>
          </div>

          <div className="mt-10 hidden max-w-md grid-cols-3 gap-4 lg:grid">
            {[
              ['01', 'Gather', '4–5 operatives, one device each.'],
              ['02', 'Ready up', 'Everyone confirms they’re in position.'],
              ['03', 'Launch', 'Roles are assigned in secret.'],
            ].map(([n, t, d]) => (
              <div key={n}>
                <div className="font-display text-3xl font-bold text-ink-700">{n}</div>
                <div className="display mt-1 text-xs font-semibold">{t}</div>
                <div className="mt-1 text-xs leading-relaxed text-ink-500">{d}</div>
              </div>
            ))}
          </div>
        </section>

        {/* right: roster + controls */}
        <section className="stagger space-y-4">
          <Panel strong className="overflow-hidden">
            <div className="panel-head">
              <span className="label">Operatives</span>
              <span className="font-mono text-[11px] text-ink-300">
                <span className="text-ink-100">{connected.length}</span>/5 · <span className="text-ok">{readyCount} ready</span>
              </span>
            </div>
            <ul className="divide-y divide-ink-700/25">
              {Array.from({ length: 5 }, (_, i) => {
                const p = pub.players[i];
                if (!p)
                  return (
                    <li key={`empty${i}`} className="flex items-center gap-3 px-5 py-3.5 text-ink-700">
                      <div className="flex h-10 w-10 items-center justify-center rounded-md border border-dashed border-ink-700/70">
                        <UserPlus size={15} />
                      </div>
                      <span className="text-sm">{i < 4 ? 'Awaiting operative' : 'Optional 5th operative'}</span>
                      {i < 4 && <span className="pulse-dot ml-auto font-mono text-[10px] tracking-[0.2em]">OPEN</span>}
                    </li>
                  );
                const you = p.id === priv.you;
                return (
                  <li key={p.id} className={cx('enter flex items-center gap-3 px-5 py-3.5 transition', !p.connected && 'opacity-50', you && 'bg-navy-700/30')}>
                    <Avatar name={p.name} seat={i} />
                    <div className="min-w-0 flex-1">
                      {you && editing ? (
                        <form
                          className="flex gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (draft.trim().length >= 2) send({ t: 'rename', name: draft.trim() });
                            setEditing(false);
                          }}
                        >
                          <input className="field py-1.5 text-base" value={draft} maxLength={14} autoFocus onChange={(e) => setDraft(e.target.value)} />
                          <button className="btn btn-primary px-3 py-1.5" aria-label="Save codename">
                            <Check size={14} />
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="truncate font-display text-base font-semibold tracking-wide">{p.name}</span>
                          {p.isHost && <Crown size={13} className="text-warn" aria-label="Host" />}
                          {you && (
                            <button
                              className="rounded p-1 text-ink-500 transition hover:text-ink-100"
                              onClick={() => {
                                setDraft(p.name);
                                setEditing(true);
                              }}
                              aria-label="Change codename"
                            >
                              <Pencil size={12} />
                            </button>
                          )}
                        </div>
                      )}
                      <div className="label mt-0.5">
                        {you ? 'You' : p.connected ? 'Connected' : 'Signal lost'}
                        {pub.gameNumber > 0 && ` · ${p.score} pt${Math.abs(p.score) === 1 ? '' : 's'}`}
                      </div>
                    </div>
                    {!p.connected ? (
                      <WifiOff size={16} className="text-signal-red" />
                    ) : (
                      <span
                        className={cx(
                          'rounded-md px-2.5 py-1 font-mono text-[10px] tracking-[0.2em] transition duration-300',
                          p.ready ? 'bg-ok/15 text-ok shadow-[0_0_16px_-6px_#3ecf8e]' : 'bg-navy-600/50 text-ink-500',
                        )}
                      >
                        {p.ready ? 'READY' : 'STANDBY'}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="h-1 bg-ink-700/30">
              <div className="h-full bg-ok transition-all duration-700" style={{ width: `${(readyCount / Math.max(4, connected.length)) * 100}%` }} />
            </div>
          </Panel>

          {priv.pin && (
            <div className="flex items-center justify-between rounded-lg border hairline bg-navy-800/40 px-4 py-2.5 text-xs text-ink-300">
              <span>Your private rejoin PIN — needed only if you switch device</span>
              <span className="font-mono text-sm font-bold tracking-[0.3em] text-ink-100">{priv.pin}</span>
            </div>
          )}
          <div className="flex items-center justify-center gap-2 text-sm text-ink-300">
            {canStart && <span className="h-1.5 w-1.5 rounded-full bg-ok shadow-[0_0_8px_#3ecf8e]" />}
            {status}
          </div>

          <div className="grid gap-3">
            <button
              className={cx('btn w-full py-4', me?.ready ? 'btn-ghost' : 'btn-primary')}
              onClick={() => {
                sfx(me?.ready ? 'click' : 'confirm');
                send({ t: 'ready', ready: !me?.ready });
              }}
            >
              {me?.ready ? 'Stand down' : "I'm ready"}
            </button>
            {isHost && (
              <button
                className="btn btn-danger w-full py-4"
                disabled={!canStart}
                onClick={() => {
                  sfx('mission');
                  send({ t: 'start' });
                }}
              >
                <Play size={16} /> Launch operation
              </button>
            )}
            <button className="btn btn-quiet w-full py-2 text-[11px]" onClick={() => (sfx('click'), send({ t: 'leave' }))}>
              <LogOut size={14} /> Leave room
            </button>
          </div>
        </section>
      </div>
    </Screen>
  );
}
