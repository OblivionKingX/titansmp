# VireonNetwork — Supabase setup

The site no longer uses Google Firebase for data. Accounts, ranks, profile
pictures, bios, news, forums, points, coins, shop orders and presence now live
in Supabase (Postgres + Auth + Storage + Realtime).

The browser talks to Supabase with `frontend/supabase-global.js`, which exposes
the same function names the pages already used (`ref`, `get`, `set`, `onValue`,
`signInWithEmailAndPassword`, …). No page had to be rewritten.

```
frontend/supabase-config.js   project URL + publishable key
frontend/supabase-client.js   client, auth, storage, callable functions, Firestore-style API
frontend/supabase-db.js       Realtime-Database-style API mapped onto tables
frontend/supabase-global.js   single entry point (window.supabaseApp)
supabase/schema.sql           tables, RLS, triggers, storage bucket, realtime
supabase/migrate-firebase.mjs move an old Firebase export into Supabase
supabase/functions/send-webhook  older Discord webhook proxy, not deployed (see Netlify function)
netlify/functions/_lib/supabase.js  one secret-key Supabase client for the functions
```

## Status (10 December 2026)

Done and tested on the live project:

- `schema.sql` applied: 25 tables, RLS on all of them, triggers, RPCs,
  18 tables in the Realtime publication, public `avatars` bucket.
- Auth: site URL `https://titannetwork.eu`, redirect allow list for the live
  site and local dev. **Confirm email is on**: a new player must enter the
  code from the email before the account can log in.
- Email: the Resend domain is verified, custom SMTP is connected, and the
  branded code email was tested on 11 December 2026.
- Owner rows in `email_roles`, profiles backfilled for accounts made before
  the trigger existed.
- Browser test on a local copy of the pages: register in the modal, bio and
  picture edit, new forum thread from the Create Post form, presence list,
  sign out. REST test with the same keys: feed post and reply, anonymous
  staff application. Rank escalation and coin minting from the browser are
  refused. On the live domain the test was a guest visit only.
- Live site deployed (Netlify CLI, 10 December 2026). The pages read Supabase
  with the publishable key; the functions read the secret key.
- Server keys are in place: Netlify (all contexts), GitHub Actions secrets,
  root `.env` and `rcon-bridge/.env`.
- The secret key was **rotated** on 10 December 2026. The old key returns 401.
  The live key is the secret named `titanlive2026` in **Settings → API Keys**.
  To read its value, use the reveal button there; a copy made from the masked
  list gives you dots, not the key.

Still to do, by hand:

1. Move the old Firebase data (section 5) and check the webhook settings (section 6).

Google sign-in is on. The site uses the Firebase project only for the Google
account picker. It gets a Google ID token and Supabase verifies it, so the
client secret stays out of the browser.

## Free email verification code

The sign-up form asks for a code from the email before the new account can log in.
The site code is ready. The mail service costs $0. The setup is live; these
steps are kept for reference:

1. **Verify the sending domain in Resend.** Open
   <https://resend.com/domains>, add `titannetwork.eu`, then add the SPF and
   DKIM records it shows at your DNS host. Wait until the status is
   **Verified**. The free plan sends 3,000 mails a month (100 a day).
2. **Connect Resend to Supabase.** Open
   <https://supabase.com/dashboard/project/xlxnmitnwqzvkccodeyd/auth/smtp> and
   turn on custom SMTP:
   - Host: `smtp.resend.com`
   - Port: `465` (SSL)
   - Username: `resend`
   - Password: your Resend API key (the `re_...` value)
   - Sender email: `admin@titannetwork.eu`
   - Sender name: `VireonNetwork`
3. **Turn on the code.** Open
   <https://supabase.com/dashboard/project/xlxnmitnwqzvkccodeyd/auth/providers>
   and turn on **Confirm email** for the Email provider. Keep the OTP expiry at
   3600 seconds (1 hour) and the resend wait at 60 seconds.
4. **Change the mail text.** Open
   <https://supabase.com/dashboard/project/xlxnmitnwqzvkccodeyd/auth/templates>
   and edit **Confirm sign up**. Paste the file
   `supabase/email-templates/confirm-signup.html`. Use the subject
   `Your VireonNetwork verification code`. Keep only `{{ .Token }}` in the
   body. A `{{ .SiteURL }}` link made Supabase send the default email
   instead of this template.
