# Putting PROJECT: DECEPTION online (free) — step by step

When you're done, your friends open one link like **`https://project-deception.onrender.com`**
on their phones and play with you — free, for as long as you like.

You don't need Vercel or Supabase. One free Render service runs both the website and the
live game server. There are **no API keys or passwords** to set up.

---

## What you need (both free)

| Account | What it's for | Sign up |
|---|---|---|
| **GitHub** | Stores your project's code online | https://github.com/signup |
| **Render** | Runs the website + game server | https://render.com → *Get Started* → **sign in with GitHub** |

Tip: sign in to Render *with your GitHub account*. Then Render can see your projects with one click.

---

## Step 1 — Put the code on GitHub

1. Log in to GitHub and click **+** (top right) → **New repository**.
2. **Repository name:** `project-deception`
3. Choose **Private** (only you can see the code — the game still works for everyone) or **Public**.
4. **Leave everything else empty** — do *not* tick "Add a README", ".gitignore" or "license".
5. Click **Create repository**. Copy the address it shows, e.g. `https://github.com/YOURNAME/project-deception.git`.
6. Upload the code. The project is already prepared as a Git repository, so this is just:

   ```powershell
   git remote add origin https://github.com/YOURNAME/project-deception.git
   ```
   ```powershell
   git push -u origin main
   ```

   A browser window opens asking you to log in to GitHub and approve — click **Authorize**.
   (Or just send Claude the address from step 5 and it will run these for you; you only do the login.)

Refresh the GitHub page: you'll see the project's files. Your code is now safely stored online.

---

## Step 2 — Connect GitHub to Render and deploy

1. In Render, click **+ New** → **Blueprint**.
2. Render asks to connect GitHub → **Connect GitHub** → choose *Only select repositories* →
   pick `project-deception` → **Install / Authorize**.
3. Select the `project-deception` repository. Render finds the file `render.yaml` in the project,
   which already contains every setting:
   - plan **Free**, runtime **Node 22**
   - build command `npm ci --include=dev && npm run build`
   - start command `npm start`
   - health check `/health`
   - `TRUST_PROXY=1` (so the game sees each player's real connection)
4. Give the blueprint a name (anything, e.g. `deception`) and click **Apply** / **Deploy Blueprint**.
5. Wait 3–5 minutes. Watch the log; it ends with
   `PROJECT: DECEPTION server listening …` and the service turns **Live** (green).
6. At the top of the service page you'll see your link, e.g. `https://project-deception.onrender.com`
   (Render adds a few random letters if the name is taken). **That's your game's address.**

You don't have to type any settings yourself — `render.yaml` does it.

---

## Step 3 — Test it before you share the link (your "preview")

Nobody knows the link until you send it, so this first run *is* your private preview.

1. **On your computer:** open the link. You should see the loading screen → *Enter terminal* → the menu.
   (First visit after a while? It can take about a minute to wake up — see "Good to know".)
2. **Automatic multiplayer test over the internet** — this plays a complete 5-player game with bots
   on the real website and checks that nothing secret leaks:

   ```powershell
   npm run smoke -- https://project-deception.onrender.com
   ```

   It must end with **"All smoke checks passed ✔"**. (Or ask Claude to run it with your link.)
3. **Different devices & connections:** on your phone, **turn Wi-Fi off** (use mobile data) and open the link.
   Create a room on the computer, join it from the phone with the 4-letter code. Both screens update live.
4. **One real round** with a friend or two — then you're ready to share.

---

## Step 4 — Share it

Send the link in your group chat. Friends need nothing installed: they open it, tap
**Join with code**, and type the room code from your screen. 4–5 players per game.

---

## Good to know

- **It naps when nobody plays.** On the free plan the server sleeps after 15 minutes without players.
  The next visitor waits about a minute while it wakes. Open the link yourself a minute before game night.
  It stays awake as long as people are connected.
- **Updating the game later:** change the code, then `git add -A`, `git commit -m "what changed"`,
  `git push`. Render rebuilds automatically in a few minutes. Don't push while friends are mid-game —
  a redeploy restarts the server and ends running games.
- **Games aren't saved to a database.** A game lives in the server's memory while you play; scores
  are per room. Nothing personal is stored.
- **Secure by default:** Render gives you HTTPS automatically, so roles and votes are encrypted on the way.
- **Being found on Google:** your site allows search engines (it serves `robots.txt` and `sitemap.xml`).
  To speed things up, add it in **Google Search Console** (https://search.google.com/search-console) →
  *URL prefix* → your link → verify → *URL inspection* → **Request indexing**. Listing can take days,
  and a search for "Project Deception" may also show other things — sharing the link is the reliable way.
- **Free-plan limits (Render, 2026):** 750 free hours/month (enough for one service all month) and a
  monthly bandwidth allowance that a friends' party game won't come close to.

## Troubleshooting

| You see | Do this |
|---|---|
| Build failed on Render | Open the deploy log; the last red lines say why. Re-run with *Manual Deploy → Clear build cache & deploy*. |
| Page loads slowly the first time | Normal after a nap — wait ~1 minute. |
| "Contacting server" for a long time | Refresh once. Check the service is **Live** in Render. |
| A friend can't join | Check the 4-letter code; rooms hold 5 players max and can't be joined once a game has started (except to rejoin your own seat with codename + PIN). |
