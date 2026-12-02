import type {
  Category,
  Cell,
  Engine,
  GlyphSet,
  MissionAction,
  MissionPriv,
  MissionPub,
  OpStage,
} from '../shared/types.ts';
import { dur, pick, plurality, rint, shuffle } from './util.ts';

/* ------------------------------------------------------------------ */
/* Engine contract                                                     */
/* ------------------------------------------------------------------ */

export interface MissionCtx {
  ids: string[]; // seat order
  traitorId: string;
  name: (id: string) => string;
  connected: (id: string) => boolean;
  now: () => number;
}

export interface Outcome {
  success: boolean;
  headline: string;
  facts: string[];
  evidence: string[];
  notes: Record<string, string>; // per player, for the post-game breakdown
  objectiveDone: Record<string, boolean>; // personal mission objectives (allocation)
  privateNotes?: Record<string, string[]>; // shown only to that player during the investigation
  /** Ground truth about each player's conduct — revealed by the Wiretap gadget / Body-cam modifier. */
  wiretap: Record<string, string>;
  /** Hidden fact revealed only on the results screen (e.g. an equipment malfunction). */
  secret?: string;
}

/** Chance that a field operation fails from equipment malfunction (gives the traitor deniability). */
export const MALFUNCTION_RATE = () => Number(process.env.MALFUNCTION_RATE ?? 0.15);

export interface MissionEngine {
  pub(): MissionPub;
  priv(id: string): MissionPriv;
  act(id: string, action: MissionAction): string | null; // error text or null
  done(id: string): boolean;
  tick(now: number): boolean; // true when public state changed
  complete(): boolean;
  forceFinish(): void;
  resolve(): Outcome;
}

export interface Template {
  id: string;
  title: string;
  codename: string;
  category: Category;
  engine: Engine;
  brief: string;
  steps: string[];
  traitorHint: string;
  create: (ctx: MissionCtx) => MissionEngine;
}

const isObj = (a: unknown): a is Record<string, unknown> => typeof a === 'object' && a !== null;

/* ------------------------------------------------------------------ */
/* 1. DEDUCTION — distributed eliminations, plurality decision          */
/* ------------------------------------------------------------------ */

interface DeductionCfg {
  prompt: string;
  options: { label: string; tone: string }[];
  clue: (label: string) => string;
}

function deduction(cfg: DeductionCfg) {
  return (ctx: MissionCtx): MissionEngine => {
    const options = cfg.options.map((o, i) => ({ id: `o${i}`, label: o.label, tone: o.tone }));
    const answer = pick(options);
    const wrong = shuffle(options.filter((o) => o !== answer));
    const agents = shuffle(ctx.ids.filter((id) => id !== ctx.traitorId));
    const clues = new Map<string, string[]>(agents.map((a) => [a, []]));
    // Every wrong option is eliminated by at least one agent.
    wrong.forEach((o, i) => clues.get(agents[i % agents.length])!.push(o.label));
    // Agents holding a single clue get a corroborating duplicate (redundancy helps agents spot lies).
    for (const a of agents) {
      const mine = clues.get(a)!;
      if (mine.length < 2) {
        const extra = wrong.find((o) => !mine.includes(o.label));
        if (extra) mine.push(extra.label);
      }
    }
    const coverWrong = pick(wrong);
    const votes = new Map<string, string>();
    const label = (oid: string) => options.find((o) => o.id === oid)?.label ?? '—';

    return {
      pub: () => ({ engine: 'deduction', prompt: cfg.prompt, options }),
      priv: (id) =>
        id === ctx.traitorId
          ? {
              engine: 'deduction',
              clues: [],
              answer: answer.id,
              cover: `${cfg.clue(answer.label)} ${cfg.clue(coverWrong.label)}`,
              myVote: votes.get(id),
            }
          : { engine: 'deduction', clues: clues.get(id)!.map(cfg.clue), myVote: votes.get(id) },
      act(id, action) {
        if (!isObj(action) || typeof (action as { vote?: unknown }).vote !== 'string') return 'Invalid vote';
        const v = (action as { vote: string }).vote;
        if (!options.some((o) => o.id === v)) return 'Unknown option';
        if (votes.has(id)) return 'Vote already locked';
        votes.set(id, v);
        return null;
      },
      done: (id) => votes.has(id),
      tick: () => false,
      complete: () => ctx.ids.every((id) => votes.has(id) || !ctx.connected(id)),
      forceFinish: () => {},
      resolve() {
        const chosen = plurality([...votes.values()]);
        const success = chosen === answer.id;
        const notes: Record<string, string> = {};
        for (const id of ctx.ids) notes[id] = votes.has(id) ? `Voted ${label(votes.get(id)!)}` : 'Did not vote';
        return {
          success,
          headline: chosen
            ? `Team locked ${label(chosen)} — correct answer: ${answer.label}`
            : `No consensus — the system locked out. Correct answer: ${answer.label}`,
          facts: ctx.ids.map((id) => `${ctx.name(id)} → ${votes.has(id) ? label(votes.get(id)!) : 'no vote'}`),
          evidence: [`Every agent's intel was genuine. Anyone who claimed "${answer.label}" was a decoy lied.`],
          notes,
          objectiveDone: {},
          privateNotes: Object.fromEntries(
            ctx.ids.map((id) => [
              id,
              id === ctx.traitorId
                ? [`You knew the answer was ${answer.label}.`]
                : clues.get(id)!.map((c) => `Your intel: ${cfg.clue(c)}`),
            ]),
          ),
          wiretap: Object.fromEntries(
            ctx.ids.map((id) => [
              id,
              id === ctx.traitorId
                ? 'held NO genuine intel — and was secretly told the correct answer'
                : `held genuine intel: ${clues.get(id)!.map((c) => `"${c}" is a decoy`).join(', ')}`,
            ]),
          ),
        };
      },
    };
  };
}

