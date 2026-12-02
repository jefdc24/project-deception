# PROJECT: DECEPTION

A real-time social deduction party game for **4–5 players**, each on their own phone or computer.
One player is secretly the **traitor**. Two missions, one investigation, one vote. 12–15 minutes.

## Quick start (same Wi-Fi)

```powershell
npm install
npm run build
npm start
```

The server prints addresses such as `http://192.168.1.20:3001`. Everyone on the same Wi-Fi opens that
address on their phone. One person taps **Create operation**, the others **Join with code**.
(Windows may ask to allow Node.js through the firewall the first time: allow it on private networks.)

Development mode with hot reload: `npm run dev` → open `http://localhost:5173`.

## Playing online (friends in different places)

**See [DEPLOY.md](DEPLOY.md)** for the beginner step-by-step guide (GitHub → Render, free).
The included `render.yaml` blueprint configures everything; no API keys are needed.
After deploying, verify the live site with `npm run smoke -- https://your-app.onrender.com`.

Any Node host with WebSocket support works the same way (`npm ci --include=dev && npm run build`, then
`npm start`; set `TRUST_PROXY=1` when running behind a reverse proxy).
Share the resulting `https://…` link; room links look like `https://your-app/?room=ABCD`.

## Architecture

| Part | Tech | Responsibility |
|---|---|---|
| `server/` | Node + `ws` + TypeScript | Authoritative game state, timers, validation |
| `src/` | React 18 + TypeScript + Tailwind (Vite) | 12 screens, synthesised audio |
| `shared/types.ts` | TypeScript | Network protocol |

**Why not Supabase?** Secret roles, mission answers and votes must never reach other players' browsers,
and every action must be validated. With Supabase that means Edge Functions + row-level security + credentials.
A tiny authoritative server does it directly, runs with zero setup, and deploys in one click.

**Security model**
- All game state lives in server memory. Each player receives a personalised snapshot: shared public state +
  *only their own* private state (role, clues, sector, rule, forgery). Roles are revealed publicly only on the results screen.
- Every action is validated server-side: phase, membership, leader-only actions, agents cannot play SABOTAGE,
  one vote per player, no self-votes, runoff candidates only, host-only start/replay, scores computed on the server.
- Per-tab session tokens (`sessionStorage`) restore your seat after a refresh or dropped connection.
- **Seat reclaim needs a PIN.** Each player gets a private 4-digit rejoin PIN (shown in the lobby, remembered on that
  device). Reclaiming a disconnected seat from another device requires codename **and** PIN; 5 wrong PINs lock the
  seat for 2 minutes, and a successful reclaim rotates the session token so the old device is locked out.
- **Step keys.** Every step-bound action (ack, mission action, debrief pick, ballot) carries the step it was made in;
  a late click that arrives after the step changed is rejected instead of counting toward the next step.
- **Transport hardening:** 4 KB message cap (oversized frames close only that socket — the server survives), per-socket
  rate limit, per-IP connection cap (40), room-code brute-force throttle (15 misses/min/IP), room cap (1000),
  same-origin check on WebSocket upgrades (`ALLOWED_ORIGINS` env for extra origins), every message and every room's
  clock wrapped so one bad input or game can't crash the process.
- **HTTP hardening:** strict `dist/` path containment, malformed URLs → 400, CSP, `nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: no-referrer`.
- Heartbeat to detect dead phones; empty rooms are garbage-collected and removed seats' tokens are revoked.

## Game flow & timing

| Stage | Max time | Advances early when |
|---|---|---|
| Lobby | — | Host launches (4–5 connected, all ready) |
| Role reveal | 25 s | Everyone taps *Understood* |
| Briefing ×2 | 1:00 | Everyone taps *Ready up* |
| Mission ×2 | 2:30 (1:30 with *Rush job*) | Mission completes |
| Debrief ×2 | 20 s | Everyone locks a pick |
| Investigation | 4:00 | Everyone is *Ready to vote* |
| Final vote | 1:00 | Everyone voted |
| Runoff (ties only) | 25 s | Everyone voted |
| Last shot (traitor detained only) | 20 s | The traitor fires |

Worst case with every timer expiring: **13.8 minutes**; typical play (people ready up early) lands around 11–13 minutes
plus the results screen. A hard ceiling forces the vote at 17 min and results at 19 min.

## Rules & balance

