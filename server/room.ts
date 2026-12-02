import type { WebSocket } from 'ws';
import type {
  AnonTip,
  AuctionResult,
  ClientMsg,
  Disclosure,
  GadgetKind,
  GadgetState,
  IntelClue,
  MissionModifier,
  MissionReport,
  Phase,
  PlayerStat,
  PrivateState,
  PublicPlayer,
  PublicState,
  ResultsData,
  Role,
  ServerMsg,
  VoteReveal,
} from '../shared/types.ts';
import { MAX_PLAYERS, MIN_PLAYERS, STEP_BOUND, TIP_TEMPLATES } from '../shared/types.ts';
import { chooseMissions, type MissionEngine, type Outcome, type Template } from './missions.ts';
import { GADGETS, dealGadgets, rollModifiers } from './twists.ts';
import { cleanName, dur, nameKey, pick, pin as newPin, shuffle, token, uid } from './util.ts';

const DISCONNECT_GRACE_MS = 10000;
const PIN_MAX_FAILS = 5;
const PIN_LOCK_MS = 2 * 60000;

export const DURATIONS = {
  reveal: 25000,
  briefing: 60000, // time to read the mission; skips ahead once everyone taps "Ready up"
  mission: 150000,
  missionRush: 90000,
  silence: 30000,
  debrief: 20000, // result + private pick + (after mission 1) the intel auction
  investigation: 240000, // the heart of the game: gadgets, disclosures, tips and argument
  vote: 60000,
  runoff: 25000,
  lastshot: 20000, // a detained traitor's one guess at the Handler
};
const MAX_BID = 2;
/** Absolute ceiling: the vote is forced at 17 min, results at 19 min. */
const FORCE_VOTE_AT = 17 * 60000;
const FORCE_RESULTS_AT = 19 * 60000;

export interface Player {
  id: string;
  token: string;
  name: string;
  connected: boolean;
  ready: boolean;
  score: number;
  wins: number;
  games: number;
  socket: WebSocket | null;
  disconnectedAt: number;
  pin: string; // rejoin secret, shown only to this player
  pinFails: number;
  pinLockedUntil: number;
}

type Directive = 'unseen' | 'majority' | 'hunch' | 'ghost';
const DIRECTIVE_TEXT: Record<Directive, string> = {
  unseen: 'Stay under the radar: receive at most 1 vote in the final vote.',
  majority: 'Read the room: vote for the player who ends up detained.',
  hunch: 'Trust your gut: flag the traitor in at least one debrief.',
  ghost: 'Vanish: receive at most 1 vote in the final vote.',
};

interface Game {
  traitorId: string;
  roster: string[]; // players at game start
  directives: Map<string, Directive>;
  templates: Template[];
  missionIndex: number;
  engine: MissionEngine | null;
  outcomes: Outcome[];
  reports: MissionReport[];
  intel: (IntelClue & { forged: boolean })[];
  pendingIntel: (IntelClue & { forged: boolean })[];
  acks: Set<string>;
  debrief: Map<string, string | null>;
  debriefLocked: Set<string>;
  hunches: Map<string, string[]>;
  votes: Map<string, string>;
  firstVotes: Map<string, string>;
  candidates: string[];
  voteReveals: VoteReveal[];
  detainedId: string | null;
  results: ResultsData | null;
  startedAt: number;
  modifiers: (MissionModifier | null)[];
  gadgets: Map<string, GadgetKind>;
  gadgetUse: Map<string, string>; // player -> result text
  gadgetLog: string[]; // for the post-game timeline
  debriefLog: Map<string, (string | null)[]>; // every debrief pick, forge or flag (for the Tracker)
  insiderNotes: Map<string, string[]>;
  silentUntil: number | null;
  // --- the five social mechanics ---
  handlerId: string;
  dossier: string[]; // traitor + one innocent, shuffled
  disclosures: Disclosure[];
  tips: AnonTip[];
  tippedBy: Set<string>;
  bids: Map<string, number>;
  auction: AuctionResult | null;
  allIn: Set<string>;
  lastShot: { targetId: string | null; hit: boolean } | null;
}

export class Room {
  code: string;
  players = new Map<string, Player>();
  order: string[] = [];
  hostId = '';
  phase: Phase = 'lobby';
  phaseEndsAt: number | null = null;
  phaseDuration = 0;
  gameNumber = 0;
  game: Game | null = null;
  lastTraitor: string | null = null;
  lastTemplates: string[] = [];
  emptySince = 0;
  private broadcastQueued = false;

  constructor(
    code: string,
    private onEmpty: (code: string) => void,
    private onRemoved: (token: string) => void = () => {},
  ) {
    this.code = code;
  }

  /* ---------------- membership ---------------- */

