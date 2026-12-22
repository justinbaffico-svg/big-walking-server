<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/github/big-walking-server-dark.svg">
  <img src="docs/github/big-walking-server-light.svg" alt="Big Walking · Host a crew on Cloudflare" width="100%">
</picture>

A four-player browser game by **[Justin Baffico](https://baffico.me/)**

[Explore solo](https://bigwalk.baffico.me/) &ensp;·&ensp; [Project story](https://baffico.me/projects/big-walk/) &ensp;·&ensp; [Game design](https://github.com/justinbaffico-svg/big-walk-archipelago#try-one-of-the-puzzles) &ensp;·&ensp; [Hosting guide](HOSTING.md)

[![Three colorful walkers greet you at the radio rack on the starting shore](docs/screenshots/shore-crew.jpg)](https://bigwalk.baffico.me/)

I built Big Walking for a crew of four friends, myself included. Our first server ran on a computer at home. This version lets your crew host all 21 puzzles on your own Cloudflare account.

**One person hosts. Everyone else opens a link.** Each player’s browser draws the world. Your crew can leave for the night and pick up the same island next weekend.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/justinbaffico-svg/big-walking-server)  **[Setup and costs](HOSTING.md)** · [How to invite friends](#host-a-game-for-friends)

## What happens when you can’t hear each other?

As an instructional designer, I wanted players to practice communicating without stopping the game for a tutorial. So I made distance part of the puzzle. Walk away from a friend and their voice fades out. A radio lets you talk across the island. In a few rooms, I took even that away.

| Through the glass | Inside the dome |
| :--- | :--- |
| ![A player points through the soundproof partition in the Orange Barn](docs/screenshots/barn-glass.jpg) | ![A row of microphone stands faces a seated listener under oversized headphones](docs/screenshots/mic-dome.jpg) |
| **Orange Barn.** You can see the right symbols. Your friend can move the tiles. How do you describe a spiral through soundproof glass? | **Mic Check.** Only one microphone works. The listener faces away from you. Watch for a raised hand as you try each stand. |

## What the server keeps in sync

| A shared puzzle | A shared handoff |
| :--- | :--- |
| ![Four clients connected as a walker places blue kettles on a checkerboard](docs/screenshots/coop-puzzle-room.jpg) | ![Two teammates waiting downhill during the heavy ball relay at sunset](docs/screenshots/ball-relay.jpg) |
| **Playground Kettles.** One player lays out a pattern on the floor. The partner on the other side of the window copies it onto a button panel. | **Heavy Ball Relay.** You can’t walk while holding the ball. Pass it uphill, run past your teammate, then turn around to catch it again. |

The [Cloudflare server](cloudflare/game.ts) runs the [same simulation](packages/shared/src/sim/WorldSim.ts) as solo play. It sends [only what changed](packages/shared/src/net/snapshotDelta.ts) between updates. [WebRTC](packages/client/src/comms/VoiceComms.ts) carries voice between players, with an optional TURN relay for restrictive networks.

| Find your way | Come back later |
| :--- | :--- |
| ![A trail sign points toward the Red Tower, the hoop and the checkerboard puzzle](docs/screenshots/bridge-crew.jpg) | ![Three walkers celebrate beside the unlocked Bridge Key at the lighthouse](docs/screenshots/lighthouse-crew.jpg) |

The crew’s solved puzzles, rewards and keys live in SQLite. When the last person leaves, the simulation stops. The next time someone opens the invite, the server restores the island. Unfinished attempts reset.

## Host a game for friends

1. [Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/justinbaffico-svg/big-walking-server) to copy this repo into your GitHub account and deploy to your Cloudflare account. Pick a new Worker name. No home server, custom domain or Docker required.
2. Set **CREW_PASSWORD** as a Worker secret. Use a unique random password of at least 16 characters. If setup skips this field, add it under **Settings → Variables and Secrets** and deploy. The game stays locked until you do.
3. Open the HTTPS **workers.dev** address Cloudflare gives you, enter the password and choose **Start a new island**.
4. Choose **Invite** and send the full link to up to three friends. Share the password separately. Friends open the link, sign in and choose **Join with code**. Keep that link for your next game.

The server is for a trusted group. Everyone with the password can see and join islands on that deployment. A crew code selects a save. The public solo explorer is separate and never joins this server.

Read the [full guide](HOSTING.md) for setup, updates, troubleshooting, local hosting and costs. Check [Cloudflare's limits and pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) before deploying. Active play consumes requests, duration and storage on the host's account.

[![A sweep of light over the campfire and red-and-white lighthouse at dusk](docs/screenshots/lighthouse-dusk.jpg)](https://bigwalk.baffico.me/)

*The group portraits use test companions. Online play is for up to four people, including the host.*

**[More of my work](https://baffico.me/projects/)** · [Walk through my arcade](https://coin.baffico.me/) · [Game source and Docker hosting](https://github.com/justinbaffico-svg/big-walk-archipelago)

Big Walking is an unofficial, non-commercial fan project inspired by House House’s *Big Walk*. It is not affiliated with House House. Free for personal, non-commercial use, such as hosting a game for your friends, under the [PolyForm Noncommercial License 1.0.0](LICENSE.md); see the [fan project notice](NOTICE.md). It contains the browser client, shared simulation, Cloudflare server, optional local Node server and tests. It includes no private saves or hosting credentials.