**Intel economy.** Each **successful** mission produces a genuine intercept: *"X is verified loyal"*.
Each **failed** mission lets the traitor forge an identical-looking intercept (naming anyone, even themselves) — **and**
produces a genuine, unforgeable **counter-intel sweep**: *"the traitor is one of A, B, C"* (names sorted alphabetically).
Failing a mission therefore always costs the traitor something.

**Mission twists.** ~80% of missions roll a modifier, announced at the briefing: *Rush job* (90 s clock), *Sealed log*
(individual actions hidden), *Body-cam* (one random player's true conduct published), *High stakes* (double mission
points), *Radio silence* (no talking for 30 s), *Inside source* (a random agent privately learns another loyal agent).
Never two traitor-favouring twists in one game.

**Malfunctions.** Field operations fail on their own ~15% of the time. Publicly known, revealed only after the game —
so a failed operation is never automatic proof of sabotage.

**Gadgets.** Every agent gets one, from a double deck (duplicates possible): *Wiretap* (the truth about one player in one
mission), *Polygraph* (75% accurate), *Tracker* (who a player picked in the debriefs — a forgery looks like a pick),
*Double ballot* (your vote counts twice, publicly). The traitor gets no gadget but sees the full **gadget registry**,
so they can claim a gadget and discredit real holders.

**Five social mechanics.**
1. **The Handler & the Last Shot** — one random agent secretly holds a dossier naming the traitor and one innocent.
   If the traitor is detained they get 20 s to name the Handler; a hit steals the win. The Handler earns +2 if agents win.
2. **Verified Disclosure** — once per game, publish one line of *your own* mission file with an HQ stamp of authenticity.
   What you choose *not* to show is half the story.
3. **Anonymous Tips** — once per game, post one tip from a short list ("X lied about their intel", "X can be trusted"…).
   Tips are shuffled and carry no author.
4. **Intel Auction** — in the first debrief everyone secretly bids 0–2 points. The winner is announced and pays;
   an agent buyer gets genuine private intel, a traitor buyer gets nothing (and can claim anything).
5. **All-in Ballot** — when voting, optionally go all-in: agents +2 if their suspect is the traitor, −2 if not;
   the traitor +2 for surviving, −2 if caught.

**Vote.** Weighted plurality detains. A tie → runoff between the tied players; a second tie → the traitor escapes.

**Points** (cumulative across rematches): agents win +3, traitor wins +5; +1 per successful mission (agents) or
failed mission (traitor), doubled under *High stakes*; +1 correct vote; +1 secret directive; +1 personal mission objective.

**16 mission templates across 5 mechanics** (two different mechanics per game):

| Mechanic | Templates | Traitor's lever | Agents' counter |
|---|---|---|---|
| Deduction | Cut the Wire, Safehouse Locator, The Courier, Intercepted Frequency | Knows the answer, has no real intel, lies | Agents' eliminations overlap; single-source claims are suspicious; votes are published |
| Operation | Extraction Run, Vault Infiltration, Server Room Breach, Blackout Protocol | Plays SABOTAGE when on the team | Team picks & approvals are public; leader inspection; forensics pair |
| Observation | Surveillance Grid, Crowd Watch, Satellite Sweep | Sees the true total, misreports own sector | Recovered footage reveals 2 real sector counts |
| Allocation | Power Cell Split, Fuel Reserve, Bribe Fund | Commits nothing anonymously | Anonymous ledger histogram; but greedy agents with personal directives create cover |
| Relay | Cipher Relay, Dead Drop Chain | Alters the code passing through | Players can share rules; one link's log is leaked |

## Testing

```powershell
npm test
```

Boots the real server with compressed time and plays ~26 complete games (incl. one per twist, double ballot and forced malfunctions) with bot clients over real WebSockets:
4- and 5-player games, every traitor seat, mission success/failure, detain/innocent/tie→runoff/deadlock outcomes,
disconnect + token reconnect + rejoin-by-name, an AFK player (all timeouts), triple replay,
privacy assertions on every message, and rejection of self-votes, double votes, agent sabotage and non-host commands.

`npm run audit` runs the security & robustness suite: malformed/oversized/hostile messages, path traversal, forged
tokens, seat-hijack attempts (no PIN, wrong PIN, PIN brute force, token rotation), stale-step actions, simultaneous
and duplicate ballots, all-in rules, host loss mid-game + return, full replay reset, secret-state isolation across a
whole game, origin check, per-IP caps, room-code brute force and a client connecting over the real LAN address.

Solo playtesting: create a room in the browser, then fill it with bots:

```powershell
npx tsx test/bots.ts ABCD 3
```
