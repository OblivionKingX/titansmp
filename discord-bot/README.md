# ObsidianNetwork Discord Bot

Local Discord bot for ObsidianNetwork. It keeps the old `/info` command and now also runs the work that the old bots and cloud jobs did.

| Feature | What it does | When |
| --- | --- | --- |
| `/info player:<name>` | Live player embed over RCON (`ob playerinfo`): status, title, clan, level, rank, balance, first join, playtime, kills/deaths, K/D, blocks, mob/boss kills. | On command |
| `/punishment player:<name>` | Staff only (members who can view #server-punishments, or the guild owner). Shows the punishment history of a Minecraft player: every ban, mute, kick and warning, newest first, with the reason and who punished them, plus duration, status, case number and proof link for bans and mutes. Reads the Supabase `punishments` table and the #server-punishments channel (kicks and warnings are only there). 5 entries per page; more than 5 get page buttons: Previous, the page number, Next. The reply is visible to everyone in the channel and is deleted automatically after 2 minutes. | On command |
| Welcome message | Pings the new member and posts the welcome embed (steps 1–4, buttons, footer `ObsidianNetwork · obsidiannetwork.sryze.cc`) in the welcome channel (`#👑・welcome`) only. Uses the same copy as the site (`netlify/functions/_lib/discord-messages.js`). `src/welcome-guard.js` deletes old bot welcome messages in #general (old SCNX bot, old Netlify scheduler); when the message came from the old Netlify scheduler, the member gets the normal welcome in `#👑・welcome` instead. | On join, plus a sweep every minute for members who joined while the bot was off; guard on messages in #general and every minute |
| Member role on join (replaces Carl-bot autorole) | `src/member-role.js`: gives the **Member** role (`1581015553353715893`) to every new human member on join. Bots, the server owner and members who already have the role are skipped. A sweep runs 7 s after start and every minute for members who joined while the bot was off. | On join + every minute |
| Rank sync | Calls the same handler as `netlify/functions/discord-role-sync.js`: linked accounts get their Discord rank roles. Runs when the bot role has Manage Roles. | Every 2 minutes |
| Website player sync | Reads `ob playerinfo` for online players and known rows, writes `players` (Players page and player profiles). | Every 2 minutes |
| Leaderboard sync | Runs the `rcon-bridge` sync (`player_data`: gold, points, playtime points; forum activity points; island top; pending shop purchases) and writes the player leaderboards (kills, levels, playtime, deaths, mobkills, blocksmined, money) from the `ob playerinfo` numbers, so the leaderboard matches the player profiles. Replaces the failing GitHub Actions schedules. | Every 10 minutes |
| Anti-nuke | Copied from the SCNX "Anti-Nuke Protection" module: 18 action thresholds, exempt users (owner, Kilian), strip-roles response, log channel, ping roles Owner + Developer. Runs when the bot role can read the audit log. | Audit log read every 10 seconds |
| Minecraft bridge | `src/mc-bridge.js`: the ObsidianCore plugin posts JSON to `POST /mc/event` (header `X-MC-Secret`). Chat goes to #minecraft-chat as the whole in-game chat line (rank, name, tag, level and text), the server console log to #console, punishments (ban, mute, kick, warn, lift; in-game or website) to #server-punishments, online/offline to the staff #server-status, boss spawns/defeats to #bosses, and ObsidianCore big server events to #events; every message in #events and #bosses pings only the Events role. A pinned live **Server Status** message in the public #server-status channel (visible to Verified members) shows online/offline, the Java IP (`play.obsidiannetwork.sryze.cc`), the Bedrock IP (`bedrock.obsidiannetwork.sryze.cc`, port `443`), players online and the version; the bot edits it in place every 30 s and reuses it after a restart. A message typed in #minecraft-chat is relayed to the game chat as `[Discord] Name » message` with an RCON tellraw command (bot and webhook messages are ignored; one message per second per user). All messages are gold-style ObsidianNetwork embeds. | On each event; RCON `list` poll every 30 s |
| Console commands | Admin, Developer, Owner (or the guild owner) type a command in #console; the bot runs it over RCON and replies with an embed. Other members can read the channel but cannot send. | On message in #console |
| Events role button | The pinned announcement in #events pings @everyone and has an **Events** button. A click adds or removes the Events role. | On button click |
| Role buttons (replaces Dyno) | `src/roles.js`: two messages in #information. **Which version do you play?** gives or takes the Java and Bedrock roles; **Pick your ping roles** gives or takes Announcements, Giveaways and Updates. A second click takes the role away. The bot answers with a private confirmation. | On button click |
| Prefix commands (replaces Dyno) | `?ip` (server IP and status channel), `?rules`, `?tickets`/`?ticket`, `?info`, `?verify`, `?suggest`, `?help`. The bot replies with a gold embed; one reply per member every 3 s. Channels in `ignoreChannelIds` (#console, #minecraft-chat) are skipped. | On message |
| Support tickets (replaces Ticket Tool) | `src/tickets.js`: the panel in #tickets has an **Open a Ticket** button. A click opens `ticket-NNNN` in the TICKETS category for the member and the Staff Team (private to @everyone). The **Close Ticket** button (ticket owner or staff) saves an HTML transcript to #log-tickets and deletes the ticket channel. The old ticket-0010 has the same Close button. | On button click |
| Suggestions (replaces Carl-bot) | `src/suggestions.js`: `/suggest idea:<text>` in #suggestions posts a gold embed with 👍 and 👎 reactions and **Approve / Deny / Done** buttons for staff (one suggestion per member every 30 s). The status and the colour change when staff press a button. | On command / button |
| Server log (replaces Carl-bot) | `src/logging.js`: posts embeds in #channel_logs for member join/leave, role changes, avatar, username and nickname changes, timeouts, channel create/delete/update (with permission overwrite changes), role create/delete/update, message delete/bulk delete/edit, thread create/delete and server name/icon changes. Bot accounts, webhooks, managed (bot) roles and ticket channel messages are skipped. | On each event |
| Leveling (replaces AmariBot) | `src/levels.js`: 15–25 XP per message (one gain per member per minute), level-up messages only in `#🏆・level-up` (`DISCORD_LEVEL_UP_CHANNEL_ID`; if that channel is missing, no level-up message is posted anywhere else), `:?rank`, `:?top` and `/rank [user]`. XP needed for level L = 5·L² + 50·L (level 1 = 55 XP). XP is stored in Supabase `documents` rows `discord_levels/<guild>/<user>`. Old AmariBot XP is not moved. | On message / command |
| Backup (replaces Xenon) | `src/backup.js`: saves a JSON snapshot of the server settings, every role and every channel with its permission overwrites, and the emojis in Supabase `documents` rows `discord_backups/<guild>/<time>`. The newest 14 snapshots are kept. One snapshot runs 30 s after start and then every 24 h; `/backup` (owner or Manage Server) saves one now. The data is for a manual restore; the bot never restores by itself. | At start, every 24 h, on command |

The bot now replaces the other server bots: Dyno (role buttons and ? commands), Ticket Tool (tickets), Carl-bot (server log and suggestions), AmariBot (leveling) and Xenon (backups). The old SCNX ObsidianNetwork custom bot (welcome, anti-nuke) is replaced too. The old Netlify scheduled functions (`discord-welcome`, `discord-role-sync`) can stay on: welcomes use the shared `discord_greets` claim table, so a member gets only one greeting. The Tebex bot belongs to the Tebex webstore; invite it again if the store later needs Tebex Discord features.

## Data sources

The bot reuses files from this repository: `netlify/functions/_lib/discord-messages.js` (welcome copy), `netlify/functions/discord-welcome.js` and `discord-role-sync.js` (scheduled handlers), `rcon-bridge/src/*` (RCON + leaderboard sync) and two `node_modules` folders: `discord-bot/node_modules` and the root `node_modules`. The root install provides `@supabase/supabase-js`, `rcon-client` and `dotenv` for the reused `netlify/functions/_lib` and `rcon-bridge/src` files. Keep `discord-bot/` inside the repository and run `npm install` at the repository root too.

- Discord: the `ObsidianNetwork` bot (token in `discord-bot/.env`).
- Minecraft: RCON (`ob playerinfo`, `papi parse`, `list`) with the values in `discord-bot/.env`.
- Website: Supabase with `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from the project root `.env`.

## Setup

This workspace is already set up. Start the bot with `cd discord-bot && npm start`, or on Windows double-click `discord-bot/start-bot.bat`. Keep the bot window open while the bot should run.

Fresh setup:

1. Create the app in the [Discord Developer Portal](https://discord.com/developers/applications), copy the Application ID and bot token.
2. On the **Bot** page, enable **Server Members Intent** (needed for the welcome greeting, the member sweep and the rank sync) and **Message Content Intent** (needed for console commands typed in #console).
3. Invite the bot with scopes `bot` and `applications.commands` and at least Send Messages + Embed Links.
4. Fill `discord-bot/.env` (copy from `.env.example`): token, application ID, RCON. The root `.env` holds the Supabase keys.
5. `cd discord-bot && npm install && npm start`.

## Discord permissions

- `/info` and the welcome message in `#👑・welcome` work with View Channel, Send Messages and Embed Links. Members need View Channel in `#👑・welcome` to see the greeting (the channel is read-only for them).
- `/punishment` needs the bot role to read #server-punishments (View Channel, Read Message History; the role has Administrator) and Supabase (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`). Only members who can view #server-punishments and the guild owner can use the command.
- The public server status message needs View Channel, Send Messages, Embed Links and Pin Messages (or Manage Messages) in the public #server-status channel; the Administrator bot role covers it.
- Role buttons and the **Member** role on join need **Manage Roles** and a bot role above Java, Bedrock, Announcements, Giveaways, Updates and Member (Administrator covers it).
- Tickets need **Manage Channels** and **Manage Roles**, View/Send/Embed Links/Attach Files in #tickets, and View Channel + Send Messages + Embed Links + Attach Files in #log-tickets.
- The server log needs View Channel, Send Messages and Embed Links in #channel_logs. `/suggest` needs Send Messages and Embed Links in #suggestions.
- Leveling uses the Server Members and Message Content intents (already on) and Supabase for the XP rows. The bot needs View Channel, Send Messages and Embed Links in `#🏆・level-up` (Administrator covers it); @everyone can view the channel but not send messages. `/backup` works only for the server owner or a member with Manage Server.
- The rank sync job starts only when the bot role has **Manage Roles**, and the bot role must be above the roles it gives.
- Anti-nuke starts only when the bot role has **View Audit Log** (or Administrator). To take roles it also needs **Manage Roles** and a position above the member roles: the bot can remove only roles below its own role.
- The bot checks these permissions at startup and prints `off` messages for the jobs it cannot run. Restart the bot after a role change. Give the `ObsidianNetwork` bot role **Administrator** and move it above the staff roles (above Admin / Management; the old SCNX bot role was in the top area) to turn everything on.

## Run 24/7 on Render (free plan + uptime monitor)

Live setup (25 Dec 2026): Render web service `obsidiannetwork-discord-bot` at https://obsidiannetwork-discord-bot.onrender.com (Blueprint `obsidiannetwork-bot`, free plan, Frankfurt), built from the branch `bot-render`. The GitHub repo `OblivionKingX/titansmp` is connected in Render, so a push to `bot-render` starts a deploy. UptimeRobot monitor `obsidiannetwork-discord-bot.onrender.com/` (HTTP(s), every 5 minutes) keeps it awake; the UptimeRobot account uses **Login with GitHub** (OblivionKingX). The laptop copy is off.

To update the deployed bot:

1. Put the changed bot files on the branch `bot-render` and push it (`git push origin bot-render`). Render deploys only from this branch; the local `main` branch is not used.
2. Render starts the deploy automatically (Auto-Deploy: On Commit). Wait for **Live** in the Deploys tab, then look at **Logs** for `[Bot] Logged in as ObsidianNetwork#2015.`.
3. If no deploy starts, open [dashboard.render.com](https://dashboard.render.com) → `obsidiannetwork-discord-bot` → **Manual Deploy → Deploy latest commit**.

The repository has a Render Blueprint (`render.yaml`). It runs the bot as a Render **web service** on the free plan:

- Render free web services sleep after 15 minutes without incoming web traffic.
- When Render runs the bot, it sets a `PORT` value. The bot then opens a small web server on that port and answers `GET /` with `200 OK`.
- An uptime monitor (UptimeRobot, free plan) requests the service URL every 5 minutes. That request is incoming web traffic, so Render does not put the service to sleep.
- The free plan gives 750 instance hours per workspace each month. One service that runs all the time uses about 730–744 hours, so the bot fits. Do not keep a second free service awake at the same time (see the old `rcon-bridge` service below).

Steps:

1. Push the code to GitHub. The Blueprint deploys from the branch `bot-render` (`branch: bot-render` in `render.yaml`). That branch needs these paths:
   - `render.yaml`, `package.json` and `package-lock.json` at the root (the root install gives `@supabase/supabase-js`, `rcon-client` and `dotenv` to the reused code)
   - `discord-bot/` without `.env` and `node_modules/` (`.gitignore` keeps them out)
   - `rcon-bridge/src/`
   - `netlify/functions/_lib/supabase.js`, `netlify/functions/_lib/discord-messages.js`, `netlify/functions/_lib/discord-ranks.js`
   - `netlify/functions/discord-welcome.js`, `netlify/functions/discord-role-sync.js`
2. Make a Render account at [dashboard.render.com](https://dashboard.render.com) (sign in with GitHub).
3. Click **New → Blueprint**, connect the repository, pick the branch `bot-render`, then click **Deploy Blueprint** (or **Apply**).
4. Render asks for the 8 secret values (`sync: false` in `render.yaml`). Copy them from `discord-bot/.env` and the root `.env`: `DISCORD_BOT_TOKEN`, `DISCORD_APPLICATION_ID`, `RCON_HOST`, `RCON_PORT`, `RCON_PASSWORD`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `MC_BRIDGE_SECRET` (any long random value; put the same value in `secret` in `plugins/ObsidianCore/discord.yml` on the Minecraft server).
5. Wait for the deploy. Open `https://<service-name>.onrender.com/` in a browser: it must show `ObsidianNetwork bot is online`. The log shows `[Web] Keep-alive server listening on port ...` and `[Bot] Logged in as ObsidianNetwork#2015.`
6. Set up the uptime monitor: UptimeRobot (free account) → **Add New Monitor** → **HTTP(s)** → URL = the service URL from step 5 → interval **5 minutes**.
7. Stop the copy on your laptop, so only one bot runs.

Notes:

- The uptime monitor is the only thing that keeps the free service awake. If the UptimeRobot monitor is paused or the account is deleted, Render sleeps the bot after 15 minutes. Log in to UptimeRobot with **Login with GitHub** (OblivionKingX); check the monitor after changes.
- Render can restart or limit free services (for example after heavy outbound traffic). If the bot is offline, open the service URL to wake it (about 1 minute), or start the laptop copy.
- The web server answers `GET /` and `HEAD /` with `200 OK`, and accepts Minecraft bridge events on `POST /mc/event` (only with the correct `X-MC-Secret`); other paths and methods get `404`.
- A paid Render **background worker** ($7/month, Starter plan) needs no web server and no monitor. To use it, set `type: worker` and `plan: starter` in `render.yaml` and skip the monitor.
- The old `rcon-bridge` Render web service is not part of this Blueprint and is not used by the bot. If it also uses free instance hours, suspend it in the Render Dashboard.

The bot uses the same Discord app, so the Discord permissions above still apply. Keep **Server Members Intent** and **Message Content Intent** on in the Discord Developer Portal.

The Minecraft bridge needs one more Render environment variable: `MC_BRIDGE_SECRET` (a long random value). Put the same value in `secret` in `plugins/ObsidianCore/discord.yml` on the Minecraft server. Without the variable the bot still runs, but `POST /mc/event` is off and the log shows `[Minecraft] Event bridge is off`.

## Environment variables

Required in `discord-bot/.env`: `DISCORD_BOT_TOKEN`, `DISCORD_APPLICATION_ID`, `RCON_HOST`, `RCON_PORT`, `RCON_PASSWORD`.

The live Minecraft RCON port is `27298`. The Phase 89 reset moved it from `21033`; the bot ignores the old closed port `21033` and uses `27298` (`src/config.js`). Set `RCON_PORT=27298` in the Render environment.

Required in the project root `.env`: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.

Required for the Minecraft bridge (Render environment): `MC_BRIDGE_SECRET` (same value as `secret` in `plugins/ObsidianCore/discord.yml` on the Minecraft server).

Optional (defaults are the live server values): `DISCORD_GUILD_ID`, `DISCORD_GENERAL_CHANNEL_ID` (#general), `DISCORD_WELCOME_CHANNEL_ID` (`#👑・welcome`, welcome message), `DISCORD_VERIFIED_ROLE_ID`, `DISCORD_MEMBER_ROLE_ID` (Member role given on join), `DISCORD_INFO_CHANNEL_ID` (restrict `/info` to one channel), `PLAYER_SYNC_MINUTES` (2), `BRIDGE_SYNC_MINUTES` (10), `ROLE_SYNC_MINUTES` (2), `WELCOME_SWEEP_MINUTES` (1), `ANTINUKE_POLL_SECONDS` (10), `MC_STATUS_POLL_SECONDS` (30), `DISCORD_EVENTS_CHANNEL_ID`, `DISCORD_EVENTS_ROLE_ID`, `DISCORD_MC_CONSOLE_CHANNEL_ID`, `DISCORD_MC_CHAT_CHANNEL_ID`, `DISCORD_MC_PUNISH_CHANNEL_ID`, `DISCORD_MC_STATUS_CHANNEL_ID` (staff #server-status), `DISCORD_MC_PUBLIC_STATUS_CHANNEL_ID` (public #server-status), `MC_SERVER_IP` (`play.obsidiannetwork.sryze.cc`), `MC_BEDROCK_IP` (`bedrock.obsidiannetwork.sryze.cc`), `MC_BEDROCK_PORT` (`443`), `DISCORD_MC_BOSS_CHANNEL_ID` (#bosses), `DISCORD_MC_CONSOLE_ROLES` (comma-separated role IDs: Admin, Developer, Owner), `DISCORD_LOG_CHANNEL_ID` (#channel_logs), `DISCORD_SUGGESTIONS_CHANNEL_ID` (#suggestions), `DISCORD_LEVEL_UP_CHANNEL_ID` (`#🏆・level-up`, level-up messages only), `DISCORD_TICKETS_CHANNEL_ID` (#tickets), `DISCORD_TICKETS_CATEGORY_ID` (TICKETS category), `DISCORD_TICKET_LOG_CHANNEL_ID` (#log-tickets), `DISCORD_TICKET_STAFF_ROLE_ID` (Staff Team role), `BACKUP_HOURS` (24).

## Checks

```
npm run test:stats      # live RCON checks for /info (uses the real Minecraft server)
npm run test:antinuke   # offline anti-nuke checks
npm run test:bridge     # offline Minecraft bridge checks
npm run test:punishments # offline /punishment checks
npm run test:replace    # offline role buttons, tickets, suggestions, logging, leveling and backup checks
```

## Important

The Discord Developer Portal does not host the bot. It only stores the bot account. The bot process must run on a computer or server that stays on (your PC while it is on, or a Render web service with an uptime monitor for 24/7, see above). If the bot process stops, `/info`, the welcome messages and the syncs stop.