  addPlayer(name: string, socket: WebSocket, pin?: unknown): Player | string {
    const n = cleanName(name);
    if (!n || nameKey(n).length < 2) return 'Enter a codename of at least 2 letters';
    // Reclaiming a disconnected seat from another device requires that seat's secret PIN —
    // otherwise anyone with the room code could take over a seat and read its secret role.
    // Names are compared by their visual skeleton so lookalikes can't impersonate a seat.
    const existing = [...this.players.values()].find((p) => nameKey(p.name) === nameKey(n));
    if (existing) {
      if (existing.connected) return 'That codename is taken (or looks too similar to one) in this room';
      const now = Date.now();
      if (existing.pinLockedUntil > now) return 'Too many wrong PINs for that seat — try again in a couple of minutes';
      if (typeof pin !== 'string' || !pin) return 'That codename belongs to a disconnected player. Enter their rejoin PIN to reclaim the seat.';
      if (pin !== existing.pin) {
        existing.pinFails++;
        if (existing.pinFails >= PIN_MAX_FAILS) {
          existing.pinFails = 0;
          existing.pinLockedUntil = now + PIN_LOCK_MS;
        }
        return 'Wrong rejoin PIN';
      }
      existing.pinFails = 0;
      // Rotate the session token: any copy held by the old device stops working.
      this.onRemoved(existing.token);
      existing.token = token();
      this.attach(existing, socket);
      return existing;
    }
    if (this.phase !== 'lobby') return 'A game is in progress — only disconnected players can rejoin';
    if (this.players.size >= MAX_PLAYERS) return 'Room is full (5 players max)';
    const p: Player = {
      id: uid(),
      token: token(),
      name: n,
      connected: true,
      ready: false,
      score: 0,
      wins: 0,
      games: 0,
      socket,
      disconnectedAt: 0,
      pin: newPin(),
      pinFails: 0,
      pinLockedUntil: 0,
    };
    this.players.set(p.id, p);
    this.order.push(p.id);
    if (!this.hostId || !this.players.get(this.hostId)?.connected) this.hostId = p.id;
    this.emptySince = 0;
    this.queue();
    return p;
  }

  attach(p: Player, socket: WebSocket) {
    if (p.socket && p.socket !== socket) {
      try {
        p.socket.send(JSON.stringify({ t: 'left' } satisfies ServerMsg));
        p.socket.close();
      } catch {
        /* ignore */
      }
    }
    p.socket = socket;
    p.connected = true;
    p.disconnectedAt = 0;
    this.emptySince = 0;
    // Host is always the earliest-seated connected player, so a host who reloads gets the role back.
    this.hostId = this.order.find((id) => this.players.get(id)?.connected) ?? p.id;
    this.queue();
  }

  detach(p: Player, socket: WebSocket) {
    if (p.socket !== socket) return; // stale socket
    p.socket = null;
    p.connected = false;
    p.disconnectedAt = Date.now();
    if (this.phase === 'lobby') p.ready = false;
    this.migrateHost();
    this.queue();
  }

  removePlayer(id: string) {
    const p = this.players.get(id);
    if (!p) return;
    if (this.phase === 'lobby') {
      this.players.delete(id);
      this.order = this.order.filter((x) => x !== id);
      this.onRemoved(p.token);
    } else {
      p.connected = false;
      p.socket = null;
      p.disconnectedAt = Date.now();
    }
    this.migrateHost();
    this.queue();
  }

  private migrateHost() {
    if (this.players.get(this.hostId)?.connected) return;
    const next = this.order.find((id) => this.players.get(id)?.connected);
    if (next) this.hostId = next;
  }

  connectedCount() {
    return [...this.players.values()].filter((p) => p.connected).length;
  }

  /* ---------------- message handling ---------------- */

  /** Current step identity. Changes on every phase change, mission and game. */
  stepKey(): string {
    return `${this.gameNumber}:${this.phase}:${this.game?.missionIndex ?? 0}`;
  }

  handle(p: Player, msg: ClientMsg): string | null {
    // Step-bound actions must name the step they were made in: a click that lands after the
    // step changed (network lag, simultaneous timer expiry) must never count toward the next one.
    if ((STEP_BOUND as readonly string[]).includes(msg.t) && (msg as { key?: unknown }).key !== this.stepKey())
      return 'That step has already ended';
    switch (msg.t) {
      case 'rename': {
        if (this.phase !== 'lobby') return 'Names are locked during a game';
        const n = cleanName(msg.name);
        if (!n || nameKey(n).length < 2) return 'Invalid name';
        if ([...this.players.values()].some((o) => o !== p && nameKey(o.name) === nameKey(n)))
          return 'That codename is taken (or looks too similar to one)';
        p.name = n;
        break;
      }
      case 'ready':
        if (this.phase !== 'lobby') return null;
        p.ready = !!msg.ready;
        break;
      case 'start':
        return this.startGame(p);
      case 'ack':
        return this.ack(p);
      case 'mission': {
        const g = this.game;
        if (this.phase !== 'mission' || !g?.engine) return 'No active mission';
        if (!g.roster.includes(p.id)) return 'Not in this game';
        const err = g.engine.act(p.id, msg.action);
        if (err) return err;
        break;
      }
      case 'debrief':
        return this.debriefPick(p, msg.target, msg.bid);
      case 'vote':
        return this.vote(p, msg.target, msg.allIn);
      case 'gadget':
        return this.useGadget(p, msg.target, msg.mission);
      case 'disclose':
        return this.disclose(p, msg.index);
      case 'tip':
        return this.tip(p, msg.target, msg.template);
      case 'lastshot':
        return this.takeLastShot(p, msg.target);
      case 'replay':
        return this.replay(p);
      default:
        return null;
    }
    this.queue();
    return null;
  }

  /* ---------------- game lifecycle ---------------- */

  private setPhase(phase: Phase, ms: number | null) {
    this.phase = phase;
    if (ms === null) {
      this.phaseEndsAt = null;
      this.phaseDuration = 0;
    } else {
      this.phaseDuration = dur(ms);
      this.phaseEndsAt = Date.now() + this.phaseDuration;
    }
    if (this.game) this.game.acks = new Set();
    this.queue();
  }

