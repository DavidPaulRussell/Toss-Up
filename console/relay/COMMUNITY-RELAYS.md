# TOSS UP community relays (volunteer program)

Most matches connect players directly (WebRTC). When a strict router or firewall blocks that, the game falls back to a
**relay**: a small program that forwards the tiny input packets (about 0.5 KB/s per player) over port 443, so the traffic
looks like ordinary HTTPS. Anyone can run one; the game finds them through `web/relays.json`.

## What a relay sees and stores
* Only game inputs. The relay checks every packet: datagrams must decode as TOSS UP input packets (≤ 600 bytes), control
  messages must be one of `hello/nb/start/ready/go/bye` (≤ 4 KB). Everything else is dropped and counted.
* No accounts, no chat, no files. In `--community` mode the log shows a 6-character hash instead of the room name, and no IPs.
* Matches are verified end to end by the players (hash checks every 30 frames, signed inputs in Constellation mode), so a
  relay cannot change a match without every player seeing a desync.

## Requirements
* Node.js 20 or newer, a machine that is on while you want to help, and a public DNS name (free ones work).
* Port 443 open for TCP (WSS) and, for WebTransport, UDP.
* A real TLS certificate for that name (for example Let's Encrypt via certbot). Browsers will not use WSS with a self-signed one.
* Bandwidth: 8 players ≈ 4 KB/s up and down per room; 200 rooms ≈ 1 MB/s.

## Run it
```
node relay443.mjs --community --port 443 --cert /etc/letsencrypt/live/NAME/fullchain.pem --key /etc/letsencrypt/live/NAME/privkey.pem \
     --public-host NAME --name my-relay-1 --operator "Your name or handle" --region eu-west --contact https://github.com/you
```
Community defaults: 200 rooms, 400 connections, 6 connections per IP, 120 packets/s and 8 KB/s per connection (≈30× what a
player needs), connections that do not join a room within 10 s are closed. Change them with `--max-rooms --max-conns --per-ip --pps --bps`.
On Linux, ports below 1024 need `sudo setcap cap_net_bind_service=+ep $(which node)` or a port forward.

## Get listed
1. Start the relay; it prints a JSON entry for `relays.json`.
2. Check it from another network: `node relay-check.mjs my-relays.json` (your entry in a copy of the list file).
3. Open a pull request that adds your entry to `web/relays.json`. The desync-matrix workflow runs `relay-check.mjs` on it.
4. Releases ship the list inside the signed `SHA256SUMS.txt`, so players can verify it came from the release.

Relays that fail the check for 7 days, or that alter or drop traffic on purpose, are removed from the list.