/* ------------------------------------------------------------------ */
/* 2. OPERATION — leader picks a team, approval, secret cards          */
/* ------------------------------------------------------------------ */

interface OperationCfg {
  variant: 'count' | 'outcome' | 'inspect';
  sizeBonus: number;
  vote: boolean;
  trace?: boolean; // blackout: sabotage traced to a pair of suspects
}

function operation(cfg: OperationCfg) {
  return (ctx: MissionCtx): MissionEngine => {
    const n = ctx.ids.length;
    const teamSize = Math.min(n - 1, (n === 4 ? 2 : 3) + cfg.sizeBonus);
    const leaders = shuffle(ctx.ids);
    let attempt = 1;
    let leaderId = leaders[0];
    let stage: OpStage = 'pick';
    let stageEndsAt = ctx.now() + dur(35000);
    let team: string[] = [];
    let autoApproved = !cfg.vote;
    const approvals = new Map<string, boolean>();
    let revealedApprovals: { id: string; approve: boolean }[] | null = null;
    const cards = new Map<string, 'secure' | 'sabotage'>();
    let inspectResult: { target: string; card: 'secure' | 'sabotage' } | undefined;
    const history: string[] = [];

    const setStage = (s: OpStage, ms: number) => {
      stage = s;
      stageEndsAt = ctx.now() + dur(ms);
    };
    const randomTeam = () => shuffle(ctx.ids).slice(0, teamSize);

    const lockTeam = (t: string[]) => {
      team = t;
      history.push(`Attempt ${attempt}: ${ctx.name(leaderId)} proposed ${t.map(ctx.name).join(', ')}`);
      if (autoApproved) setStage('execute', 22000);
      else setStage('approve', 20000);
    };

    const finishApproval = () => {
      for (const id of ctx.ids) if (!approvals.has(id)) approvals.set(id, true);
      revealedApprovals = ctx.ids.map((id) => ({ id, approve: approvals.get(id)! }));
      const yes = revealedApprovals.filter((a) => a.approve).length;
      if (yes * 2 > n) {
        history.push(`Approved ${yes}–${n - yes}`);
        setStage('execute', 22000);
      } else {
        history.push(`Rejected ${yes}–${n - yes}; command passed to the next leader (auto-approved)`);
        attempt = 2;
        leaderId = leaders[1];
        autoApproved = true;
        team = [];
        setStage('pick', 30000);
      }
    };

    const finishExecute = () => {
      for (const id of team) if (!cards.has(id)) cards.set(id, 'secure');
      if (cfg.variant === 'inspect' && team.some((t) => t !== leaderId)) setStage('inspect', 20000);
      else setStage('done', 0);
    };

    const autoAdvance = (now: number): boolean => {
      // Skip disconnected decision-makers immediately, otherwise honour stage timers.
      if (stage === 'pick' && (now >= stageEndsAt || !ctx.connected(leaderId))) {
        lockTeam(randomTeam());
        return true;
      }
      if (stage === 'approve' && (now >= stageEndsAt || ctx.ids.every((id) => approvals.has(id) || !ctx.connected(id)))) {
        finishApproval();
        return true;
      }
      if (stage === 'execute' && (now >= stageEndsAt || team.every((id) => cards.has(id) || !ctx.connected(id)))) {
        finishExecute();
        return true;
      }
      if (stage === 'inspect' && (now >= stageEndsAt || !ctx.connected(leaderId))) {
        setStage('done', 0);
        return true;
      }
      return false;
    };

    return {
      pub: () => ({
        engine: 'operation',
        stage,
        stageEndsAt,
        leaderId,
        teamSize,
        team,
        attempt,
        autoApproved,
        approvals: revealedApprovals,
        variant: cfg.variant,
      }),
      priv: (id) => ({
        engine: 'operation',
        canSabotage: id === ctx.traitorId,
        myApproval: approvals.get(id),
        myCard: cards.get(id),
        inspectResult: id === leaderId ? inspectResult : undefined,
      }),
      act(id, action) {
        if (!isObj(action)) return 'Invalid action';
        const a = action as Record<string, unknown>;
        if ('pick' in a) {
          if (stage !== 'pick' || id !== leaderId) return 'Only the team leader can pick now';
          const ids = a.pick;
          if (!Array.isArray(ids) || ids.length !== teamSize) return `Pick exactly ${teamSize} operatives`;
          const set = new Set(ids);
          if (set.size !== teamSize || ![...set].every((x) => typeof x === 'string' && ctx.ids.includes(x)))
            return 'Invalid team';
          lockTeam([...set] as string[]);
          return null;
        }
        if ('approve' in a) {
          if (stage !== 'approve') return 'Not voting on a team right now';
          if (approvals.has(id)) return 'Already voted';
          approvals.set(id, a.approve === true);
          return null;
        }
        if ('card' in a) {
          if (stage !== 'execute' || !team.includes(id)) return 'You are not on the operation team';
          if (cards.has(id)) return 'Card already played';
          if (a.card !== 'secure' && a.card !== 'sabotage') return 'Invalid card';
          if (a.card === 'sabotage' && id !== ctx.traitorId) return 'Agents cannot sabotage';
          cards.set(id, a.card);
          return null;
        }
        if ('inspect' in a) {
          if (stage !== 'inspect' || id !== leaderId) return 'Only the leader can inspect';
          const t = a.inspect;
          if (typeof t !== 'string' || !team.includes(t) || t === leaderId) return 'Inspect a teammate other than yourself';
          inspectResult = { target: t, card: cards.get(t) ?? 'secure' };
          setStage('done', 0);
          return null;
        }
        return 'Unknown action';
      },
      done: (id) => {
        if (stage === 'pick') return id !== leaderId;
        if (stage === 'approve') return approvals.has(id);
        if (stage === 'execute') return !team.includes(id) || cards.has(id);
        if (stage === 'inspect') return id !== leaderId;
        return true;
      },
      tick: (now) => {
        let changed = false;
        // loop because one transition can immediately enable another (e.g. disconnected leader)
        for (let i = 0; i < 4 && stage !== 'done' && autoAdvance(now); i++) changed = true;
        return changed;
      },
      complete: () => stage === 'done',
      forceFinish() {
        // Out of mission time: resolve whatever is pending with safe defaults.
        if (stage === 'pick') lockTeam(randomTeam());
        if (stage === 'approve') {
          for (const id of ctx.ids) if (!approvals.has(id)) approvals.set(id, true);
          revealedApprovals = ctx.ids.map((id) => ({ id, approve: approvals.get(id)! }));
          setStage('execute', 0);
        }
        if (stage === 'execute') finishExecute();
        stage = 'done';
      },
      resolve() {
        const sabotages = team.filter((id) => cards.get(id) === 'sabotage').length;
        // Equipment malfunction: public knowledge that it CAN happen gives the traitor deniability.
        const malfunction = team.length > 0 && sabotages === 0 && Math.random() < MALFUNCTION_RATE();
        const success = team.length > 0 && sabotages === 0 && !malfunction;
        const facts = [...history, `Team: ${team.map(ctx.name).join(', ') || '—'}`];
        if (revealedApprovals)
          facts.push(
            'Approval votes: ' +
              revealedApprovals.map((a) => `${ctx.name(a.id)} ${a.approve ? '✓' : '✗'}`).join(' · '),
          );
        const evidence: string[] = [];
        if (cfg.variant === 'count') evidence.push(`Failure signatures detected: ${sabotages + (malfunction ? 1 : 0)} (sabotage or malfunction)`);
        else evidence.push(success ? 'Operation clean — no interference detected.' : 'Operation compromised — cause unconfirmed.');
        if (cfg.variant === 'inspect' && inspectResult)
          evidence.push(`${ctx.name(leaderId)} privately inspected ${ctx.name(inspectResult.target)}'s card. Ask them what they saw.`);
        if (cfg.trace && !success && team.length > 1) {
          let pair: string[];
          if (sabotages > 0) {
            const others = team.filter((id) => id !== ctx.traitorId);
            pair = [ctx.traitorId, pick(others.length ? others : team)];
          } else pair = shuffle(team).slice(0, 2); // malfunction: the faulty kit was carried by two random members
          evidence.push(`Forensics traced the failure to kit carried by: ${pair.map(ctx.name).sort().join(' or ')}`);
        }
        const notes: Record<string, string> = {};
        const privateNotes: Record<string, string[]> = {};
        for (const id of ctx.ids) {
          privateNotes[id] = [];
          if (team.includes(id)) privateNotes[id].push(`You played ${cards.get(id) === 'sabotage' ? 'SABOTAGE' : 'SECURE'}.`);
          if (id === leaderId && inspectResult)
            privateNotes[id].push(
              `You inspected ${ctx.name(inspectResult.target)}: they played ${inspectResult.card.toUpperCase()}.`,
            );
        }
        for (const id of ctx.ids) {
          const parts: string[] = [];
          if (id === leaderId) parts.push('Led the final team');
          if (team.includes(id)) parts.push(`played ${cards.get(id) === 'sabotage' ? 'SABOTAGE' : 'SECURE'}`);
          else parts.push('Stayed at HQ');
          notes[id] = parts.join(', ');
        }
        return {
          success,
          headline: success
            ? 'The team completed the operation cleanly.'
            : team.length
              ? 'The operation failed — sabotage or equipment malfunction.'
              : 'The team never deployed.',
          facts,
          evidence,
          notes,
          objectiveDone: {},
          privateNotes,
          wiretap: Object.fromEntries(
            ctx.ids.map((id) => [id, team.includes(id) ? `was on the team and played ${cards.get(id) === 'sabotage' ? 'SABOTAGE' : 'SECURE'}` : 'stayed at HQ (not on the team)']),
          ),
          secret: malfunction ? 'This operation failed from a genuine equipment malfunction — nobody sabotaged it.' : undefined,
        };
      },
    };
  };
}