  private startGame(p: Player): string | null {
    if (this.phase !== 'lobby') return 'Game already running';
    if (p.id !== this.hostId) return 'Only the host can start';
    const present = this.order.map((id) => this.players.get(id)!).filter((x) => x.connected);
    if (present.length < MIN_PLAYERS || present.length > MAX_PLAYERS) return 'Need 4 or 5 connected players';
    if (present.some((x) => !x.ready)) return 'Everyone must be ready';
    // Drop disconnected lobby ghosts so the roster is exactly who is here.
    for (const id of [...this.order]) if (!this.players.get(id)!.connected) this.removePlayer(id);

    const roster = this.order.slice();
    let traitorId = pick(roster);
    if (traitorId === this.lastTraitor && Math.random() < 0.6) traitorId = pick(roster.filter((x) => x !== traitorId));
    this.lastTraitor = traitorId;
    const templates = chooseMissions(this.lastTemplates);
    this.lastTemplates = templates.map((t) => t.id);
    const directives = new Map<string, Directive>();
    for (const id of roster)
      directives.set(id, id === traitorId ? 'ghost' : pick(['unseen', 'majority', 'hunch'] as const));

    this.gameNumber++;
    this.game = {
      traitorId,
      roster,
      directives,
      templates,
      missionIndex: 0,
      engine: null,
      outcomes: [],
      reports: [],
      intel: [],
      pendingIntel: [],
      acks: new Set(),
      debrief: new Map(),
      debriefLocked: new Set(),
      hunches: new Map(roster.map((id) => [id, []])),
      votes: new Map(),
      firstVotes: new Map(),
      candidates: [],
      voteReveals: [],
      detainedId: null,
      results: null,
      startedAt: Date.now(),
      modifiers: rollModifiers(templates.map((t) => t.engine)),
      gadgets: dealGadgets(roster.filter((id) => id !== traitorId)),
      gadgetUse: new Map(),
      gadgetLog: [],
      debriefLog: new Map(roster.map((id) => [id, []])),
      insiderNotes: new Map(),
      silentUntil: null,
      handlerId: '',
      dossier: [],
      disclosures: [],
      tips: [],
      tippedBy: new Set(),
      bids: new Map(),
      auction: null,
      allIn: new Set(),
      lastShot: null,
    };
    // The Handler: a secret agent holding a two-name dossier (the traitor + one innocent).
    const agents = roster.filter((id) => id !== traitorId);
    const handlerId = pick(agents);
    this.game.handlerId = handlerId;
    this.game.dossier = shuffle([traitorId, pick(agents.filter((a) => a !== handlerId))]);
    this.setPhase('reveal', DURATIONS.reveal);
    return null;
  }

  private ctx() {
    const g = this.game!;
    return {
      ids: g.roster,
      traitorId: g.traitorId,
      name: (id: string) => this.players.get(id)?.name ?? '???',
      connected: (id: string) => this.present(id),
      now: () => Date.now(),
    };
  }

  /**
   * Still "at the table": connected, or dropped less than a grace period ago (page reload, phone screen lock,
   * Wi-Fi blip). Steps only stop waiting for someone once they've really been gone for a while.
   */
  private present(id: string): boolean {
    const p = this.players.get(id);
    if (!p) return false;
    return p.connected || Date.now() - p.disconnectedAt < dur(Number(process.env.DISCONNECT_GRACE_MS) || DISCONNECT_GRACE_MS);
  }

  private ack(p: Player): string | null {
    const g = this.game;
    if (!g || !g.roster.includes(p.id)) return null;
    if (!['reveal', 'briefing', 'investigation'].includes(this.phase)) return null;
    g.acks.add(p.id);
    this.queue();
    return null;
  }

  private allDone(set: Set<string> | Map<string, unknown>, ids?: string[]) {
    const g = this.game!;
    return (ids ?? g.roster).every((id) => set.has(id) || !this.present(id));
  }

  private beginBriefing() {
    this.setPhase('briefing', DURATIONS.briefing);
  }

  private beginMission() {
    const g = this.game!;
    const mod = g.modifiers[g.missionIndex];
    g.engine = g.templates[g.missionIndex].create(this.ctx());
    g.silentUntil = mod?.id === 'silence' ? Date.now() + dur(DURATIONS.silence) : null;
    if (mod?.id === 'insider') {
      const agents = g.roster.filter((id) => id !== g.traitorId);
      const source = pick(agents);
      const vouched = pick(agents.filter((a) => a !== source));
      const list = g.insiderNotes.get(source) ?? [];
      list.push(`M${g.missionIndex + 1} · Inside source (genuine): ${this.players.get(vouched)?.name} is loyal.`);
      g.insiderNotes.set(source, list);
    }
    this.setPhase('mission', mod?.id === 'rush' ? DURATIONS.missionRush : DURATIONS.mission);
  }