5. **Test.** Register with a real address, read the code, enter it in the
   form. The form signs you in. A wrong or old code shows an error and does
   not create a usable session.

A player cannot log in before the code is correct. The live project sends
these mails through Resend, not the built-in Supabase mailer.

Supabase makes the account row at sign-up, before the code is typed. The row
has no session, so the player cannot log in or use the site until the code is
correct. The profile row waits in the database for that player.

## 1. Restore the project

The project `xlxnmitnwqzvkccodeyd` (`oblivionkingx`) was paused. Open
<https://supabase.com/dashboard/project/xlxnmitnwqzvkccodeyd> and click
**Restore project**. Use another project? Change both values in
`frontend/supabase-config.js`.

## 2. Create the tables

Dashboard → **SQL Editor** → New query → paste all of
`supabase/schema.sql` → **Run**.

The script is idempotent. It creates:

| Old Firebase node | Supabase table |
| --- | --- |
| `users/<uid>` | `profiles` (+ `auth.users`) |
| `pfp/<uid>`, `bios/<uid>` | `profiles.pfp_url`, `profiles.bio` |
| `ranks/<email key>` | `ranks` |
| `nicknames/<email key>` | `nicknames` |
| Firestore `users`, `email_roles`, `team` | `profiles.rank`, `email_roles`, `team` |
| `playerData/<ign>` | `player_data` (gold, points, playtime, `data`) |
| `point_transactions` | `point_transactions` |
| `news` | `news` |
| `threads/<forum>/<thread>` | `threads` |
| `threads/<forum>/<thread>/replies` | `posts` |
| `posts`, `posts/<id>/replies` (community feed) | `feed_posts`, `feed_replies` |
| `online-users`, `online-staff`, `online-guests` | `presence` |
| `leaderboard/<stat>` | `leaderboard` |
| `shop_items`, `shop_transactions`, `pending_purchases` | same names |
| `player_reports`, `staff_applications`, `broadcasts`, `backups` | same names |
| `config/<key>` | `app_config` |
| anything else | `documents` |

It also creates the public `avatars` storage bucket and the RPCs
`increment_profile_counter`, `add_player_balance` and `role_admin`, plus a
trigger that stops a normal user from changing their own rank or e-mail.
Coin and point balances can only be written by the service role.

## 3. Auth settings

Dashboard → **Authentication**:

1. **URL Configuration**: already set to site URL `https://titannetwork.eu`
   with `https://titannetwork.eu/**`, `http://localhost:3000/**`,
   `http://localhost:8888/**` and `http://127.0.0.1:8123/**` allowed.
   Add any other host you deploy to.
2. **Providers → Email**: turn **Confirm email** on to use the code step in
the section above. If it is off, sign-up logs the player in at once and
sends no code.
3. **Providers → Google**: done. The client id and secret come from the
   Firebase project `titannetwork-27026`. **Skip nonce checks** is on because
   the Firebase popup makes the nonce. To use the normal Supabase OAuth flow
   instead, add `https://<project-ref>.supabase.co/auth/v1/callback` as a
   redirect URI in Google Cloud Console and use `signInWithOAuth`.

Owners and admins are seeded by e-mail in `email_roles`:
`oblivionkingx228@gmail.com`, `lowiekstaessen@gmail.com` (owner),
`tadejmuhic8@gmail.com` (co-owner).

## 4. Environment variables

**Netlify** (site settings → environment):

```
SUPABASE_URL=https://xlxnmitnwqzvkccodeyd.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service_role key, never in git>
```

Keep `RCON_*`, `TEBEX_*`, `RESEND_*`, `WEBHOOK_*`.

**rcon-bridge `.env`**:

```
SUPABASE_URL=https://xlxnmitnwqzvkccodeyd.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service_role key>
```

**GitHub Actions secrets**: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
Remove the old `FIREBASE_*` secrets.

**Local scripts** (root `.env`, template in `.env.example`):

```
SUPABASE_URL=https://xlxnmitnwqzvkccodeyd.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<secret key>
```

`test-supabase.js`, `seed-shop.js` and `migrate-firebase.mjs` read this file
with `dotenv`. Both `.env` files are in `.gitignore`.

