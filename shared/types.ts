// Shared protocol between the authoritative server and the browser client.
// Anything in PublicState is broadcast to every player in the room.
// Anything in PrivateState is sent ONLY to the player it belongs to.

export type Phase =
  | 'lobby'
  | 'reveal'
  | 'briefing'
  | 'mission'
  | 'debrief'
  | 'investigation'
  | 'vote'
  | 'runoff'
  | 'lastshot'
  | 'results';

/** Anonymous tip templates — `{X}` is replaced with the target's name. */
export const TIP_TEMPLATES = [
  '{X} lied about their intel.',
  '{X} sabotaged a mission.',
  '{X} is protecting the traitor.',
  "Watch {X}'s vote.",
  '{X} can be trusted.',
] as const;

export interface Disclosure {
  id: string;
  playerId: string;
  text: string; // a line from that player's own case file, verified by HQ
}
export interface AnonTip {
  id: string;
  text: string; // no author — by design
}
export interface AuctionResult {
  winnerId: string | null;
  price: number;
}

export type Role = 'agent' | 'traitor';
export type Engine = 'deduction' | 'operation' | 'observation' | 'allocation' | 'relay';
export type Category =
  | 'Logic'
  | 'Observation'
  | 'Group Decision'
  | 'Secret Objective'
  | 'Trust & Deception'
  | 'Mystery';

export type GlyphSet = 'shapes' | 'crowd' | 'vehicles' | 'cipher';

export interface PublicPlayer {
  id: string;
  name: string;
  connected: boolean;
  ready: boolean;
  isHost: boolean;
  score: number;
  done: boolean; // has completed the current step (ack / submitted)
}

/* ---------------- engine views ---------------- */

export interface DeductionPub {
  engine: 'deduction';
  prompt: string;
  options: { id: string; label: string; tone: string }[];
}
export interface DeductionPriv {
  engine: 'deduction';
  clues: string[];
  answer?: string; // traitor only
  cover?: string; // traitor only: a believable fake clue
  myVote?: string;
}

export type OpStage = 'pick' | 'approve' | 'execute' | 'inspect' | 'done';
export interface OperationPub {
  engine: 'operation';
  stage: OpStage;
  stageEndsAt: number;
  leaderId: string;
  teamSize: number;
  team: string[];
  attempt: number;
  autoApproved: boolean;
  approvals: { id: string; approve: boolean }[] | null; // revealed after approval vote
  variant: 'count' | 'outcome' | 'inspect';
}
export interface OperationPriv {
  engine: 'operation';
  canSabotage: boolean;
  myApproval?: boolean;
  myCard?: 'secure' | 'sabotage';
  inspectResult?: { target: string; card: 'secure' | 'sabotage' };
}

export interface Cell {
  glyph: number; // 0..3
  color: 'red' | 'blue';
}
export interface ObservationPub {
  engine: 'observation';
  stage: 'memorize' | 'answer';
  stageEndsAt: number;
  question: string;
  glyphSet: GlyphSet;
  target: Cell;
  gridSize: number;
}
export interface ObservationPriv {
  engine: 'observation';
  sectorName: string;
  sector?: Cell[]; // only delivered during the memorize stage
  trueTotal?: number; // traitor only
  myAnswer?: number;
}

export interface AllocationPub {
  engine: 'allocation';
  target: number;
  maxEach: number;
  resource: string;
}
export interface AllocationPriv {
  engine: 'allocation';
  objective: string;
  myCommit?: number;
}

export interface RelayPub {
  engine: 'relay';
  order: string[];
  step: number; // index into order of the player currently transmitting
  stepEndsAt: number;
  length: number;
  alphabet: number;
}
export interface RelayPriv {
  engine: 'relay';
  position: number;
  rule: string;
  incoming?: number[];
  sent?: number[];
}

export type MissionPub = DeductionPub | OperationPub | ObservationPub | AllocationPub | RelayPub;
export type MissionPriv = DeductionPriv | OperationPriv | ObservationPriv | AllocationPriv | RelayPriv;

export interface PublicMission {
  index: number;
  templateId: string;
  title: string;
  codename: string;
  category: Category;
  engine: Engine;
  brief: string;
  steps: string[];
  traitorHint: string; // public: everyone knows how sabotage is possible
  modifier: MissionModifier | null;
  silentUntil: number | null; // radio-silence modifier: no talking until this server time
  view: MissionPub | null; // null during the briefing
}

export interface MissionReport {
  index: number;
  title: string;
  category: Category;
  success: boolean;
  headline: string;
  facts: string[];
  evidence: string[];
  modifier: string | null;
}

export interface IntelClue {
  id: string;
  /** intercept = "X is verified loyal" (genuine OR forged); sweep = counter-intel shortlist (always genuine) */
  kind: 'intercept' | 'sweep';
  text: string;
  subjectId: string;
}