  private endMission() {
    const g = this.game!;
    const eng = g.engine!;
    if (!eng.complete()) eng.forceFinish();
    const out = eng.resolve();
    const t = g.templates[g.missionIndex];
    const mod = g.modifiers[g.missionIndex];
    g.outcomes.push(out);
    let facts = out.facts;
    const evidence = [...out.evidence];
    if (mod?.id === 'classified') facts = ['Log sealed — individual votes and actions were not recorded.'];
    if (mod?.id === 'bodycam') {
      const who = pick(g.roster);
      evidence.unshift(`Body-cam footage: ${this.players.get(who)?.name} ${out.wiretap[who] ?? 'was not recorded'}.`);
    }
    g.silentUntil = null;
    g.reports.push({
      index: g.missionIndex,
      title: t.title,
      category: t.category,
      success: out.success,
      headline: out.headline,
      facts,
      evidence,
      modifier: mod?.name ?? null,
    });
    g.engine = null;
    g.debrief = new Map();
    g.debriefLocked = new Set();
    this.setPhase('debrief', DURATIONS.debrief);
  }

  private debriefPick(p: Player, target: string | null, bid?: number): string | null {
    const g = this.game;
    if (this.phase !== 'debrief' || !g || !g.roster.includes(p.id)) return 'Not in debrief';
    if (g.debriefLocked.has(p.id)) return 'Already locked';
    if (target !== null && (typeof target !== 'string' || !g.roster.includes(target))) return 'Invalid target';
    const mode = this.debriefMode(p.id);
    if (mode === 'flag' && target === p.id) return 'You cannot flag yourself';
    if (bid !== undefined) {
      if (g.missionIndex !== 0) return 'The intel auction only runs after mission 1';
      if (!Number.isInteger(bid) || bid < 0 || bid > MAX_BID) return `Bid 0–${MAX_BID} points`;
      g.bids.set(p.id, bid);
    }
    g.debrief.set(p.id, target);
    g.debriefLocked.add(p.id);
    this.queue();
    return null;
  }

  private debriefMode(id: string): 'forge' | 'flag' {
    const g = this.game!;
    const last = g.outcomes[g.outcomes.length - 1];
    return id === g.traitorId && last && !last.success ? 'forge' : 'flag';
  }

  private endDebrief() {
    const g = this.game!;
    const last = g.outcomes[g.outcomes.length - 1];
    for (const id of g.roster) {
      const t = g.debrief.get(id);
      if (t && this.debriefMode(id) === 'flag') g.hunches.get(id)!.push(t);
      g.debriefLog.get(id)!.push(t ?? null);
    }
    const agents = g.roster.filter((id) => id !== g.traitorId);
    if (last.success) {
      // Genuine intel: clear an agent not yet cleared by genuine intel.
      const cleared = new Set(g.pendingIntel.filter((c) => c.kind === 'intercept' && !c.forged).map((c) => c.subjectId));
      const choices = agents.filter((a) => !cleared.has(a));
      const subject = pick(choices.length ? choices : agents);
      g.pendingIntel.push({ id: uid(), kind: 'intercept', subjectId: subject, text: '', forged: false });
    } else {
      // The traitor plants a forgery…
      let subject = g.debrief.get(g.traitorId) ?? null;
      if (!subject) subject = pick(agents);
      g.pendingIntel.push({ id: uid(), kind: 'intercept', subjectId: subject, text: '', forged: true });
      // …but HQ's counter-intel sweep still recovers a genuine shortlist (traitor + 2 random agents).
      const list = [g.traitorId, ...shuffle(agents).slice(0, 2)];
      g.pendingIntel.push({ id: uid(), kind: 'sweep', subjectId: list.join(','), text: '', forged: false });
    }
    if (g.missionIndex === 0) {
      this.resolveAuction();
      g.missionIndex = 1;
      this.beginBriefing();
    } else {
      this.beginInvestigation();
    }
  }

  private beginInvestigation() {
    const g = this.game!;
    const nm = (id: string) => this.players.get(id)?.name ?? '???';
    const intercepts = shuffle(g.pendingIntel.filter((c) => c.kind === 'intercept')).map((c, i) => ({
      ...c,
      text: `Intercept ${String.fromCharCode(65 + i)}: ${nm(c.subjectId)} is verified loyal.`,
    }));
    const sweeps = g.pendingIntel
      .filter((c) => c.kind === 'sweep')
      .map((c, i) => ({
        ...c,
        // names sorted alphabetically so position never gives the traitor away
        text: `Counter-intel sweep ${i + 1}: the traitor is one of ${c.subjectId
          .split(',')
          .map(nm)
          .sort((a, b) => a.localeCompare(b))
          .join(', ')}.`,
      }));
    g.intel = [...intercepts, ...sweeps];
    this.setPhase('investigation', DURATIONS.investigation);
  }

  private gadgetState(id: string): GadgetState | undefined {
    const g = this.game!;
    const kind = g.gadgets.get(id);
    if (!kind) return undefined;
    const def = GADGETS[kind];
    return { kind, name: def.name, text: def.text, needs: def.needs, used: g.gadgetUse.has(id), result: g.gadgetUse.get(id) };
  }

