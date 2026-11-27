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

Barschen listens on port **3112** (as in 31 December) – Caddy in front of it does HTTPS.

### With redh-manager

Barschen is an app in the [redh-manager](https://github.com/BooneyNoobington/redh-manager) layout: rootless under the `podman` user, everything in `/opt/podman/barschen`:

```
/opt/podman/barschen/
├── quadlet/
│   ├── barschen.build       builds localhost/barschen:latest from the git repository
│   └── barschen.container   the app on 127.0.0.1:3112, data/ mounted at /data
├── caddy/
│   └── Caddyfile            the site, proxying to 127.0.0.1:3112
└── data/                    barschen.db (accounts, games, pictures)
```

`quadlet/` and `caddy/` are copies of `deploy/quadlet/` and `deploy/caddy/`. Set up once, as root:

```sh
cd /opt/podman/barschen
runuser -u podman -- mkdir -m 700 data
runuser -u podman -- cp -r <checkout>/deploy/quadlet <checkout>/deploy/caddy .
$EDITOR caddy/Caddyfile      # the site's address, then delete the TODO line
redh check barschen && redh install barschen && redh start barschen
```

The first start builds the image from `https://github.com/BooneyNoobington/barschen.git#main` (needs network; a few minutes). To update: push to `main`, then `redh update barschen` rebuilds and restarts when the image changed. A tag after `#` in `SetWorkingDirectory=` pins a release. If `deploy/quadlet` or `deploy/caddy` changed, copy them again and `redh install barschen --restart`.

About the container:

- `AutoUpdate=local`, and the image is part of the app through `barschen.build`, so nothing breaks when `podman image prune` removes it.
- `UserNS=keep-id:uid=1000,gid=1000` maps the container's `node` user to the podman user, so `data/` stays `0700` and podman's alone, and `redh export` takes it along.
- Read-only root filesystem, all capabilities dropped, no-new-privileges.
- `COOKIE_SECURE=true` and `TRUST_PROXY=1`, because Caddy serves it via HTTPS. For an invite code, put `INVITE_CODE=…` in `quadlet/barschen.env` (mode 0600) and uncomment `EnvironmentFile=`.

### With compose (for trying it out)

```sh
podman compose up -d --build        # needs podman-compose (e.g. `pipx install podman-compose`); docker compose works, too
```

Open `http://<your-server>:3112`. Compose keeps the data in the `barschen-data` volume.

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

Barschen uses WebSockets (Socket.IO). Caddy handles that automatically (`deploy/caddy/Caddyfile`); nginx needs the upgrade headers:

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

Logins are about organisation, not Fort Knox – but passwords are still stored properly hashed (scrypt). If somebody forgets theirs (as root):

```sh
alias bpodman='runuser -u podman -- env XDG_RUNTIME_DIR=/run/user/$(id -u podman) podman'
bpodman exec barschen node server/cli.ts list-users
bpodman exec barschen node server/cli.ts reset-password "Opa Heinz" neues-passwort
```

Backups (safe while the server is running):

```sh
bpodman exec barschen node server/cli.ts backup /data/backup-$(date +%F).db
```

The backup lands in `/opt/podman/barschen/data/` next to `barschen.db`. A plain file copy of `data/` is consistent only while Barschen is stopped (`redh stop --all && borg create …; redh start --all`). To restore, `redh stop barschen` and replace `barschen.db` (and remove `barschen.db-wal`/`-shm`). With compose, use plain `podman exec barschen …`.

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