/* ------------------------------------------------------------------ */
/* 3. OBSERVATION — memorise your own sector, pool counts verbally     */
/* ------------------------------------------------------------------ */

const GLYPH_NAMES: Record<GlyphSet, string[]> = {
  shapes: ['circle', 'triangle', 'square', 'diamond'],
  crowd: ['courier', 'guard', 'civilian', 'officer'],
  vehicles: ['car', 'truck', 'aircraft', 'boat'],
  cipher: ['Δ', 'Σ', 'Ω', 'Ψ'],
};
const SECTORS = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];

function observation(cfg: { glyphSet: GlyphSet; grid: number; memorizeMs: number }) {
  return (ctx: MissionCtx): MissionEngine => {
    const target: Cell = { glyph: rint(4), color: pick(['red', 'blue'] as const) };
    const cells = cfg.grid * cfg.grid;
    const sectors = new Map<string, Cell[]>();
    const sectorName = new Map<string, string>();
    ctx.ids.forEach((id, i) => {
      sectorName.set(id, SECTORS[i]);
      sectors.set(
        id,
        Array.from({ length: cells }, () => ({ glyph: rint(4), color: rint(2) ? 'red' : 'blue' }) as Cell),
      );
    });
    const countIn = (id: string) =>
      sectors.get(id)!.filter((c) => c.glyph === target.glyph && c.color === target.color).length;
    const total = ctx.ids.reduce((s, id) => s + countIn(id), 0);
    const answers = new Map<string, number>();
    let stage: 'memorize' | 'answer' = 'memorize';
    let stageEndsAt = ctx.now() + dur(cfg.memorizeMs);
    const tname = `${target.color.toUpperCase()} ${GLYPH_NAMES[cfg.glyphSet][target.glyph].toUpperCase()}`;

    return {
      pub: () => ({
        engine: 'observation',
        stage,
        stageEndsAt,
        question: `How many ${tname}S are there across ALL sectors combined?`,
        glyphSet: cfg.glyphSet,
        target,
        gridSize: cfg.grid,
      }),
      priv: (id) => ({
        engine: 'observation',
        sectorName: sectorName.get(id)!,
        sector: stage === 'memorize' ? sectors.get(id) : undefined,
        trueTotal: id === ctx.traitorId ? total : undefined,
        myAnswer: answers.get(id),
      }),
      act(id, action) {
        if (stage !== 'answer') return 'Memorise first';
        const v = isObj(action) ? (action as { answer?: unknown }).answer : undefined;
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 99) return 'Enter a number 0–99';
        if (answers.has(id)) return 'Answer already locked';
        answers.set(id, v);
        return null;
      },
      done: (id) => stage === 'answer' && answers.has(id),
      tick(now) {
        if (stage === 'memorize' && now >= stageEndsAt) {
          stage = 'answer';
          stageEndsAt = 0;
          return true;
        }
        return false;
      },
      complete: () => stage === 'answer' && ctx.ids.every((id) => answers.has(id) || !ctx.connected(id)),
      forceFinish: () => {},
      resolve() {
        const chosen = plurality([...answers.values()]);
        const success = chosen === total;
        const revealed = shuffle(ctx.ids).slice(0, 2);
        const notes: Record<string, string> = {};
        for (const id of ctx.ids)
          notes[id] = `Sector ${sectorName.get(id)} held ${countIn(id)} · answered ${answers.get(id) ?? '—'}`;
        return {
          success,
          headline: `True total: ${total} ${tname}S. Team answer: ${chosen ?? 'no consensus'}.`,
          facts: ctx.ids.map((id) => `${ctx.name(id)} (Sector ${sectorName.get(id)}) answered ${answers.get(id) ?? '—'}`),
          evidence: revealed.map(
            (id) => `Recovered footage: Sector ${sectorName.get(id)} (${ctx.name(id)}) actually held ${countIn(id)}.`,
          ),
          notes,
          objectiveDone: {},
          privateNotes: Object.fromEntries(
            ctx.ids.map((id) => [id, [`Your sector (${sectorName.get(id)}) held ${countIn(id)} ${tname}S.`]]),
          ),
          wiretap: Object.fromEntries(
            ctx.ids.map((id) => [id, `really saw ${countIn(id)} in Sector ${sectorName.get(id)} and answered ${answers.get(id) ?? 'nothing'}`]),
          ),
        };
      },
    };
  };
}