  private useGadget(p: Player, target: string, mission?: number): string | null {
    const g = this.game;
    if (!g || this.phase !== 'investigation') return 'Gadgets can only be used during the investigation';
    const kind = g.gadgets.get(p.id);
    if (!kind) return 'You have no gadget';
    if (GADGETS[kind].needs === 'none') return 'This gadget is passive';
    if (g.gadgetUse.has(p.id)) return 'Gadget already used';
    if (typeof target !== 'string' || !g.roster.includes(target) || target === p.id) return 'Choose another player';
    const nm = (id: string) => this.players.get(id)?.name ?? '???';
    let result: string;
    if (kind === 'wiretap') {
      if (mission !== 0 && mission !== 1) return 'Choose a mission';
      const o = g.outcomes[mission];
      if (!o) return 'That mission has no recording';
      result = `Wiretap · Mission ${mission + 1}: ${nm(target)} ${o.wiretap[target] ?? 'left no trace'}.`;
    } else if (kind === 'polygraph') {
      const isT = target === g.traitorId;
      const deceptive = Math.random() < (isT ? 0.75 : 0.25);
      result = `Polygraph: ${nm(target)} reads ${deceptive ? 'DECEPTIVE' : 'TRUTHFUL'} (75% reliable).`;
    } else {
      const picks = g.debriefLog.get(target) ?? [];
      result = `Tracker: ${nm(target)} picked ${picks.length ? picks.map((t, i) => `debrief ${i + 1} → ${t ? nm(t) : 'nobody'}`).join(', ') : 'nobody'}.`;
    }
    g.gadgetUse.set(p.id, result);
    g.gadgetLog.push(`${nm(p.id)} used the ${GADGETS[kind].name} on ${nm(target)}.`);
    this.queue();
    return null;
  }

  /** Intel auction: highest secret bid wins (ties broken at random). Agents get genuine intel; a traitor gets nothing. */
  private resolveAuction() {
    const g = this.game!;
    const top = Math.max(0, ...g.bids.values());
    if (top === 0) {
      g.auction = { winnerId: null, price: 0 };
      return;
    }
    const winner = pick([...g.bids].filter(([, b]) => b === top).map(([id]) => id));
    g.auction = { winnerId: winner, price: top };
    const nm = (id: string) => this.players.get(id)?.name ?? '???';
    const list = g.insiderNotes.get(winner) ?? [];
    if (winner === g.traitorId) list.push('Auction · You bought the intel — HQ sold you nothing. Invent something convincing.');
    else {
      const loyal = pick(g.roster.filter((id) => id !== g.traitorId && id !== winner));
      list.push(`Auction · Bought intel (genuine): ${nm(loyal)} is loyal.`);
    }
    g.insiderNotes.set(winner, list);
  }

  /** Lines of a player's own mission file they may publish with HQ verification. */
  private disclosable(id: string): string[] {
    const g = this.game!;
    return g.outcomes.flatMap((o, i) => (o.privateNotes?.[id] ?? []).map((n) => `M${i + 1} · ${n}`));
  }

  private disclose(p: Player, index: number): string | null {
    const g = this.game;
    if (!g || this.phase !== 'investigation') return 'You can only disclose during the investigation';
    if (g.disclosures.some((d) => d.playerId === p.id)) return 'You already disclosed';
    const lines = this.disclosable(p.id);
    if (!Number.isInteger(index) || index < 0 || index >= lines.length) return 'Pick a line from your file';
    g.disclosures.push({ id: uid(), playerId: p.id, text: lines[index] });
    this.queue();
    return null;
  }

  private tip(p: Player, target: string, template: number): string | null {
    const g = this.game;
    if (!g || this.phase !== 'investigation') return 'Tips can only be sent during the investigation';
    if (g.tippedBy.has(p.id)) return 'You already sent a tip';
    if (typeof target !== 'string' || !g.roster.includes(target) || target === p.id) return 'Choose another player';
    if (!Number.isInteger(template) || template < 0 || template >= TIP_TEMPLATES.length) return 'Invalid tip';
    g.tippedBy.add(p.id);
    // Insert at a random position so the order of tips never reveals who sent which.
    const entry = { id: uid(), text: TIP_TEMPLATES[template].replace('{X}', this.players.get(target)?.name ?? '???') };
    g.tips.splice(Math.floor(Math.random() * (g.tips.length + 1)), 0, entry);
    this.queue();
    return null;
  }

  private takeLastShot(p: Player, target: string): string | null {
    const g = this.game;
    if (!g || this.phase !== 'lastshot') return 'No last shot right now';
    if (p.id !== g.traitorId) return 'Only the detained traitor takes the last shot';
    if (g.lastShot) return 'Shot already taken';
    if (typeof target !== 'string' || !g.roster.includes(target) || target === p.id) return 'Name an agent';
    g.lastShot = { targetId: target, hit: target === g.handlerId };
    this.finishGame();
    return null;
  }

  private weight(id: string) {
    return this.game?.gadgets.get(id) === 'doublevote' ? 2 : 1;
  }

  private beginVote() {
    const g = this.game!;
    g.engine = null;
    g.votes = new Map();
    g.candidates = g.roster.slice();
    this.setPhase('vote', DURATIONS.vote);
  }

  private vote(p: Player, target: string, allIn?: boolean): string | null {
    const g = this.game;
    if (!g || (this.phase !== 'vote' && this.phase !== 'runoff')) return 'Voting is closed';
    if (!g.roster.includes(p.id)) return 'Not in this game';
    if (target === p.id) return 'You cannot vote for yourself';
    if (g.votes.has(p.id)) return 'You have already voted';
    if (typeof target !== 'string' || !g.candidates.includes(target)) return 'Invalid candidate';
    g.votes.set(p.id, target);
    // All-in is declared with the first-round ballot only; it then carries into a runoff.
    if (allIn === true && this.phase === 'vote') g.allIn.add(p.id);
    this.queue();
    return null;
  }