export interface VoteTally {
  id: string;
  votes: number; // weighted (double-vote gadget counts 2)
  voters: string[];
}
export interface VoteReveal {
  round: 'vote' | 'runoff';
  tallies: VoteTally[];
  outcome: 'detained' | 'tie' | 'deadlock';
  detainedId?: string;
  doubleVoters: string[];
}

export type ModifierId = 'rush' | 'classified' | 'bodycam' | 'highstakes' | 'silence' | 'insider';
export interface MissionModifier {
  id: ModifierId;
  name: string;
  text: string;
  favours: 'agents' | 'traitor' | 'neutral';
}

export type GadgetKind = 'wiretap' | 'polygraph' | 'tracker' | 'doublevote';
export interface GadgetState {
  kind: GadgetKind;
  name: string;
  text: string;
  /** what the gadget needs: a player, a player + mission, or nothing (passive) */
  needs: 'player' | 'player+mission' | 'none';
  used: boolean;
  result?: string;
}

export interface PlayerStat {
  id: string;
  name: string;
  role: Role;
  points: number;
  totalScore: number;
  votedFor: string | null;
  votesReceived: number;
  correctVote: boolean;
  directive: string;
  directiveDone: boolean;
  missionNotes: string[];
  hunches: string[];
  wins: number;
  games: number;
  badges: string[]; // Handler, all-in result, auction purchase…
}

export interface ResultsData {
  traitorId: string;
  winner: 'agents' | 'traitor';
  reason: string;
  timeline: string[];
  forgedClueIds: string[];
  stats: PlayerStat[];
  durationMs: number;
  handlerId: string;
  lastShot: { targetId: string | null; hit: boolean } | null;
}

export interface PublicState {
  code: string;
  phase: Phase;
  /** Identifies the current step. Step-bound actions must echo it so late clicks can't leak into the next step. */
  stepKey: string;
  phaseEndsAt: number | null;
  phaseDuration: number;
  serverNow: number;
  hostId: string;
  players: PublicPlayer[];
  gameNumber: number;
  gameStartedAt: number | null;
  missionIndex: number;
  mission: PublicMission | null;
  reports: MissionReport[];
  intel: IntelClue[];
  voteCandidates: string[];
  voteReveals: VoteReveal[];
  results: ResultsData | null;
  disclosures: Disclosure[];
  tips: AnonTip[];
  auction: AuctionResult | null;
  detainedId: string | null; // set during the last-shot phase
}

export interface PrivateState {
  you: string;
  /** Your personal rejoin PIN — required to reclaim your seat from another device. Never shared. */
  pin?: string;
  role?: Role;
  objective?: string;
  directive?: string;
  mission?: MissionPriv;
  debrief?: { mode: 'forge' | 'flag'; picked: string | null; locked: boolean };
  myVote?: string;
  notes?: string[]; // your own private case file (clues you held, what you inspected, …)
  gadget?: GadgetState; // agents only
  registry?: string[]; // traitor only: which agent holds which gadget
  handler?: { dossier: string[] }; // the Handler only: traitor + one innocent, unordered
  disclosable?: string[]; // lines of your own mission file you may publish (once)
  disclosed?: boolean;
  tipped?: boolean;
  allIn?: boolean;
  bid?: number;
}

/* ---------------- messages ---------------- */

export type MissionAction =
  | { vote: string }
  | { pick: string[] }
  | { approve: boolean }
  | { card: 'secure' | 'sabotage' }
  | { inspect: string }
  | { answer: number }
  | { commit: number }
  | { send: number[] };

export type ClientMsg =
  | { t: 'hello'; token?: string }
  | { t: 'create'; name: string }
  | { t: 'join'; code: string; name: string; pin?: string }
  | { t: 'rename'; name: string }
  | { t: 'ready'; ready: boolean }
  | { t: 'start' }
  | { t: 'leave' }
  | { t: 'ack'; key?: string }
  | { t: 'mission'; action: MissionAction; key?: string }
  | { t: 'debrief'; target: string | null; bid?: number; key?: string }
  | { t: 'vote'; target: string; allIn?: boolean; key?: string }
  | { t: 'gadget'; target: string; mission?: number }
  | { t: 'disclose'; index: number }
  | { t: 'tip'; target: string; template: number }
  | { t: 'lastshot'; target: string }
  | { t: 'replay' }
  | { t: 'ping' };

export type ServerMsg =
  | { t: 'welcome'; token: string }
  | { t: 'state'; pub: PublicState; priv: PrivateState }
  | { t: 'left' }
  | { t: 'error'; message: string }
  | { t: 'pong'; now: number };

/** Message types that are only valid for the step they were sent in (must carry `key`). */
export const STEP_BOUND = ['ack', 'mission', 'debrief', 'vote'] as const;

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 5;
