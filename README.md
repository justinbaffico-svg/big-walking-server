# Big Walking

Explore an island, solve 21 co-op puzzles, and figure out what your friends are pointing at. Play with up to **four people total** on keyboard and mouse, touch or a controller.

[Explore solo](https://bigwalk.baffico.me/) · [Project page](https://baffico.me/projects/big-walk/) · [Hosting guide](HOSTING.md)

## Host a game for friends

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/justinbaffico-svg/big-walking-server)

1. Use the button to copy this repo into your GitHub account and deploy to your Cloudflare account. Pick a new Worker name. No home server, custom domain or Docker required.
2. Set **CREW_PASSWORD** as a Worker secret. Use a unique random password of at least 16 characters. If setup skips this field, add it under **Settings → Variables and Secrets** and deploy. The game stays locked until you do.
3. Open the HTTPS **workers.dev** address Cloudflare gives you, enter the password and choose **Start a new island**.
4. Choose **Invite** and send the full link to up to three friends. Share the password separately. Friends open the link, sign in and choose **Join with code**. Keep that link for your next game.

The server is for a trusted group. Everyone with the password can see and join islands on that deployment. A crew code selects a save. The public solo explorer is separate and never joins this server.

Each browser renders its own 3D view. A Cloudflare Worker serves the site and checks the password. A SQLite-backed Durable Object runs the shared simulation, stores crew progress and relays WebRTC signaling. Voice goes between browsers or through an optional TURN relay.

Read the [full guide](HOSTING.md) for setup, updates, troubleshooting, local hosting and costs. Check [Cloudflare's limits and pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) before deploying. Active play consumes requests, duration and storage on the host's account.

## About the project

Big Walking is an unofficial, non-commercial fan project inspired by House House’s *Big Walk*. It is independent of House House. This repository is provided for personal, non-commercial game hosting with friends. It contains the browser client, shared simulation, Cloudflare server, optional local Node server and tests. It includes no private saves or hosting credentials.