/* ------------------------------------------------------------------ */
/* 4. ALLOCATION — secret contributions vs personal objectives         */
/* ------------------------------------------------------------------ */

type ObjKind = 'keep1' | 'keep2' | 'all' | 'exact2';
const OBJ_TEXT: Record<ObjKind, string> = {
  keep1: 'Keep at least 1 unit for yourself (commit 2 or less).',
  keep2: 'Keep at least 2 units for yourself (commit 1 or less).',
  all: 'Prove your loyalty: commit all 3 units.',
  exact2: 'Commit exactly 2 units — no more, no less.',
};
const OBJ_OK: Record<ObjKind, (c: number) => boolean> = {
  keep1: (c) => c <= 2,
  keep2: (c) => c <= 1,
  all: (c) => c === 3,
  exact2: (c) => c === 2,
};

function allocation(cfg: { resource: string; slack: number; pool: ObjKind[] }) {
  return (ctx: MissionCtx): MissionEngine => {
    const agents = ctx.ids.filter((id) => id !== ctx.traitorId);
    const target = agents.length * 3 - cfg.slack;
    const objectives = new Map<string, ObjKind>(agents.map((a) => [a, pick(cfg.pool)]));
    const commits = new Map<string, number>();
    return {
      pub: () => ({ engine: 'allocation', target, maxEach: 3, resource: cfg.resource }),
      priv: (id) => ({
        engine: 'allocation',
        objective:
          id === ctx.traitorId
            ? `Make the pool fall short of ${target}. Contributions are anonymous — only the total and a ledger summary are published.`
            : `Personal directive (+1 pt): ${OBJ_TEXT[objectives.get(id)!]}`,
        myCommit: commits.get(id),
      }),
      act(id, action) {
        const v = isObj(action) ? (action as { commit?: unknown }).commit : undefined;
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 3) return 'Commit 0–3';
        if (commits.has(id)) return 'Already committed';
        commits.set(id, v);
        return null;
      },
      done: (id) => commits.has(id),
      tick: () => false,
      complete: () => ctx.ids.every((id) => commits.has(id) || !ctx.connected(id)),
      forceFinish: () => {},
      resolve() {
        // Players who never committed keep everything (0).
        const totalCommitted = ctx.ids.reduce((s, id) => s + (commits.get(id) ?? 0), 0);
        const success = totalCommitted >= target;
        const hist = [3, 2, 1, 0]
          .map((v) => ({ v, n: ctx.ids.filter((id) => (commits.get(id) ?? 0) === v).length }))
          .filter((h) => h.n > 0)
          .map((h) => `${h.v} ${cfg.resource} × ${h.n}`);
        const objectiveDone: Record<string, boolean> = {};
        const notes: Record<string, string> = {};
        for (const id of ctx.ids) {
          const c = commits.get(id) ?? 0;
          if (id !== ctx.traitorId) objectiveDone[id] = OBJ_OK[objectives.get(id)!](c);
          notes[id] =
            id === ctx.traitorId
              ? `Committed ${c}`
              : `Committed ${c} · directive "${OBJ_TEXT[objectives.get(id)!]}" ${objectiveDone[id] ? 'met' : 'missed'}`;
        }
        return {
          success,
          headline: `Pool reached ${totalCommitted} / ${target} ${cfg.resource}.`,
          facts: [`Target: ${target}`, `Committed: ${totalCommitted}`],
          evidence: [`Ledger summary (anonymous): ${hist.join(' · ')}`, 'Some agents had personal directives to hold units back.'],
          notes,
          objectiveDone,
          privateNotes: Object.fromEntries(
            ctx.ids.map((id) => [
              id,
              [
                `You committed ${commits.get(id) ?? 0} ${cfg.resource}.`,
                ...(id === ctx.traitorId ? [] : [`Your directive was: ${OBJ_TEXT[objectives.get(id)!]}`]),
              ],
            ]),
          ),
          wiretap: Object.fromEntries(
            ctx.ids.map((id) => [
              id,
              id === ctx.traitorId
                ? `committed ${commits.get(id) ?? 0} and had NO personal directive`
                : `committed ${commits.get(id) ?? 0}; personal directive was "${OBJ_TEXT[objectives.get(id)!]}"`,
            ]),
          ),
        };
      },
    };
  };
}

