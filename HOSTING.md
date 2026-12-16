# Big Walking hosting guide

**Just exploring?** [Play the public solo world](https://bigwalk.baffico.me/) without signing in. Choose **Explore open world** for open gates, then **Settings → Map** to travel. Solo play runs in the tab. To return, choose **Back to project** on the title screen or in Settings.

**Joining a friend?** Ask for their full game invite and the password to their server. Skip deployment. You don't need a Cloudflare or GitHub account.

## 1. Set up your own Cloudflare server

One host needs a [Cloudflare account](https://dash.cloudflare.com/sign-up) and a [GitHub account](https://github.com/signup). Other players use a browser. There is no router setup or always-on computer.

1. [Deploy Big Walking to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/justinbaffico-svg/big-walking-server). Select your own Cloudflare account. Connect GitHub so Cloudflare can create your copy of [the source](https://github.com/justinbaffico-svg/big-walking-server).
2. Choose an unused Worker name and repository name. Enable a **workers.dev** subdomain if asked. Keep the repository root and the supplied Durable Object binding and migration. The default deploy command **npx wrangler deploy** builds the game itself. No extra build command is needed.
3. For **CREW_PASSWORD**, generate a new random password (at least 16 characters). Use your password manager. Keep it out of Git, chat with coding assistants, URLs, build logs and client variables. Deploy.
4. If you see “Big Walking is locked” or setup didn't ask for a password, go to [Cloudflare](https://dash.cloudflare.com/) → **Workers & Pages → your Worker → Settings → Variables and Secrets → Add**. Choose **Secret**, enter the name **CREW_PASSWORD**, paste the password and deploy. Use a runtime secret, separate from the build settings.
5. On the Worker overview, open its **https://…workers.dev** address. Bookmark the actual address shown. A private browser window should show **Server password**. If you see only solo options, you opened the public preview.

[Cloudflare's deploy flow](https://developers.cloudflare.com/workers/platform/deploy-buttons/) provisions the Worker and SQLite-backed Durable Object. The host is responsible for [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [Durable Objects usage and pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/). SQLite-backed objects are available on Workers Free subject to limits. Open game sockets keep the object active. Close the game when finished and check the Worker and Durable Objects metrics in the dashboard. No paid upgrade is automatic in this code.

## 2. Invite your crew

1. Sign in at your own deployed HTTPS address. Enter a display name and choose **Start a new island** once. You can also pick **Advanced → Checkpoints** for a [different starting point](docs/CHEAT_SHEET.md).
2. Choose **Invite** or **Settings → Copy crew invite**. If clipboard access is blocked, select the invite field and copy manually. The link starts with your own HTTPS hostname and includes a six-character code after `?save=`. Share the password separately with trusted friends.
3. Each friend opens that link, enters the server password and selects **Join with code**. Check that everyone sees the same code and the connected count increases. The host counts toward the four seats. **Start a new island** creates another save.
4. For voice, each player enables **Mic** and allows microphone access. Voices fade to silence at 30 meters. Pick up a walkie, match channels and use push-to-talk for longer distances. See Help for your device's controls.

The server password grants access to **all** islands on this deployment, including the list of live player names and saved codes. Island codes identify saves. They are not passwords. Use a dedicated server per trusted group. Browser sign-ins last seven days. Changing the secret invalidates old cookies on the next request. Existing sockets can remain connected until closed.

## 3. Come back and update

- Reopen the same invite after a disconnect, or use **Continue** on the same server. Saves belong to this deployment. A different Worker will have its own islands.
- The simulation runs at a target of 20 updates per second while people are connected. The game saves completed puzzles, progression and rewards after solves, every minute and on player departure. Unfinished attempts, personal positions, held items and audio are not saved. After the last player leaves the simulation stops. Up to four islands can be active at once.
- Leave the island before an update. On a Git-connected deployment, merge reviewed changes from the [source repository](https://github.com/justinbaffico-svg/big-walking-server) into your copy's production branch and check the deployment in Workers & Pages. The copy does not automatically receive upstream changes. On a CLI deployment, pull changes and redeploy to the same Worker. Keep its name, Durable Object class, migration history and binding intact. Deleting the Worker or its storage can lose your games.

## Troubleshooting

- **A link works only for the host.** Localhost and private network addresses are local checks. Open your Worker’s HTTPS address, join the saved island there, and copy **Invite** again. Never substitute another host’s server address.
- **Missing crew or full island.** Check the hostname and code. A fifth player must wait for a free seat. Reload and sign in again if your login expired. A signed-in visit to `/health` on the same site should return `"ok":true`.
- **Voice is silent.** Check site microphone permission, the Mic switch, sound and distance first. Some networks block direct WebRTC. The default configuration uses Google STUN. For optional TURN, set **TURN_URLS** (comma-separated), **TURN_USERNAME** and **TURN_CREDENTIAL** as runtime secrets, then reconnect. The game returns these values to signed-in browsers at `/config`. Use only short-lived browser credentials from your relay provider, rotate them before expiry and check relay charges. Never enter a provider API key or TURN signing key. [Cloudflare TURN credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/)
- **Build failed.** Use Node 24, install dev dependencies and keep the default root config. Check the build log and account limits. An extra build command is unnecessary because the Wrangler config runs `npm run build:cloudflare`.

## Terminal deployment instead of the button

Install [Git](https://git-scm.com/downloads) and [Node 24](https://nodejs.org/en/download). Run from a new folder and confirm the correct account and an unused Worker name before the first deploy. If needed, change only the Worker name in the root `wrangler.jsonc` before continuing.

```sh
git clone https://github.com/justinbaffico-svg/big-walking-server.git
cd big-walking-server
npm ci
npx wrangler login
npx wrangler whoami
npm run deploy
npx wrangler secret put CREW_PASSWORD
```

Enter your generated password at the hidden prompt. Use the HTTPS address printed by Wrangler. The first deployment stays locked until you set the secret. For future updates, run `git pull --ff-only`, `npm ci` and `npm run deploy` in that checkout.

## Local testing and optional home hosting

- To test the Worker locally, copy `.dev.vars.example` to `.dev.vars` and set a unique local test password. Run `npm ci`, then `npm run dev:cloudflare`. Open the address Wrangler prints. Local saves are separate from deployed saves. With this running, use `node --env-file=.dev.vars --import tsx cloudflare/smoke.mjs` in another terminal at the default port. It creates a test checkpoint, connects four clients, checks the seat limit, movement and signaling, then leaves and restores the save. Pass your own test origin as the last argument for another port.
- `npm run verify:release` checks types, builds the regular client and Node server, runs unit tests and exercises room persistence. `npm run test:puzzles` checks puzzle solvers.
- The optional Docker Compose service uses the separate Node/Colyseus server. Run `docker compose up -d --build` and open [the host-only test page](http://localhost:3000). This version has **no built-in password**. It binds to loopback and stores files under `data/saves`. Back up that directory when the server is stopped.
- For a home server on a domain you manage, set up [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) for the **entire hostname** with an email allowlist before publishing a [named tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/). Point its published application route to `http://game:3000` within Compose. Create a file named `.env` next to `docker-compose.yml` containing one line, `CLOUDFLARE_TUNNEL_TOKEN=<your tunnel token>` (Git ignores it; never commit it). Run `docker compose --profile tunnel up -d --build`. Verify an unsigned browser is challenged first, then sign in on your domain and copy the invite there. Keep the host running during games. Stop with `docker compose --profile tunnel down`. Never expose the unprotected port or add a second public tunnel.