  private closeVote() {
    const g = this.game!;
    const round = this.phase === 'runoff' ? 'runoff' : 'vote';
    if (round === 'vote') g.firstVotes = new Map(g.votes);
    const tallies = g.candidates
      .map((id) => {
        const voters = g.roster.filter((v) => g.votes.get(v) === id);
        return { id, votes: voters.reduce((s, v) => s + this.weight(v), 0), voters };
      })
      .sort((a, b) => b.votes - a.votes);
    const doubleVoters = g.roster.filter((v) => g.votes.has(v) && this.weight(v) === 2);
    const top = tallies[0]?.votes ?? 0;
    const leaders = tallies.filter((t) => t.votes === top);
    if (top > 0 && leaders.length === 1) {
      g.detainedId = leaders[0].id;
      g.voteReveals.push({ round, tallies, outcome: 'detained', detainedId: leaders[0].id, doubleVoters });
      // A detained traitor gets one last shot: name the Handler to steal the win.
      if (g.detainedId === g.traitorId) this.setPhase('lastshot', DURATIONS.lastshot);
      else this.finishGame();
    } else if (round === 'vote') {
      g.voteReveals.push({ round, tallies, outcome: 'tie', doubleVoters });
      g.candidates = leaders.map((l) => l.id);
      g.votes = new Map();
      this.setPhase('runoff', DURATIONS.runoff);
    } else {
      g.voteReveals.push({ round, tallies, outcome: 'deadlock', doubleVoters });
      g.detainedId = null;
      this.finishGame();
    }
  }

  private finishGame() {
    const g = this.game!;
    const T = g.traitorId;
    // Detained traitor who missed (or never fired) the last shot → agents win.
    if (g.detainedId === T && !g.lastShot) g.lastShot = { targetId: null, hit: false };
    const shotHit = !!g.lastShot?.hit;
    const agentsWin = g.detainedId === T && !shotHit;
    const winner = agentsWin ? 'agents' : 'traitor';
    const firstVotes = g.firstVotes;
    const votesReceived = (id: string) => [...firstVotes.values()].filter((v) => v === id).length;
    const finalVote = (id: string) =>
      g.voteReveals.length > 1 ? (g.votes.get(id) ?? firstVotes.get(id) ?? null) : (firstVotes.get(id) ?? null);
    const stats: PlayerStat[] = g.roster.map((id) => {
      const p = this.players.get(id)!;
      const role: Role = id === T ? 'traitor' : 'agent';
      let pts = 0;
      const directive = g.directives.get(id)!;
      let directiveDone = false;
      if (directive === 'unseen' || directive === 'ghost') directiveDone = votesReceived(id) <= 1;
      if (directive === 'majority') directiveDone = !!g.detainedId && finalVote(id) === g.detainedId;
      if (directive === 'hunch') directiveDone = g.hunches.get(id)!.includes(T);
      if (directiveDone) pts += 1;
      g.outcomes.forEach((o, i) => {
        const mult = g.modifiers[i]?.id === 'highstakes' ? 2 : 1;
        if (role === 'agent' && o.success) pts += mult;
        if (role === 'traitor' && !o.success) pts += mult;
        if (o.objectiveDone[id]) pts += 1;
      });
      const vf = finalVote(id);
      const correct = role === 'agent' && vf === T;
      if (correct) pts += 1;
      if (role === 'traitor' && !agentsWin) pts += shotHit ? 6 : 5;
      if (role === 'agent' && agentsWin) pts += 3;
      const badges: string[] = [];
      // The Handler: +2 for steering the team to a win without being unmasked.
      if (id === g.handlerId) {
        badges.push(shotHit ? 'Handler — unmasked by the last shot' : 'Handler');
        if (agentsWin) pts += 2;
      }
      // All-in ballot: agents bet on their vote, the traitor bets on surviving.
      if (g.allIn.has(id)) {
        const won = role === 'agent' ? correct : !agentsWin;
        pts += won ? 2 : -2;
        badges.push(won ? 'All-in: won (+2)' : 'All-in: lost (−2)');
      }
      // Intel auction: the winner pays their bid.
      if (g.auction?.winnerId === id) {
        pts -= g.auction.price;
        badges.push(`Bought intel (−${g.auction.price})`);
      }
      if (g.disclosures.some((d) => d.playerId === id)) badges.push('Disclosed a verified line');
      p.score += pts;
      p.games += 1;
      if ((role === 'agent') === agentsWin) p.wins += 1;
      return {
        id,
        name: p.name,
        role,
        points: pts,
        totalScore: p.score,
        votedFor: vf,
        votesReceived: votesReceived(id),
        correctVote: correct,
        directive: DIRECTIVE_TEXT[directive],
        directiveDone,
        missionNotes: g.outcomes.map((o, i) => `${g.templates[i].title}: ${o.notes[id] ?? '—'}`),
        hunches: g.hunches.get(id)!.map((h) => this.players.get(h)?.name ?? '?'),
        wins: p.wins,
        games: p.games,
        badges,
      };
    });
    const nm = (id: string) => this.players.get(id)?.name ?? '???';
    const timeline: string[] = [];
    g.outcomes.forEach((o, i) => {
      timeline.push(`Mission ${i + 1} · ${g.templates[i].title} — ${o.success ? 'SUCCESS' : 'FAILED'}. ${o.headline}`);
      timeline.push(`${nm(T)}'s move: ${o.notes[T] ?? '—'}.`);
      if (o.secret) timeline.push(o.secret);
    });
    for (const c of g.intel)
      timeline.push(
        c.kind === 'sweep'
          ? `"${c.text}" — genuine (sweeps can't be forged).`
          : c.forged
            ? `"${c.text}" was FORGED by the traitor.`
            : `"${c.text}" was genuine intel earned by a successful mission.`,
      );
    timeline.push(...g.gadgetLog);
    if (g.auction?.winnerId)
      timeline.push(
        `${nm(g.auction.winnerId)} won the intel auction for ${g.auction.price} pt${g.auction.price > 1 ? 's' : ''}${g.auction.winnerId === T ? ' — and, being the traitor, received nothing.' : ' and received genuine intel.'}`,
      );
    const tippers = g.tippedBy.size;
    if (tippers) timeline.push(`${tippers} anonymous tip${tippers > 1 ? 's were' : ' was'} sent.`);
    timeline.push(`${nm(g.handlerId)} was the Handler — their dossier named ${g.dossier.map(nm).join(' and ')}.`);
    const last = g.voteReveals[g.voteReveals.length - 1];
    let reason: string;
    if (g.detainedId === T && shotHit)
      reason = `${nm(T)} was detained — but with one last shot named ${nm(g.handlerId)} as the Handler. The traitor steals the win!`;
    else if (agentsWin)
      reason = g.lastShot?.targetId
        ? `The agents detained ${nm(T)}. Their last shot at ${nm(g.lastShot.targetId)} missed the Handler.`
        : `The agents detained ${nm(T)} — the traitor has been exposed.`;
    else if (g.detainedId) reason = `The agents detained ${nm(g.detainedId)}, an innocent agent. ${nm(T)} walks free.`;
    else if (last?.outcome === 'deadlock') reason = `The runoff deadlocked. In the confusion, ${nm(T)} slipped away.`;
    else reason = `No one was detained. ${nm(T)} slipped away.`;
    timeline.push(reason);

    g.results = {
      traitorId: T,
      winner,
      reason,
      timeline,
      forgedClueIds: g.intel.filter((c) => c.forged).map((c) => c.id),
      stats,
      durationMs: Date.now() - g.startedAt,
      handlerId: g.handlerId,
      lastShot: g.lastShot,
    };
    this.setPhase('results', null);
  }