/* ------------------------------------------------------------------ */
/* 5. RELAY — each link applies a private transformation              */
/* ------------------------------------------------------------------ */

export const CIPHER = ['Δ', 'Σ', 'Ω', 'Ψ', 'Φ', 'Λ'];
type RuleKind = 'reverse' | 'rotl' | 'rotr' | 'swap' | 'shift';
const RULE_TEXT: Record<RuleKind, string> = {
  reverse: 'Reverse the whole sequence.',
  rotl: 'Move the FIRST symbol to the end.',
  rotr: 'Move the LAST symbol to the front.',
  swap: 'Swap the first and last symbols.',
  shift: 'Advance every symbol one step in the key (Δ→Σ→Ω→Ψ→Φ→Λ→Δ).',
};
const RULE_FN: Record<RuleKind, (s: number[]) => number[]> = {
  reverse: (s) => s.slice().reverse(),
  rotl: (s) => [...s.slice(1), s[0]],
  rotr: (s) => [s[s.length - 1], ...s.slice(0, -1)],
  swap: (s) => {
    const a = s.slice();
    [a[0], a[a.length - 1]] = [a[a.length - 1], a[0]];
    return a;
  },
  shift: (s) => s.map((x) => (x + 1) % CIPHER.length),
};
const fmt = (s: number[] | undefined) => (s ? s.map((x) => CIPHER[x]).join(' ') : '—');

