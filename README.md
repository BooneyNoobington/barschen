# 🎲 Barschen

The family New Year's Eve dice game – now in the browser, for the homelab.

Barschen was made for restaurant tables: simple enough to play while chatting and eating, exciting enough to talk about for years. This app brings the table online. Someone opens a table and sets the rules, the others join from the lobby (or via an invite link), and everybody watches every roll live.

**Features**

- Accounts with e-mail (real or made up), nickname, password and an optional profile picture. Nicknames and e-mails are unique.
- Lobby with open tables, running games (watch them) and recent results; invite links you can send around.
- All rules configurable per table: rounds, variant (highest/lowest total wins), rolls per turn, number of dice, **points multiplier per face**, the two-sixes conversion, Olé bonus, tie-break mode.
- Live dice (3D, with sound), arrested dice "behind bars", the two-sixes conversion with preview, Olé celebration.
- Standings that always show the distance to the players directly ahead and behind, plus an "unbeatable" badge.
- **Pro statistics** (if the host allows them): expected values of the current choice *before* you confirm arresting or converting, the best move, win chances.
- Table talk (chat) and emoji reactions, robots to fill seats, a robot that rolls for somebody whose connection dropped (and hands back control when they return).
- Hall of fame with wins, Olés, best turns.
- German and English.
- Festive decorations from **December 25 to January 1**: Christmas trees, snow and fairy lights, then a New Year's Eve countdown to midnight with fireworks.

## Running it (Podman)

Barschen listens on port **3112** (as in 31 December) – put your reverse proxy in front of that.

### Rootless under its own account with Quadlet (recommended)

```sh
sudo deploy/setup.sh            # account name defaults to "barschen"
```

The script creates an unprivileged account `barschen` (no password, no login shell) with subordinate UIDs for rootless Podman, enables lingering so its services run without a login, copies the source to `~barschen/barschen-src` and installs the Quadlet units from `deploy/` into `~barschen/.config/containers/systemd/`:

| File | Becomes | What it does |
|------|---------|--------------|
| `barschen.build` | `barschen-build.service` | builds `localhost/barschen:latest` from the source copy |
| `barschen-data.volume` | `barschen-data-volume.service` | the volume holding the SQLite database |
| `barschen.container` | `barschen.service` | the app, published on `127.0.0.1:3112` only, read-only root filesystem, no capabilities |

Root never runs the container; everything lives in the account's own systemd. After pulling new code, run `sudo deploy/setup.sh` again – it rebuilds and restarts, the data stays.

```sh
sudo systemctl --user -M barschen@ status barschen           # state
sudo journalctl _SYSTEMD_USER_UNIT=barschen.service -f       # logs
```

The unit assumes HTTPS in front (`COOKIE_SECURE=true`, `TRUST_PROXY=1`); the invite code is commented in `deploy/barschen.container`.

### Caddy in front

`deploy/Caddyfile` is the site block to add to your Caddy config:

```caddy
barschen.example.com {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3112
}
```

Caddy gets the certificate, passes WebSockets through and sets the `X-Forwarded-*` headers by itself. If Caddy itself runs in a container, `127.0.0.1` is the Caddy container – publish Barschen with `PublishPort=3112:3112` instead and point Caddy at the host's address.

### With compose (for trying it out)

```sh
podman compose up -d --build        # needs podman-compose (e.g. `pipx install podman-compose`); docker compose works, too
```

Open `http://<your-server>:3112`. All data (accounts, games, pictures) lives in one SQLite file in the `barschen-data` volume.

## Configuration

| Variable        | Default        | Meaning |
|-----------------|----------------|---------|
| `PORT`          | `3112`         | HTTP port |
| `DATA_DIR`      | `/data` (image), `./data` (dev) | Where `barschen.db` is stored |
| `INVITE_CODE`   | –              | If set, registering requires this code. Recommended when the server is reachable from the internet. |
| `COOKIE_SECURE` | `false`        | Set to `true` when served via HTTPS |
| `TRUST_PROXY`   | –              | Express "trust proxy" setting behind a reverse proxy, e.g. `1` |
| `SESSION_DAYS`  | `180`          | How long a login stays valid |

### Behind a reverse proxy

Barschen uses WebSockets (Socket.IO). Caddy handles that automatically (see above); nginx needs the upgrade headers:

```nginx
location / {
    proxy_pass http://127.0.0.1:3112;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

With HTTPS in front, set `COOKIE_SECURE=true` and `TRUST_PROXY=1`.

## Administration

Logins are about organisation, not Fort Knox – but passwords are still stored properly hashed (scrypt). If somebody forgets theirs:

```sh
alias bpodman='sudo -u barschen env XDG_RUNTIME_DIR=/run/user/$(id -u barschen) podman'   # podman as the service account
bpodman exec barschen node server/cli.ts list-users
bpodman exec barschen node server/cli.ts reset-password "Opa Heinz" neues-passwort
```

Backups (safe while the server is running):

```sh
bpodman exec barschen node server/cli.ts backup /data/backup-$(date +%F).db
```

The backup ends up in the data volume next to `barschen.db`, i.e. in `~barschen/.local/share/containers/storage/volumes/barschen-data/_data/`; copy it wherever you keep backups. To restore, stop the service (`sudo systemctl --user -M barschen@ stop barschen`) and replace `barschen.db` with the backup. (With compose, drop the `sudo …` part: plain `podman exec barschen …`.)

## The rules as implemented

The rules follow the family tradition; where something had to be decided, this is how the app does it (all adjustable in the "house rules" section where it makes sense):

- **Turns:** each player rolls 3 dice up to 3 times per turn (configurable). Players take turns in seat order; the seating order is drawn at the start (can be switched off).
- **Points:** each die is worth *pips × multiplier*. Classic: one ×100 = 100, six ×10 = 60, the others ×1. Three ones = 300.
- **Arresting:** after a roll you tap the dice you want to keep. Arrested dice stay out for the rest of the turn with their value; all other dice are rolled again. You may end your turn after any roll. The turn ends automatically when the rolls are used up or nothing can be improved any more (e.g. three ones in "highest wins").
- **Olé:** all dice show a one on the *first* roll of a turn. The optional bonus (default: off) only applies in "highest wins" – in "lowest wins" an Olé is bad luck enough. Olés are counted for the hall of fame either way.
- **Two sixes:** only right after the first roll. One six becomes a one (and is arrested), the other six goes back into the cup and must be rolled with the next roll. In "lowest wins" (and whenever no roll is left, e.g. with one roll per turn) the other six is instead set aside with **0 points** – so 6 + 6 = 120 becomes 100. With more dice, several pairs can be converted.
- **Lowest wins:** the lowest cumulative total wins; the preset uses one roll per turn.
- **Winning:** after all rounds the best total wins. Games are always played to the end, even when someone can no longer be caught (the standings then show "unbeatable").
- **Ties for first place**, as chosen by the host: *roll-off* (each co-leader rolls one die, best value survives, repeat on ties), *sudden death* (full turns with the same rules, repeat on ties) or *coexistence* (all co-leaders are champions). Tie-break rolls don't change the totals.
- **Leaving a running game** forfeits it: remaining turns are skipped and you can't win any more. If somebody's connection drops, any player can let the robot roll for them; as soon as they are back, they continue themselves. The host can also take an offline player out of the game.

## Pro statistics – what the numbers mean

Points simply add up (there are no combinations as in other dice games), so every die can be judged on its own: keeping a die is right when it is worth at least what rolling it again would bring on average. With the classic multipliers a die rolled once brings Ø 29, with one more roll to come Ø 46, with two more Ø 57.3 – that's why you keep ones and sixes. Only the first roll needs more care (two-sixes conversion, Olé bonus); it is evaluated exactly.

From this the app computes, for the dice currently selected, the **expected final score of the turn** (assuming good play afterwards), the best move, the effect of converting sixes, the chance to overtake the player ahead this turn and the **chance to win the game** (full probability distributions of everybody's remaining turns). A fresh classic turn is worth Ø 173.9. The robots play exactly this strategy.

## Holiday decorations

From December 25 to 30 the app dresses up for Christmas, on December 31 and January 1 for New Year's Eve (with a countdown to midnight in the header and fireworks when it strikes twelve). The date is taken from each player's own device. Everybody can override the decoration in their profile, and `?theme=christmas` or `?theme=newyear` in the URL previews it any time.

## Development

Requires Node.js 24 or newer (it uses Node's built-in SQLite and runs the TypeScript server directly).

```sh
npm install
npm run dev          # API on :3112 + Vite dev server on http://localhost:5173
npm test             # rules engine, statistics (incl. Monte-Carlo check) and end-to-end games
npm run typecheck
npm run build && npm start   # production build on :3112
```

```
shared/    rules (settings, multipliers), game engine, statistics – used by server and browser
server/    Express + Socket.IO, SQLite storage, accounts, game rooms, robots, admin CLI
client/    React app (lobby, table, profile, hall of fame, rules), translations in client/src/i18n
test/      node:test suites
```

Adding a house rule usually means: a field in `shared/rules.ts` (`GameSettings`, `sanitizeSettings`), the behaviour in `shared/engine.ts`, the statistics in `shared/stats.ts`, a control in `client/src/components/SettingsForm.tsx` and the texts in both translation files.