  private replay(p: Player): string | null {
    if (this.phase !== 'results') return 'The game is not over yet';
    if (p.id !== this.hostId) return 'Only the host can start a rematch';
    // Remove seats of players who never came back.
    for (const id of [...this.order]) if (!this.players.get(id)!.connected) {
      this.onRemoved(this.players.get(id)!.token);
      this.players.delete(id);
      this.order = this.order.filter((x) => x !== id);
    }
    this.migrateHost();
    for (const pl of this.players.values()) pl.ready = pl.connected;
    this.game = null;
    this.setPhase('lobby', null);
    return null;
  }

  /* ---------------- clock ---------------- */

  tick(now: number) {
    const g = this.game;
    // Clean up lobby ghosts after 90s.
    if (this.phase === 'lobby') {
      for (const p of [...this.players.values()])
        if (!p.connected && now - p.disconnectedAt > 90000) this.removePlayer(p.id);
    }
    if (this.connectedCount() === 0) {
      if (!this.emptySince) this.emptySince = now;
      // An abandoned lobby is freed immediately (prevents create/leave room spam);
      // a game in progress keeps its seats for 10 minutes so everyone can reconnect.
      if (this.players.size === 0 || now - this.emptySince > 10 * 60000) this.onEmpty(this.code);
      return;
    }
    if (!g || this.phase === 'lobby' || this.phase === 'results') return;

    // Hard ceiling — a game can never run past 20 minutes.
    const elapsed = now - g.startedAt;
    if (elapsed > dur(FORCE_RESULTS_AT)) {
      // A traitor already detained (waiting on the last shot) stays detained — the cap must not hand them a free win.
      if (this.phase !== 'lastshot') g.detainedId = null;
      if (!g.voteReveals.length) g.firstVotes = new Map(g.votes);
      return this.finishGame();
    }
    if (elapsed > dur(FORCE_VOTE_AT) && !['vote', 'runoff', 'lastshot'].includes(this.phase)) return this.beginVote();

    const timeUp = this.phaseEndsAt !== null && now >= this.phaseEndsAt;
    switch (this.phase) {
      case 'reveal':
        if (timeUp || this.allDone(g.acks)) this.beginBriefing();
        break;
      case 'briefing':
        if (timeUp || this.allDone(g.acks)) this.beginMission();
        break;
      case 'mission':
        if (g.engine!.tick(now)) this.queue();
        if (timeUp || g.engine!.complete()) this.endMission();
        break;
      case 'debrief':
        if (timeUp || this.allDone(g.debriefLocked)) this.endDebrief();
        break;
      case 'investigation':
        if (timeUp || this.allDone(g.acks)) this.beginVote();
        break;
      case 'vote':
      case 'runoff':
        if (timeUp || this.allDone(g.votes)) this.closeVote();
        break;
      case 'lastshot':
        // Out of time: the shot is forfeited. A dropped traitor keeps the full window to reconnect and fire.
        if (timeUp) this.finishGame();
        break;
    }
  }

  /* ---------------- views ---------------- */

