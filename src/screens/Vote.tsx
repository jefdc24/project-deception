import { useEffect, useState } from 'react';
import { Crosshair, Flame, Lock, Scale } from 'lucide-react';
import type { PrivateState, PublicState } from '../../shared/types';
import { send } from '../net';
import { sfx } from '../audio';
import { Avatar, Eyebrow, PlayerStrip, Screen, cx, seatOf } from '../ui';

export function Vote({ pub, priv }: { pub: PublicState; priv: PrivateState }) {
  const runoff = pub.phase === 'runoff';
  const [sel, setSel] = useState<string | null>(null);
  const [allIn, setAllIn] = useState(false);
  useEffect(() => setSel(null), [pub.phase]);
  const traitor = priv.role === 'traitor';
  const locked = priv.myVote;
  const tie = runoff ? pub.voteReveals[pub.voteReveals.length - 1] : null;
  const votedCount = pub.players.filter((p) => p.done).length;

  return (
    <Screen>
      <div className="stagger space-y-7">
        <div className="text-center">
          <Eyebrow className="justify-center text-signal-red">
            {runoff ? <Scale size={12} /> : <Crosshair size={12} />} {runoff ? 'Deadlock · runoff vote' : 'Final vote · secret ballot'}
          </Eyebrow>
          <h1 className="headline mt-3 text-4xl sm:text-6xl">{runoff ? 'Break the tie' : 'Who is the traitor?'}</h1>
          <p className="mx-auto mt-3 max-w-lg text-ink-300">
            {runoff ? 'Only the tied operatives remain. Another tie and the traitor escapes.' : 'Most votes is detained. Ballots are revealed together. You cannot vote for yourself.'}
          </p>
        </div>

        {priv.gadget?.kind === 'doublevote' && (
          <div className="mx-auto max-w-md rounded-lg border border-signal-blue/35 bg-signal-blue/[0.08] px-4 py-2.5 text-center text-sm text-ink-100">
            <b className="text-signal-blue">Double ballot:</b> your vote counts twice — and everyone will see that it did.
          </div>
        )}
        {tie && (
          <div className="flex flex-wrap justify-center gap-2">
            {tie.tallies
              .filter((t) => t.votes > 0)
              .map((t) => (
                <span key={t.id} className="rounded-full border hairline bg-navy-800/60 px-3 py-1 text-xs text-ink-300">
                  Round 1 · {pub.players[seatOf(pub, t.id)]?.name}: <b className="text-ink-100">{t.votes}</b>
                </span>
              ))}
          </div>
        )}

        <div className={cx('mx-auto grid max-w-4xl gap-3 sm:gap-4', pub.voteCandidates.length <= 2 ? 'max-w-lg grid-cols-2' : pub.voteCandidates.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5')}>
          {pub.voteCandidates.map((id, i) => {
            const seat = seatOf(pub, id);
            const p = pub.players[seat];
            const self = id === priv.you;
            const on = (locked ?? sel) === id;
            return (
              <button
                key={id}
                className={cx('choice choice-red group flex flex-col items-center gap-3 overflow-hidden px-3 py-6', self && 'opacity-35')}
                data-on={on}
                disabled={self || !!locked}
                onClick={() => {
                  sfx('click');
                  setSel(id);
                }}
                style={{ animationDelay: `${i * 0.05}s` }}
              >
                <span className="label absolute left-3 top-3 text-ink-700">#{String(seat + 1).padStart(2, '0')}</span>
                {on && (
                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <span className="ring-pulse h-24 w-24 rounded-full border border-signal-red/60" />
                  </span>
                )}
                <div className="relative">
                  <Avatar name={p?.name ?? '?'} seat={seat} size={64} traitor={on} />
                  {on && <Crosshair size={84} strokeWidth={1} className="absolute -left-[10px] -top-[10px] text-signal-red" />}
                </div>
                <span className="display max-w-full truncate text-sm font-semibold">{p?.name}</span>
                <span className={cx('label', on && 'text-signal-red')}>{self ? 'You' : on ? 'Target locked' : 'Suspect'}</span>
              </button>
            );
          })}
        </div>

        <div className="mx-auto max-w-lg">
          {locked ? (
            <div className="rounded-xl border border-signal-red/30 bg-signal-red/[0.06] p-5 text-center">
              <div className="label text-signal-red">Ballot sealed</div>
              <div className="mt-1.5 text-sm text-ink-100">
                You voted for <b>{pub.players[seatOf(pub, locked)]?.name}</b> · {votedCount}/{pub.players.length} ballots in
              </div>
            </div>
          ) : (
            <>
            {!runoff && !priv.allIn && (
              <button
                className={cx('mb-3 flex w-full items-center gap-3 rounded-xl border p-4 text-left transition', allIn ? 'border-warn/70 bg-warn/[0.12]' : 'hairline bg-navy-800/40 hover:border-warn/40')}
                onClick={() => (sfx(allIn ? 'click' : 'charge'), setAllIn(!allIn))}
                aria-pressed={allIn}
              >
                <span className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded-md border', allIn ? 'border-warn bg-warn text-void' : 'border-ink-500')}>
                  {allIn && <Flame size={14} />}
                </span>
                <span>
                  <span className="display block text-sm font-bold text-warn">Go all-in</span>
                  <span className="block text-xs text-ink-300">
                    {traitor ? 'Bet on surviving: +2 if you escape, −2 if you are caught.' : 'Bet on this vote: +2 if your suspect is the traitor, −2 if not.'}
                  </span>
                </span>
              </button>
            )}
            {priv.allIn && runoff && <div className="mb-3 text-center text-xs text-warn">Your all-in bet carries into the runoff.</div>}
            <button
              className="btn btn-danger w-full py-4"
              disabled={!sel}
              onClick={() => {
                if (!sel) return;
                sfx('vote');
                send({ t: 'vote', target: sel, allIn: allIn && !runoff });
              }}
            >
              <Lock size={15} /> {sel ? `Seal ballot against ${pub.players[seatOf(pub, sel)]?.name}${allIn ? ' · all-in' : ''}` : 'Select a suspect'}
            </button>
            </>
          )}
        </div>
        <PlayerStrip pub={pub} you={priv.you} />
      </div>
    </Screen>
  );
}
