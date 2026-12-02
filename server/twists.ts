/* Per-game variety systems: mission modifiers and personal gadgets. */
import type { Engine, GadgetKind, MissionModifier, ModifierId } from '../shared/types.ts';
import { pick, shuffle } from './util.ts';

/* ---------------- mission modifiers ---------------- */

export const MODIFIERS: Record<ModifierId, MissionModifier & { engines?: Engine[] }> = {
  rush: {
    id: 'rush',
    name: 'Rush job',
    text: 'Only 90 seconds on the mission clock. Decide fast — mistakes give the traitor cover.',
    favours: 'traitor',
    engines: ['deduction', 'observation', 'allocation'],
  },
  classified: {
    id: 'classified',
    name: 'Sealed log',
    text: 'Individual votes and actions in this mission are sealed. Only the outcome and evidence are published.',
    favours: 'traitor',
  },
  bodycam: {
    id: 'bodycam',
    name: 'Body-cam',
    text: "One random operative's true conduct in this mission will be published in the mission file.",
    favours: 'agents',
  },
  highstakes: {
    id: 'highstakes',
    name: 'High stakes',
    text: 'Mission points are doubled — for the agents if it succeeds, for the traitor if it fails.',
    favours: 'neutral',
  },
  silence: {
    id: 'silence',
    name: 'Radio silence',
    text: 'No talking for the first 30 seconds of the mission. Read, think — then argue.',
    favours: 'neutral',
  },
  insider: {
    id: 'insider',
    name: 'Inside source',
    text: 'As the mission starts, one random agent privately learns the name of another loyal agent.',
    favours: 'agents',
  },
};

/** One modifier per mission (~80% chance each), never the same twice, never two traitor-favouring ones. */
export function rollModifiers(engines: Engine[]): (MissionModifier | null)[] {
  const forced = process.env.SIM_MODIFIER as ModifierId | undefined;
  const out: (MissionModifier | null)[] = [];
  for (const engine of engines) {
    if (forced) {
      const m = MODIFIERS[forced];
      out.push(!m.engines || m.engines.includes(engine) ? strip(m) : null);
      continue;
    }
    if (Math.random() < 0.2) {
      out.push(null);
      continue;
    }
    const used = out.filter(Boolean) as MissionModifier[];
    const options = Object.values(MODIFIERS).filter(
      (m) =>
        (!m.engines || m.engines.includes(engine)) &&
        !used.some((u) => u.id === m.id) &&
        !(m.favours === 'traitor' && used.some((u) => u.favours === 'traitor')),
    );
    out.push(options.length ? strip(pick(options)) : null);
  }
  return out;
}
const strip = ({ id, name, text, favours }: MissionModifier): MissionModifier => ({ id, name, text, favours });

/* ---------------- gadgets ---------------- */

export const GADGETS: Record<GadgetKind, { name: string; text: string; needs: 'player' | 'player+mission' | 'none' }> = {
  wiretap: {
    name: 'Wiretap',
    text: 'Once, during the investigation: learn exactly what one player really did in one mission.',
    needs: 'player+mission',
  },
  polygraph: {
    name: 'Polygraph',
    text: 'Once, during the investigation: scan one player. 75% accurate — it can be wrong.',
    needs: 'player',
  },
  tracker: {
    name: 'Tracker',
    text: "Once, during the investigation: see who one player picked in the private debriefs. A traitor's forgery looks like a normal pick.",
    needs: 'player',
  },
  doublevote: {
    name: 'Double ballot',
    text: 'Passive: your final vote counts twice. Everyone sees it when the ballots are counted.',
    needs: 'none',
  },
};

/** Agents draw gadgets independently (duplicates allowed, so claims can't be disproven by elimination). */
export function dealGadgets(agents: string[]): Map<string, GadgetKind> {
  const pool = (process.env.SIM_GADGET_POOL?.split(',') as GadgetKind[] | undefined) ?? (Object.keys(GADGETS) as GadgetKind[]);
  const m = new Map<string, GadgetKind>();
  // Deal from a double deck: duplicates are possible but rare, so a clashing claim is suspicious, not proof.
  const deck = shuffle([...pool, ...pool]);
  agents.forEach((a, i) => m.set(a, deck[i % deck.length]));
  return m;
}