  private done(id: string): boolean {
    const g = this.game;
    if (!g) return false;
    switch (this.phase) {
      case 'reveal':
      case 'briefing':
      case 'investigation':
        return g.acks.has(id);
      case 'mission':
        return g.engine ? g.engine.done(id) : false;
      case 'debrief':
        return g.debriefLocked.has(id);
      case 'vote':
      case 'runoff':
        return g.votes.has(id);
      case 'lastshot':
        return id !== g.traitorId;
      default:
        return false;
    }
  }

  publicState(): PublicState {
    const g = this.game;
    const players: PublicPlayer[] = this.order.map((id) => {
      const p = this.players.get(id)!;
      return {
        id,
        name: p.name,
        connected: p.connected,
        ready: p.ready,
        isHost: id === this.hostId,
        score: p.score,
        done: this.done(id),
      };
    });
    let mission: PublicState['mission'] = null;
    if (g && (this.phase === 'briefing' || this.phase === 'mission')) {
      const t = g.templates[g.missionIndex];
      mission = {
        index: g.missionIndex,
        templateId: t.id,
        title: t.title,
        codename: t.codename,
        category: t.category,
        engine: t.engine,
        brief: t.brief,
        steps: t.steps,
        traitorHint: t.traitorHint,
        modifier: g.modifiers[g.missionIndex] ?? null,
        silentUntil: this.phase === 'mission' ? g.silentUntil : null,
        view: g.engine ? g.engine.pub() : null,
      };
    }
    const showIntel = g && ['investigation', 'vote', 'runoff', 'results'].includes(this.phase);
    return {
      code: this.code,
      phase: this.phase,
      stepKey: this.stepKey(),
      phaseEndsAt: this.phaseEndsAt,
      phaseDuration: this.phaseDuration,
      serverNow: Date.now(),
      hostId: this.hostId,
      players,
      gameNumber: this.gameNumber,
      gameStartedAt: g?.startedAt ?? null,
      missionIndex: g?.missionIndex ?? 0,
      mission,
      reports: g?.reports ?? [],
      intel: showIntel ? g!.intel.map(({ id, kind, text, subjectId }) => ({ id, kind, text, subjectId: kind === 'sweep' ? '' : subjectId })) : [],
      voteCandidates: g && (this.phase === 'vote' || this.phase === 'runoff') ? g.candidates : [],
      voteReveals: g?.voteReveals ?? [],
      results: this.phase === 'results' ? (g?.results ?? null) : null,
      disclosures: g?.disclosures ?? [],
      tips: showIntel ? g!.tips : [],
      auction: g?.auction ?? null,
      detainedId: g && (this.phase === 'lastshot' || this.phase === 'results') ? g.detainedId : null,
    };
  }

  privateState(id: string): PrivateState {
    const g = this.game;
    const priv: PrivateState = { you: id, pin: this.players.get(id)?.pin };
    if (!g || !g.roster.includes(id)) return priv;
    priv.role = id === g.traitorId ? 'traitor' : 'agent';
    priv.objective =
      priv.role === 'traitor'
        ? 'Sabotage at least one mission without being caught, plant forged intel, and survive the final vote.'
        : 'Complete both missions, earn genuine intel, and detain the traitor in the final vote.';
    priv.directive = DIRECTIVE_TEXT[g.directives.get(id)!];
    if (this.phase === 'mission' && g.engine) priv.mission = g.engine.priv(id);
    if (this.phase === 'debrief')
      priv.debrief = { mode: this.debriefMode(id), picked: g.debrief.get(id) ?? null, locked: g.debriefLocked.has(id) };
    if (this.phase === 'vote' || this.phase === 'runoff') priv.myVote = g.votes.get(id);
    priv.notes = g.outcomes.flatMap((o, i) =>
      (o.privateNotes?.[id] ?? []).map((n) => `M${i + 1} · ${n}`),
    );
    priv.notes.push(...(g.insiderNotes.get(id) ?? []));
    if (g.gadgetUse.has(id)) priv.notes.push(g.gadgetUse.get(id)!);
    priv.gadget = this.gadgetState(id);
    if (id === g.handlerId) priv.handler = { dossier: g.dossier };
    priv.disclosable = this.disclosable(id);
    priv.disclosed = g.disclosures.some((d) => d.playerId === id);
    priv.tipped = g.tippedBy.has(id);
    priv.allIn = g.allIn.has(id);
    if (g.bids.has(id)) priv.bid = g.bids.get(id);
    if (id === g.traitorId) {
      const nm = (x: string) => this.players.get(x)?.name ?? '???';
      priv.registry = [...g.gadgets].map(([a, k]) => `${nm(a)} holds the ${GADGETS[k].name}`);
      const forged = g.pendingIntel.filter((c) => c.forged);
      for (const f of forged) {
        const shown = g.intel.find((c) => c.id === f.id);
        priv.notes.push(
          shown
            ? `Your forgery: “${shown.text}”`
            : `Your forgery will name ${this.players.get(f.subjectId)?.name ?? '???'}.`,
        );
      }
    }
    return priv;
  }

  /** Coalesce state changes into one broadcast per event-loop turn. */
  queue() {
    if (this.broadcastQueued) return;
    this.broadcastQueued = true;
    queueMicrotask(() => {
      this.broadcastQueued = false;
      this.broadcast();
    });
  }

  broadcast() {
    const pub = this.publicState();
    for (const p of this.players.values()) {
      if (!p.socket || p.socket.readyState !== 1) continue;
      const msg: ServerMsg = { t: 'state', pub, priv: this.privateState(p.id) };
      p.socket.send(JSON.stringify(msg));
    }
  }
}