The service role key is in Dashboard → Project Settings → API keys. It bypasses
row level security, so it belongs only on servers.

## 5. Move the old data

```bash
# Firebase console -> Realtime Database -> menu -> Export JSON
export SUPABASE_URL=https://xlxnmitnwqzvkccodeyd.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=...
node supabase/migrate-firebase.mjs firebase-export.json --dry-run
node supabase/migrate-firebase.mjs firebase-export.json --create-users
```

`--create-users` makes a Supabase account for every old user e-mail, so people
can use "Forgot password". Passwords cannot leave Firebase: every user has to
set a new one, or sign in with Google using the same address.

Without the flag only the data is copied; users then sign up again with the same
username and the script links their profile by e-mail.

## 6. Discord webhooks

The forms post to the Netlify function `netlify/functions/send-webhook.js`.
The webhook URLs stay in Netlify environment variables:

```
WEBHOOK_STAFF_APPLY=...    # channel #staff_apply
WEBHOOK_MEDIA_APP=...      # channel #staff_apply
WEBHOOK_REPORT_PLAYER=...  # channel #staff-submission-channel
WEBHOOK_UNBAN_APPEAL=...   # channel #staff-submission-channel
```

Set them with `netlify env:set NAME value`, then deploy again. The function
accepts only embeds from these four form types, drops any text or name field
and never pings a role.

`supabase/functions/send-webhook` is an older copy of the same proxy. It is not
deployed. Use it only after you remove the Netlify one, so one path stays live. Role changes
(`getUserRole`, `setUserRole`, `listUsers`) run through the `role_admin` SQL
function and do not need an edge function.

## 7. Check Realtime

Dashboard → **Database → Publications** → `supabase_realtime` must contain
`profiles`, `news`, `threads`, `posts`, `feed_posts`, `feed_replies`,
`presence`, `player_data`, `leaderboard`, `point_transactions`, `app_config`,
`documents`. `schema.sql` adds them.

Google sign-in opens a Firebase popup for the Google account picker. If a
browser blocks the popup, allow popups for the site and click the button again.
The first-time "Minecraft username" prompt then runs as usual.

## 7b. Discord sign-in and account linking

The site has a **Continue with Discord** button, and a linked player can attach
Discord to an existing account in **Account settings → Connections**.

Setup, once:

1. **Discord Developer Portal** → New Application `VireonNetwork`.
2. **OAuth2 → Redirects** → add
   `https://xlxnmitnwqzvkccodeyd.supabase.co/auth/v1/callback`.
3. Copy the **Client ID** and **Client Secret**.
4. **Supabase → Authentication → Providers → Discord**: turn it on, paste both
   values.
5. **Supabase → Authentication → Providers**: turn on **Enable Manual Linking**.
   Without it the Link button returns an error.
6. The redirect allow list must hold the site and the local dev host
   (`http://127.0.0.1:4173/**` for the preview server).

Code:

- `frontend/discord-auth.js` starts the flows. It uses `signInWithOAuth` for
  login, `linkIdentity` for the link, `unlinkIdentity` for the unlink.
- `netlify/functions/discord-profile.js` reads the signed-in player's Discord
  name with the secret key. The browser cannot fake it.
- A Discord account with the same address as an existing account links to it
  automatically (Supabase rule). A different address uses the Link button.

A player with no Discord account can still use email and Google. Discord is not
required for any page.

## 7c. Discord chat access for linked accounts only

A member cannot write or talk in the server until their site account has
Discord linked. The site gives them the **Verified** role. Every other member
only reads. There are no voice channels yet; the rule is ready for them.

Setup, once (done on 13 Dec 2026):

1. **Discord Developer Portal → Bot → Reset Token**. Copy the token. Discord
   asks for your 2-step check first.
2. Invite the bot to the server with **Manage Roles**, **Manage Channels**,
   **View Channels** and **Send Messages**, plus Read Message History, Attach
   Files, Add Reactions and Use External Stickers. The channel rule needs
   every one of these, because Discord refuses a rule change that names a
   permission the bot does not have itself. The voice rule also needs
   **Connect**, **Speak** and **Use Voice Activity** on the bot role, for the
   same reason.
3. The **Verified** role sits just above `@everyone`. Its id is
   `1581463072596299887`.