function relay(cfg: { length: number; stepMs: number }) {
  return (ctx: MissionCtx): MissionEngine => {
    const order = shuffle(ctx.ids);
    const rules = new Map<string, RuleKind>();
    const ruleBag = shuffle(Object.keys(RULE_TEXT) as RuleKind[]);
    order.forEach((id, i) => rules.set(id, ruleBag[i % ruleBag.length]));
    const original = Array.from({ length: cfg.length }, () => rint(CIPHER.length));
    let expected = original;
    for (const id of order) expected = RULE_FN[rules.get(id)!](expected);
    const incoming = new Map<string, number[]>([[order[0], original]]);
    const sent = new Map<string, number[]>();
    let step = 0;
    let stepEndsAt = ctx.now() + dur(cfg.stepMs);

    const transmit = (id: string, seq: number[]) => {
      sent.set(id, seq);
      step++;
      if (step < order.length) {
        incoming.set(order[step], seq);
        stepEndsAt = ctx.now() + dur(cfg.stepMs);
      }
    };

    return {
      pub: () => ({ engine: 'relay', order, step, stepEndsAt, length: cfg.length, alphabet: CIPHER.length }),
      priv: (id) => ({
        engine: 'relay',
        position: order.indexOf(id),
        rule: RULE_TEXT[rules.get(id)!],
        incoming: incoming.get(id),
        sent: sent.get(id),
      }),
      act(id, action) {
        if (step >= order.length || order[step] !== id) return 'It is not your turn to transmit';
        const seq = isObj(action) ? (action as { send?: unknown }).send : undefined;
        if (
          !Array.isArray(seq) ||
          seq.length !== cfg.length ||
          !seq.every((x) => Number.isInteger(x) && x >= 0 && x < CIPHER.length)
        )
          return 'Invalid sequence';
        transmit(id, seq as number[]);
        return null;
      },
      done: (id) => sent.has(id),
      tick(now) {
        if (step < order.length && (now >= stepEndsAt || !ctx.connected(order[step]))) {
          const id = order[step];
          transmit(id, incoming.get(id)!); // timed out: forwarded unchanged
          return true;
        }
        return false;
      },
      complete: () => step >= order.length,
      forceFinish() {
        while (step < order.length) transmit(order[step], incoming.get(order[step])!);
      },
      resolve() {
        const final = sent.get(order[order.length - 1]);
        const success = !!final && final.join() === expected.join();
        const link = pick(order);
        const notes: Record<string, string> = {};
        order.forEach((id, i) => {
          const ok = RULE_FN[rules.get(id)!](incoming.get(id) ?? []).join() === (sent.get(id) ?? []).join();
          notes[id] = `Link ${i + 1}: ${ok ? 'transformed correctly' : 'transmission did NOT match their rule'}`;
        });
        return {
          success,
          headline: `HQ expected ${fmt(expected)} — received ${fmt(final)}.`,
          facts: [`Chain: ${order.map(ctx.name).join(' → ')}`, `Original code: ${fmt(original)}`],
          evidence: [
            `Intercepted log — Link ${order.indexOf(link) + 1} (${ctx.name(link)}), rule "${RULE_TEXT[rules.get(link)!]}": received ${fmt(incoming.get(link))}, sent ${fmt(sent.get(link))}.`,
          ],
          notes,
          objectiveDone: {},
          privateNotes: Object.fromEntries(
            order.map((id, i) => [
              id,
              [
                `You were link ${i + 1}. Rule: ${RULE_TEXT[rules.get(id)!]}`,
                `You received ${fmt(incoming.get(id))} and sent ${fmt(sent.get(id))}.`,
              ],
            ]),
          ),
          wiretap: Object.fromEntries(
            order.map((id) => [
              id,
              `as link ${order.indexOf(id) + 1} (rule: ${RULE_TEXT[rules.get(id)!]}) received ${fmt(incoming.get(id))} and sent ${fmt(sent.get(id))} — ${notes[id].includes('NOT') ? 'did NOT follow the rule' : 'followed the rule'}`,
            ]),
          ),
        };
      },
    };
  };
}

/* ------------------------------------------------------------------ */
/* Template catalogue (16)                                           */
/* ------------------------------------------------------------------ */

const DEDUCE_STEPS = [
  'Read your private intel — each agent holds genuine eliminations.',
  'Share what you know. The traitor holds no real intel and must improvise.',
  'Lock your vote. The plurality choice is executed; a tie fails.',
];
const DEDUCE_HINT = 'The traitor knows the true answer and will try to steer the team away with fake intel.';

