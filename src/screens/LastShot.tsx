import { useState } from 'react';
import { Crosshair, Target } from 'lucide-react';
import type { PrivateState, PublicState } from '../../shared/types';
import { send } from '../net';
import { sfx } from '../audio';
import { Avatar, Eyebrow, PlayerStrip, Screen, cx, seatOf } from '../ui';

/** A detained traitor gets one guess at the Handler. Correct = the traitor steals the win. */
export function LastShot({ pub, priv }: { pub: PublicState; priv: PrivateState }) {
  const [sel, setSel] = useState<string | null>(null);
  const traitor = priv.role === 'traitor';
  const detained = pub.detainedId ? pub.players[seatOf(pub, pub.detainedId)] : null;
  const targets = pub.players.filter((p) => p.id !== priv.you);

  return (
    <Screen>
      <div className="stagger space-y-7 text-center">
        <div>
          <Eyebrow className="justify-center text-signal-red">
            <Target size={12} /> Traitor detained · last shot
          </Eyebrow>
          <h1 className="headline mt-3 text-4xl sm:text-6xl">{traitor ? 'Name the Handler' : `${detained?.name ?? 'The traitor'} is cornered`}</h1>
          <p className="mx-auto mt-3 max-w-xl text-ink-300">
            {traitor
              ? 'You have been caught. One agent secretly held a dossier on you. Name them correctly and you still win.'
              : 'The traitor gets one guess at who the Handler is. If they name the Handler, they steal the win. Stay calm — and keep a straight face.'}
          </p>
        </div>

        {detained && (
          <div className="flex justify-center">
            <div className="stamp flex flex-col items-center">
              <Avatar name={detained.name} seat={seatOf(pub, detained.id)} size={84} traitor />
              <div className="mt-3 font-display text-2xl font-bold tracking-[0.14em] text-signal-red">{detained.name}</div>
              <div className="label mt-1 text-signal-red">Confirmed traitor</div>
            </div>
          </div>
        )}

        {traitor ? (
          <div className="mx-auto max-w-3xl space-y-5">
            <div className={cx('grid gap-3', targets.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3')}>
              {targets.map((p) => (
                <button key={p.id} className="choice choice-red flex flex-col items-center gap-2 py-5" data-on={sel === p.id} onClick={() => (sfx('click'), setSel(p.id))}>
                  <Avatar name={p.name} seat={seatOf(pub, p.id)} size={52} />
                  <span className="display text-sm font-semibold">{p.name}</span>
                  {/* always rendered so selecting never shifts the layout under the player's thumb */}
                  <Crosshair size={16} className={cx('text-signal-red transition-opacity', sel === p.id ? 'opacity-100' : 'opacity-0')} />
                </button>
              ))}
            </div>
            <button
              className="btn btn-danger w-full py-4"
              disabled={!sel}
              onClick={() => {
                if (!sel) return;
                sfx('vote');
                send({ t: 'lastshot', target: sel });
              }}
            >
              <Crosshair size={16} /> {sel ? `Fire: ${pub.players[seatOf(pub, sel)]?.name} is the Handler` : 'Choose your target'}
            </button>
          </div>
        ) : (
          <div className="mx-auto max-w-md rounded-xl border border-signal-red/30 bg-signal-red/[0.06] p-5">
            <div className="label text-signal-red">{priv.handler ? 'You are the Handler' : 'Hold your nerve'}</div>
            <p className="mt-1.5 text-sm text-ink-100">
              {priv.handler ? 'Don’t flinch. If they name you, the traitor wins.' : 'The traitor is choosing. Your reaction might give the Handler away.'}
            </p>
          </div>
        )}
        <PlayerStrip pub={pub} you={priv.you} />
      </div>
    </Screen>
  );
}