4. `@everyone` lost the write permissions (Send Messages, Add Reactions,
   Attach Files, Embed Links, Use External Emojis, threads). Verified has them.
5. The three channels that allowed `@everyone` to write inside the channel
   (#general, #ask-for-team, #media) no longer do. Every channel is now gated.
6. **Netlify → Environment variables**: `DISCORD_BOT_TOKEN`,
   `DISCORD_GUILD_ID` and `DISCORD_VERIFIED_ROLE_ID` are set for production.

Code:

- `netlify/functions/discord-verify.js` gives or takes the role. It reads the
  caller with the secret key, so one player cannot ask for another player's
  role.
- The site calls it after a Discord login, after a link, and when the player
  presses **Get chat access**. Unlink takes the role away first.
- Opening **Account settings** while linked puts the role back, which covers a
  member who left the server and joined again.

If the role is missing, the player presses **Get chat access** in Account
settings. The page says what is wrong: not linked, not in the server, or
Discord did not answer.

Voice: `@everyone` lost Connect, Speak, Stream, Use Voice Activity, Use
Embedded Activities and Use Soundboard. Verified must get Connect and Speak
back. A bot cannot grant a permission it does not hold, and the VireonNetwork
bot role has no voice permissions, so the bot cannot do this step. A server
admin turns **Connect**, **Speak** and **Use Voice Activity** on for the
**Verified** role in **Server Settings → Roles → Verified**, and saves. No
voice channel exists yet, so nothing is blocked today.

Staff: the **Server Members intent** is on, so the bot can read the member list
with `GET /guilds/<id>/members`. On 13 Dec 2026 every member with a staff role
got Verified: the Owner account `blowiek3008` and the site owner
`oblivionkingx`. A new staff member gets the role with the **Get chat access**
button, or by hand.

## 7d. Greeting for a new member

A member who joins and has no Verified role gets one message in #general. The
message pings the member and gives the steps: open the site, log in, open
Account settings, press **Link Discord**, then press **Get chat access**.

- `netlify/functions/discord-welcome.js` runs on a schedule, every minute
  (`netlify.toml`, `[functions."discord-welcome"] schedule = "* * * * *"`).
  Discord has no webhook for a join, so the function reads the member list and
  compares it with the `discord_greets` table.
- One greeting per member. The function claims the id in the table before it
  sends, so two runs cannot greet at the same time, and a failed send gives the
  claim back for the next run. A member who leaves and comes back gets no
  second message.
- Members who already have Verified, and bots, are skipped.
- The first run greets every member who has no Verified role. On 13 Dec 2026
  that was two members.
- The channel is `💬・general` (`1581015604813496640`). Set
  `DISCORD_GENERAL_CHANNEL_ID` in Netlify to use another channel.
- The table is in `schema.sql` section 15. It has RLS on and no policy, so the
  browser cannot read it.

### Standing how-to message

One message in `💬・general` tells every member the same five steps. It was
posted on 13 Dec 2026 (message id `1581590261350535180`) and is meant to stay
at the top of the channel as a pinned message.

The bot cannot pin a message: it has no **Manage Messages**. The server owner
pins it once, and can edit the text later. The greeting in
`discord-welcome.js` carries the same steps, so change both when the flow
changes. The bot can write in `#general` because `@everyone` there has no
channel-level rule; the read-only channels (#information, #rules, #welcome)
deny Send Messages to `@everyone` at channel level, and the bot has no rule of
its own there, so it cannot post in them.

## 8. What to check after deploying

- Register, log out, log in, Google login.
- Profile picture upload and bio save (profile settings).
- Navbar shows the right rank badge and coins/points.
- News list and one news article with comments.
- Forum: create thread, reply, latest post per forum, counts.
- Leaderboard tabs and payouts page.
- Shop: coins/points balances and one test purchase.
- Online users widget.

## Notes

- `frontend/firebase-global.js`, `firebase-auth.js` and `firebase-config.js` are
  gone. `window.firebaseApp` still exists as an alias of `window.supabaseApp`
  for older snippets and can be removed later.
- `firebase.json` now only keeps the static hosting block.
- Points and coins are written only by the service role (rcon bridge, shop
  function). Browser sessions cannot change balances.