const OP_STEPS = (extra?: string) => [
  'The leader proposes a team for the operation.',
  'Everyone votes to approve. A rejected team passes command to the next leader (auto-approved).',
  'Team members secretly play SECURE or SABOTAGE.',
  ...(extra ? [extra] : []),
];
const OP_HINT =
  'If the traitor is on the team, they can secretly play SABOTAGE. Field kit also fails by itself ~15% of the time — not every failure is betrayal.';

const OBS_STEPS = [
  'Each player sees a different sector — memorise it before it disappears.',
  'Pool your counts out loud and agree on a total.',
  'Lock your answer. The plurality answer must be exactly right.',
];
const OBS_HINT = 'The traitor sees the true total and can misreport their own sector count.';

const ALLOC_STEPS = [
  'Each player holds 3 units and secretly commits 0–3 to the shared pool.',
  'The pool must reach the target. Only the total and an anonymous ledger are revealed.',
  'Agents have personal directives that may tempt them to hold back.',
];
const ALLOC_HINT = 'The traitor can quietly commit nothing — but greedy agents create cover.';

const RELAY_STEPS = [
  'A code travels down the chain, one player at a time.',
  'Each link applies its own secret transformation rule before passing it on.',
  'The final link transmits to HQ. One mistake anywhere breaks the code.',
];
const RELAY_HINT = 'The traitor can alter the code when it passes through them.';

