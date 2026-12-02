import { useMemo, useState } from 'react';
import { BadgeCheck, Check, Cpu, FileSearch, FolderLock, Gavel, MailQuestion, Megaphone, MessagesSquare, Radio, ScanSearch, ShieldCheck, XCircle } from 'lucide-react';
import type { PrivateState, PublicState } from '../../shared/types';
import { TIP_TEMPLATES } from '../../shared/types';
import { send } from '../net';
import { sfx } from '../audio';
import { Eyebrow, Panel, PlayerStrip, Screen, cx } from '../ui';

const PROMPTS = [
  'Who pushed hardest for the wrong answer?',
  'Whose story changed between missions?',
  'Who was on the team when it failed?',
  'Which intercept do you trust — and why?',
  'Who stayed suspiciously quiet?',
  'Ask everyone to repeat the intel they held.',
];

type Tab = 'case' | 'files' | 'mine';

/** Public table talk: verified disclosures, anonymous tips and the auction result. */
function PublicFeed({ pub }: { pub: PublicState }) {
  const name = (id: string) => pub.players.find((p) => p.id === id)?.name ?? '???';
  const a = pub.auction;
  if (!pub.disclosures.length && !pub.tips.length && !a?.winnerId) return null;
  return (
    <div className="space-y-2">
      <div className="label flex items-center gap-2">
        <Megaphone size={12} /> Table talk
      </div>
      {a?.winnerId && (
        <div className="flex items-center gap-3 rounded-lg border border-warn/30 bg-warn/[0.06] px-4 py-3 text-sm">
          <Gavel size={15} className="shrink-0 text-warn" />
          <span>
            <b>{name(a.winnerId)}</b> won the intel auction for {a.price} pt{a.price > 1 ? 's' : ''}. Ask them what they bought.
          </span>
        </div>
      )}
      {pub.disclosures.map((d) => (
        <div key={d.id} className="enter flex items-start gap-3 rounded-lg border border-ok/35 bg-ok/[0.06] px-4 py-3">
          <BadgeCheck size={16} className="mt-0.5 shrink-0 text-ok" />
          <div>
            <div className="label text-ok">HQ-verified · from {name(d.playerId)}’s own file</div>
            <div className="mt-0.5 font-mono text-[13px] text-ink-100">“{d.text}”</div>
          </div>
        </div>
      ))}
      {pub.tips.map((t) => (
        <div key={t.id} className="enter flex items-start gap-3 rounded-lg border border-dashed border-ink-500/50 bg-navy-800/50 px-4 py-3">
          <MailQuestion size={16} className="mt-0.5 shrink-0 text-ink-300" />
          <div>
            <div className="label">Anonymous tip · unverified</div>
            <div className="mt-0.5 text-sm italic text-ink-100">“{t.text}”</div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Publish one line of your own mission file, stamped genuine by HQ. */
function DisclosePanel({ priv }: { priv: PrivateState }) {
  const [pick, setPick] = useState<number | null>(null);
  const lines = priv.disclosable ?? [];
  return (
    <div className="rounded-xl border border-ok/30 bg-ok/[0.04] p-5">
      <div className="label mb-1 flex items-center gap-2 text-ok">
        <BadgeCheck size={12} /> Verified disclosure · once per game
      </div>
      <p className="mb-3 text-xs leading-relaxed text-ink-300">Publish one line of your own file. HQ stamps it as genuine — but everyone will notice what you chose not to show.</p>
      {priv.disclosed ? (
        <div className="text-sm text-ink-300">You already disclosed.</div>
      ) : lines.length ? (
        <>
          <div className="space-y-1.5">
            {lines.map((l, i) => (
              <button key={i} className="choice w-full py-2 text-left font-mono text-[12px]" data-on={pick === i} onClick={() => (sfx('click'), setPick(i))}>
                {l}
              </button>
            ))}
          </div>
          <button className="btn btn-ghost mt-3 w-full py-3 text-[11px]" disabled={pick === null} onClick={() => pick !== null && (sfx('confirm'), send({ t: 'disclose', index: pick }))}>
            Publish with HQ stamp
          </button>
        </>
      ) : (
        <div className="text-sm text-ink-500">Nothing in your file to disclose.</div>
      )}
    </div>
  );
}

/** One anonymous tip per player — agents can share suspicion safely, the traitor can frame. */
function TipPanel({ pub, priv }: { pub: PublicState; priv: PrivateState }) {
  const [target, setTarget] = useState<string | null>(null);
  const [tpl, setTpl] = useState(0);
  const others = pub.players.filter((p) => p.id !== priv.you);
  const preview = TIP_TEMPLATES[tpl].replace('{X}', others.find((p) => p.id === target)?.name ?? '…');
  return (
    <div className="rounded-xl border border-dashed border-ink-500/50 bg-navy-800/40 p-5">
      <div className="label mb-1 flex items-center gap-2">
        <MailQuestion size={12} /> Anonymous tip · once per game
      </div>
      {priv.tipped ? (
        <div className="text-sm text-ink-300">Your tip is on the board. Nobody knows it was you.</div>
      ) : (
        <>
          <div className="mb-2 mt-2 grid grid-cols-2 gap-1.5">
            {others.map((p) => (
              <button key={p.id} className="choice py-1.5 text-xs" data-on={target === p.id} onClick={() => (sfx('click'), setTarget(p.id))}>
                {p.name}
              </button>
            ))}
          </div>
          <div className="space-y-1">
            {TIP_TEMPLATES.map((t, i) => (
              <button key={t} className="choice w-full py-1.5 text-left text-xs" data-on={tpl === i} onClick={() => (sfx('click'), setTpl(i))}>
                {t.replace('{X}', '…')}
              </button>
            ))}
          </div>
          <div className="mt-3 rounded-md bg-black/20 px-3 py-2 text-center text-xs italic text-ink-300">“{preview}”</div>
          <button className="btn btn-ghost mt-2 w-full py-3 text-[11px]" disabled={!target} onClick={() => target && (sfx('confirm'), send({ t: 'tip', target, template: tpl }))}>
            Post anonymously
          </button>
        </>
      )}
    </div>
  );
}

/** Use your one-shot gadget (agents) or review the gadget registry (traitor). */
function GadgetConsole({ pub, priv }: { pub: PublicState; priv: PrivateState }) {
  const g = priv.gadget;
  const [target, setTarget] = useState<string | null>(null);
  const [mission, setMission] = useState(0);
  if (priv.registry)
    return (
      <div className="rounded-xl border border-signal-red/35 bg-signal-red/[0.06] p-5">
        <div className="label mb-2 flex items-center gap-2 text-signal-red">
          <Cpu size={12} /> Gadget registry · traitor eyes only
        </div>
        <ul className="space-y-1 font-mono text-[12.5px] text-ink-100">
          {priv.registry.map((r) => (
            <li key={r}>› {r}</li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-ink-500">Bluff: claim a gadget, invent a result, or call a real holder a liar.</p>
      </div>
    );
  if (!g) return null;
  const others = pub.players.filter((p) => p.id !== priv.you);
  return (
    <div className="glass-strong corner rounded-xl p-5">
      <div className="mb-1 flex items-center justify-between">
        <span className="label flex items-center gap-2 text-signal-blue">
          <Cpu size={12} /> Your gadget
        </span>
        <span className={cx('font-mono text-[10px] tracking-[0.2em]', g.used || g.needs === 'none' ? 'text-ink-500' : 'text-ok')}>
          {g.needs === 'none' ? 'PASSIVE' : g.used ? 'USED' : 'READY'}
        </span>
      </div>
      <div className="display text-lg font-bold">{g.name}</div>
      <p className="mt-1 text-sm text-ink-300">{g.text}</p>
      {g.result ? (
        <div className="enter mt-4 rounded-lg border border-signal-blue/40 bg-signal-blue/10 p-3 font-mono text-[13px] leading-relaxed text-ink-100">{g.result}</div>
      ) : g.needs !== 'none' ? (
        <div className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {others.map((p) => (
              <button key={p.id} className="choice py-2 text-sm" data-on={target === p.id} onClick={() => (sfx('click'), setTarget(p.id))}>
                {p.name}
              </button>
            ))}
          </div>
          {g.needs === 'player+mission' && (
            <div className="grid grid-cols-2 gap-2">
              {pub.reports.map((r) => (
                <button key={r.index} className="choice py-2 text-xs" data-on={mission === r.index} onClick={() => (sfx('click'), setMission(r.index))}>
                  M{r.index + 1} · {r.title}
                </button>
              ))}
            </div>
          )}
          <button
            className="btn btn-primary w-full py-3 text-[11px]"
            disabled={!target}
            onClick={() => {
              if (!target) return;
              sfx('decrypt');
              send({ t: 'gadget', target, mission });
            }}
          >
            Activate {g.name}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function Investigation({ pub, priv }: { pub: PublicState; priv: PrivateState }) {
  const [tab, setTab] = useState<Tab>('case');
  const acked = pub.players.find((p) => p.id === priv.you)?.done;
  const ready = pub.players.filter((p) => p.done).length;
  const prompts = useMemo(() => [...PROMPTS].sort(() => Math.random() - 0.5).slice(0, 3), []);
  const fails = pub.reports.filter((r) => !r.success).length;
  const show = (k: Tab) => cx(tab !== k && 'hidden', 'lg:block');

  return (
    <Screen>
      <div className="enter mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <Eyebrow>
            <FileSearch size={12} /> Investigation · discuss out loud
          </Eyebrow>
          <h1 className="headline mt-2 text-4xl sm:text-5xl">Find the traitor</h1>
        </div>
        <div className="flex gap-2">
          {pub.reports.map((r) => (
            <span
              key={r.index}
              className={cx('flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium', r.success ? 'border-ok/30 bg-ok/10 text-ok' : 'border-signal-red/30 bg-signal-red/10 text-signal-red')}
            >
              {r.success ? <Check size={12} /> : <XCircle size={12} />} M{r.index + 1} {r.success ? 'Success' : 'Failed'}
            </span>
          ))}
        </div>
      </div>

      {/* tabs (mobile only) */}
      <div className="mb-5 grid grid-cols-3 gap-1 rounded-lg border hairline bg-navy-800/50 p-1 lg:hidden">
        {(
          [
            ['case', 'Intel', Radio],
            ['files', 'Files', FolderLock],
            ['mine', 'Act', ShieldCheck],
          ] as const
        ).map(([k, label, Icon]) => (
          <button
            key={k}
            className={cx('flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-medium transition', tab === k ? 'bg-navy-600 text-white' : 'text-ink-500 hover:text-ink-100')}
            onClick={() => (sfx('click'), setTab(k))}
          >
            <Icon size={13} /> {label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <div className="space-y-6">
          {/* intel */}
          <section className={cx('stagger space-y-3', show('case'))}>
            <div className="label flex items-center justify-between">
              <span className="flex items-center gap-2">
                <Radio size={12} /> Intercepted intel
              </span>
              <span className={fails ? 'text-signal-red/80' : 'text-ok/80'}>{fails === 0 ? 'All genuine' : `${fails} intercept${fails > 1 ? 's' : ''} forged`}</span>
            </div>
            {pub.intel.map((c) =>
              c.kind === 'sweep' ? (
                <div key={c.id} className="relative overflow-hidden rounded-xl border border-warn/35 bg-gradient-to-r from-warn/[0.08] to-transparent p-5">
                  <div className="relative flex items-start gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-warn/15 text-warn">
                      <ScanSearch size={15} />
                    </span>
                    <div>
                      <div className="label mb-1 text-warn">Genuine · cannot be forged</div>
                      <div className="font-mono text-[13.5px] leading-relaxed text-ink-100">{c.text}</div>
                    </div>
                  </div>
                </div>
              ) : (
                <div key={c.id} className="relative overflow-hidden rounded-xl border border-signal-blue/30 bg-gradient-to-r from-signal-blue/[0.09] to-transparent p-5">
                  <div className="scanbar opacity-40" />
                  <div className="relative flex items-start gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-signal-blue/15 text-signal-blue">
                      <Radio size={15} />
                    </span>
                    <div>
                      <div className="label mb-1 text-signal-blue">Intercept · {fails ? 'could be forged' : 'genuine'}</div>
                      <div className="font-mono text-[13.5px] leading-relaxed text-ink-100">{c.text}</div>
                    </div>
                  </div>
                </div>
              ),
            )}
            <PublicFeed pub={pub} />
            <p className="text-xs leading-relaxed text-ink-500">
              Successful missions earn a genuine intercept. Each failed mission let the traitor forge one — but also produced a genuine counter-intel sweep.
            </p>
            <Panel className="mt-4 p-5">
              <div className="label mb-3 flex items-center gap-2">
                <MessagesSquare size={12} /> Interrogation prompts
              </div>
              <ul className="space-y-2 text-sm text-ink-300">
                {prompts.map((p) => (
                  <li key={p} className="border-l-2 border-signal-blue/40 pl-3">
                    {p}
                  </li>
                ))}
              </ul>
            </Panel>
          </section>

          {/* my notes */}
          <section className={cx('stagger space-y-3', show('mine'))}>
            <GadgetConsole pub={pub} priv={priv} />
            <DisclosePanel priv={priv} />
            <TipPanel pub={pub} priv={priv} />
            <div className={cx('rounded-xl border p-5', priv.role === 'traitor' ? 'border-signal-red/35 bg-signal-red/[0.06]' : 'border-signal-blue/25 bg-signal-blue/[0.05]')}>
              <div className="flex items-center justify-between">
                <div className="label">Private case file</div>
                <span className={cx('font-display text-sm font-bold tracking-[0.14em]', priv.role === 'traitor' ? 'text-signal-red' : 'text-signal-blue')}>{priv.role?.toUpperCase()}</span>
              </div>
              {priv.notes?.length ? (
                <ul className="mt-3 space-y-2 font-mono text-[12.5px] leading-relaxed text-ink-100">
                  {priv.notes.map((n, i) => (
                    <li key={i}>› {n}</li>
                  ))}
                </ul>
              ) : (
                <div className="mt-3 text-sm text-ink-500">No private notes.</div>
              )}
              <div className="mt-4 border-t hairline pt-3 text-xs text-ink-500">Directive: {priv.directive}</div>
            </div>
          </section>
        </div>

        {/* files */}
        <section className={cx('stagger space-y-4', show('files'))}>
          <div className="label flex items-center gap-2">
            <FolderLock size={12} /> Mission files
          </div>
          {pub.reports.map((r) => (
            <Panel key={r.index} className="overflow-hidden">
              <div className="panel-head">
                <div>
                  <div className="label">
                    Mission {r.index + 1} · {r.category}
                    {r.modifier && <span className="text-warn"> · {r.modifier}</span>}
                  </div>
                  <div className="display mt-1 font-semibold">{r.title}</div>
                </div>
                <span className={cx('rounded px-2 py-1 font-mono text-[10px] tracking-[0.15em]', r.success ? 'bg-ok/15 text-ok' : 'bg-signal-red/15 text-signal-red')}>{r.success ? 'SUCCESS' : 'FAILED'}</span>
              </div>
              <div className="p-5">
                <p className="text-sm text-ink-100">{r.headline}</p>
                <ul className="mt-3 space-y-1 text-[13px] text-ink-300">
                  {r.facts.map((f, i) => (
                    <li key={i}>— {f}</li>
                  ))}
                </ul>
                <div className="mt-4 space-y-2">
                  {r.evidence.map((e, i) => (
                    <div key={i} className="rounded-md border border-warn/25 bg-warn/[0.06] px-3 py-2 text-[13px] text-ink-100">
                      <span className="label mr-2 text-warn">Evidence</span>
                      {e}
                    </div>
                  ))}
                </div>
              </div>
            </Panel>
          ))}
        </section>
      </div>

      <div className="sticky bottom-4 z-20 mt-8 space-y-4">
        <button
          className="btn btn-danger w-full py-4 shadow-2xl"
          disabled={acked}
          onClick={() => {
            sfx('confirm');
            send({ t: 'ack' });
          }}
        >
          {acked ? (
            <>
              <Check size={16} /> Ready · {ready}/{pub.players.length} — vote opens when all are ready
            </>
          ) : (
            `Ready to vote · ${ready}/${pub.players.length}`
          )}
        </button>
      </div>
      <div className="mt-4">
        <PlayerStrip pub={pub} you={priv.you} />
      </div>
    </Screen>
  );
}