export const TEMPLATES: Template[] = [
  {
    id: 'wire',
    title: 'Cut the Wire',
    codename: 'OP. LIVEWIRE',
    category: 'Logic',
    engine: 'deduction',
    brief: 'A device is armed in the embassy basement. Six wires. One disarms it.',
    steps: DEDUCE_STEPS,
    traitorHint: DEDUCE_HINT,
    create: deduction({
      prompt: 'Which wire disarms the device?',
      options: [
        { label: 'Red', tone: '#e5484d' },
        { label: 'Blue', tone: '#3e8bff' },
        { label: 'Green', tone: '#3ecf8e' },
        { label: 'Amber', tone: '#f5b041' },
        { label: 'White', tone: '#e8ecf4' },
        { label: 'Violet', tone: '#a78bfa' },
      ],
      clue: (l) => `Telemetry: the ${l} wire is a decoy.`,
    }),
  },
  {
    id: 'safehouse',
    title: 'Safehouse Locator',
    codename: 'OP. NIGHTHARBOR',
    category: 'Logic',
    engine: 'deduction',
    brief: 'Our asset is hiding in one of six cities. Five of the safehouses are burned.',
    steps: DEDUCE_STEPS,
    traitorHint: DEDUCE_HINT,
    create: deduction({
      prompt: 'Which city hides the real safehouse?',
      options: ['Lisbon', 'Oslo', 'Prague', 'Tallinn', 'Valletta', 'Zagreb'].map((l) => ({ label: l, tone: '#3e8bff' })),
      clue: (l) => `Surveillance confirms ${l} is compromised.`,
    }),
  },
  {
    id: 'courier',
    title: 'The Courier',
    codename: 'OP. MICROFILM',
    category: 'Mystery',
    engine: 'deduction',
    brief: 'A microfilm changed hands at the opera gala. Six guests. One carrier.',
    steps: DEDUCE_STEPS,
    traitorHint: DEDUCE_HINT,
    create: deduction({
      prompt: 'Who is carrying the microfilm?',
      options: ['The Florist', 'The Cellist', 'The Diplomat', 'The Chauffeur', 'The Sommelier', 'The Archivist'].map(
        (l) => ({ label: l, tone: '#e5484d' }),
      ),
      clue: (l) => `${l} has a verified alibi for the drop.`,
    }),
  },
  {
    id: 'frequency',
    title: 'Intercepted Frequency',
    codename: 'OP. STATIC',
    category: 'Mystery',
    engine: 'deduction',
    brief: 'The enemy is broadcasting tonight. Jam the right band before the signal goes out.',
    steps: DEDUCE_STEPS,
    traitorHint: DEDUCE_HINT,
    create: deduction({
      prompt: 'Which frequency carries the enemy broadcast?',
      options: ['88.1', '91.7', '96.3', '101.9', '104.5', '107.7'].map((l) => ({ label: `${l} MHz`, tone: '#3ecf8e' })),
      clue: (l) => `Signal analysis: ${l} carries only static.`,
    }),
  },
  {
    id: 'extraction',
    title: 'Extraction Run',
    codename: 'OP. GLASS KEY',
    category: 'Group Decision',
    engine: 'operation',
    brief: 'Extract a defector from a guarded hotel. Choose your team carefully.',
    steps: OP_STEPS('The number of sabotage cards is published.'),
    traitorHint: OP_HINT,
    create: operation({ variant: 'count', sizeBonus: 0, vote: true }),
  },
  {
    id: 'vault',
    title: 'Vault Infiltration',
    codename: 'OP. DEEP LEDGER',
    category: 'Group Decision',
    engine: 'operation',
    brief: 'The vault needs every hand but one. The leader decides who stays behind.',
    steps: OP_STEPS('Only success or failure is published.'),
    traitorHint: OP_HINT,
    create: operation({ variant: 'outcome', sizeBonus: 99, vote: true }),
  },
  {
    id: 'server',
    title: 'Server Room Breach',
    codename: 'OP. COLD BOOT',
    category: 'Trust & Deception',
    engine: 'operation',
    brief: 'Plant a tap on the enemy mainframe. The leader gets one look at a teammate’s card.',
    steps: OP_STEPS('Afterwards the leader privately inspects one teammate’s card — and may lie about it.'),
    traitorHint: OP_HINT,
    create: operation({ variant: 'inspect', sizeBonus: 0, vote: true }),
  },
  {
    id: 'blackout',
    title: 'Blackout Protocol',
    codename: 'OP. DARKROOM',
    category: 'Group Decision',
    engine: 'operation',
    brief: 'No time for debate. The leader deploys a team instantly — forensics will follow.',
    steps: [
      'A random leader picks the team. No approval vote.',
      'Team members secretly play SECURE or SABOTAGE.',
      'If sabotaged, forensics narrows the culprit to two names.',
    ],
    traitorHint: OP_HINT,
    create: operation({ variant: 'outcome', sizeBonus: 0, vote: false, trace: true }),
  },
  {
    id: 'grid',
    title: 'Surveillance Grid',
    codename: 'OP. PANOPTIC',
    category: 'Observation',
    engine: 'observation',
    brief: 'Camera feeds from five sectors. You get ten seconds with yours.',
    steps: OBS_STEPS,
    traitorHint: OBS_HINT,
    create: observation({ glyphSet: 'shapes', grid: 4, memorizeMs: 10000 }),
  },
  {
    id: 'crowd',
    title: 'Crowd Watch',
    codename: 'OP. MASQUERADE',
    category: 'Observation',
    engine: 'observation',
    brief: 'A plaza full of people. Count the right faces — quickly.',
    steps: OBS_STEPS,
    traitorHint: OBS_HINT,
    create: observation({ glyphSet: 'crowd', grid: 4, memorizeMs: 8000 }),
  },
  {
    id: 'satellite',
    title: 'Satellite Sweep',
    codename: 'OP. HIGH ORBIT',
    category: 'Observation',
    engine: 'observation',
    brief: 'A satellite pass over the border. Larger sectors, one shot at it.',
    steps: OBS_STEPS,
    traitorHint: OBS_HINT,
    create: observation({ glyphSet: 'vehicles', grid: 5, memorizeMs: 12000 }),
  },
  {
    id: 'cells',
    title: 'Power Cell Split',
    codename: 'OP. LIGHTHOUSE',
    category: 'Secret Objective',
    engine: 'allocation',
    brief: 'The jammer needs power. Everyone carries cells — not everyone wants to share.',
    steps: ALLOC_STEPS,
    traitorHint: ALLOC_HINT,
    create: allocation({ resource: 'cells', slack: 1, pool: ['keep1', 'all', 'all', 'exact2'] }),
  },
  {
    id: 'fuel',
    title: 'Fuel Reserve',
    codename: 'OP. LONG HAUL',
    category: 'Secret Objective',
    engine: 'allocation',
    brief: 'The escape plane needs fuel from everyone’s reserves. Some reserves are earmarked.',
    steps: ALLOC_STEPS,
    traitorHint: ALLOC_HINT,
    create: allocation({ resource: 'fuel', slack: 2, pool: ['keep1', 'keep2', 'all', 'exact2'] }),
  },
  {
    id: 'bribe',
    title: 'Bribe Fund',
    codename: 'OP. GOLDEN HANDSHAKE',
    category: 'Trust & Deception',
    engine: 'allocation',
    brief: 'A border official can be bought. Pool your funds — anonymously.',
    steps: ALLOC_STEPS,
    traitorHint: ALLOC_HINT,
    create: allocation({ resource: 'funds', slack: 1, pool: ['exact2', 'all', 'keep1'] }),
  },
  {
    id: 'cipher',
    title: 'Cipher Relay',
    codename: 'OP. WHISPER',
    category: 'Logic',
    engine: 'relay',
    brief: 'A four-symbol launch code must pass through every operative before reaching HQ.',
    steps: RELAY_STEPS,
    traitorHint: RELAY_HINT,
    create: relay({ length: 4, stepMs: 26000 }),
  },
  {
    id: 'deaddrop',
    title: 'Dead Drop Chain',
    codename: 'OP. PARK BENCH',
    category: 'Trust & Deception',
    engine: 'relay',
    brief: 'A short code, a tight schedule. Each drop must be altered exactly as instructed.',
    steps: RELAY_STEPS,
    traitorHint: RELAY_HINT,
    create: relay({ length: 3, stepMs: 20000 }),
  },
];

/** Pick two templates with different engines, avoiding the previous game's picks when possible. */
export function chooseMissions(avoid: string[]): Template[] {
  const pool = shuffle(TEMPLATES.filter((t) => !avoid.includes(t.id)));
  const first = pool[0];
  const second = pool.find((t) => t.engine !== first.engine)!;
  return [first, second];
}
