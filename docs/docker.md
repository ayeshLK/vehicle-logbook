# Running the logbook with Docker

`docker compose up` starts two containers: the logbook itself (plain Node, running as an ordinary user) and **Caddy**, which puts
**HTTPS** in front of it. Your records live in Docker volumes, so containers can be replaced at any time without touching them.

There are two compose files, and they differ only in where the logbook image comes from:

| File | For | The logbook image |
| --- | --- | --- |
| `docker-compose.yml` | **Running it** | Pulled from the registry, pinned to a release |
| `docker-compose-dev.yml` | Working on the code | Built from this source tree |

## Start it

You need Docker with Compose 2.23 or newer. `docker-compose.yml` is the only file you need (the Caddy configuration is inside it):

```
curl -fsSLO https://raw.githubusercontent.com/ayeshLK/vehicle-logbook/main/docker-compose.yml
docker compose up -d
```

(Or download the file from the repository page and run the second command beside it.) It pulls the image for your machine's processor,
Intel/AMD or ARM, automatically.

Give it a few seconds, then open one of:

| Address | What it is |
| --- | --- |
| **https://localhost:8443** | The HTTPS address. Your browser will warn until you trust the certificate once (next section). |
| **http://127.0.0.1:3000** | Plain HTTP, on this computer only, so you can start straight away. Nothing outside this computer can reach it. |

`docker compose ps` should show both services running and the logbook *healthy*. `docker compose logs -f` follows the log.
`docker compose stop` / `start` pause and resume. `docker compose down` removes the containers but **keeps your records**.

> **Never run `docker compose down -v`** unless you mean to delete everything. `-v` removes the volumes, which hold your
> database, documents, backups and the certificate authority.

## Trusting the HTTPS certificate (once per device)

Caddy creates its own small certificate authority and signs the logbook's certificate with it. Browsers do not know that authority
yet, so they warn ("your connection is not private") until you tell the device to trust it. The warning is correct until then;
the connection is encrypted either way, but a device cannot tell it is talking to your logbook.

Export the authority's root certificate:

```
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./logbook-root.crt
```

Then trust it on each device you will use (these are the standard steps; I have verified the certificate with `curl` but not run
every operating system's steps myself):

- **macOS:** `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain logbook-root.crt`, then restart the browser.
- **Windows:** in an administrator prompt, `certutil -addstore -f "ROOT" logbook-root.crt`, then restart the browser.
- **Linux (Debian/Ubuntu):** copy it to `/usr/local/share/ca-certificates/logbook-root.crt` and run `sudo update-ca-certificates`.
  Firefox keeps its own list: *Settings → Privacy & Security → Certificates → View Certificates → Authorities → Import*.
- **iPhone/iPad:** send yourself the file (AirDrop or mail), open it, *Settings → Profile Downloaded → Install*, then
  *Settings → General → About → Certificate Trust Settings* and switch it on.
- **Android:** *Settings → Security → Encryption & credentials → Install a certificate → CA certificate*.

The certificate authority is kept in the `caddy-data` volume, so **you only do this once**: it survives restarts and upgrades.

> **Only install this root certificate on devices you own**, and treat the `caddy-data` volume as private. Whoever holds that volume
> can create certificates your devices will trust. Never share the root's private key (it never leaves the volume; you only
> export the public `root.crt`).

## Using it from your phone or another device

By default both addresses are published on this computer only. To reach it from other devices, you give it a password, say which
names it answers to, and open the HTTPS port to your network. In a `.env` file next to `docker-compose.yml`:

```
LOGBOOK_PASSWORD=choose a long password of at least twelve characters
LOGBOOK_HOSTS=logbook.home, 192.168.1.20
LOGBOOK_DEFAULT_SNI=192.168.1.20
LOGBOOK_BIND=0.0.0.0
```

Then `docker compose up -d` and open `https://192.168.1.20:8443` (your own name or address) on any device that trusts the
certificate. You get a password page first.

- **`LOGBOOK_HOSTS`** lists every name or address you will type, comma-separated. The app answers only to these and to
  `localhost`; Caddy makes a certificate for each.
- **`LOGBOOK_DEFAULT_SNI`** is needed only when you open it by an **IP address**: browsers send no server name for an IP, so this
  says which address's certificate to offer (one address). Names need nothing.
- **Names are easier than IPs.** If your router can give the machine a name (or you use `something.local`), list that instead.
- **The app enforces HTTPS.** For any name other than this computer's own, it refuses plain HTTP with a message. The plain-HTTP address
  on `127.0.0.1:3000` works only because it never leaves the computer. (`ALLOW_PLAIN_HTTP=true` switches the check off, only for a
  network you fully trust; I would not use it.)
- **Opening it to the network needs a password.** With the TLS port on this computer only (the default), the extra names need no
  password. If you publish it on a wider address (`LOGBOOK_BIND=0.0.0.0`) and have extra names without `LOGBOOK_PASSWORD`, the container
  will not start, so the logbook cannot be opened up by accident.

### What the sign-in does

- **One owner password.** It is never stored: it is checked with scrypt (deliberately slow) and compared in constant time.
- **Sessions are signed cookies** (HttpOnly, SameSite=Strict, Secure over HTTPS, 14 days, renewed while you use it). Nothing is kept on
  the server, so a restart does **not** sign you out; the signing key lives in the data volume (`session.key`).
- **Signing out ends the session in that browser only.** If a device is lost or you are unsure who is signed in, use
  **Settings → Sign-in sessions → Sign out everywhere**. It asks for the password again, replaces the signing key, and every session
  on every device ends at once. Changing the password or deleting `session.key` does the same.
- **Wrong guesses are limited:** 5 per client and 50 overall in 15 minutes, then a wait (a restart clears the counters).
  Each wrong password and each lockout is written to the log (`docker compose logs logbook`) with the time and client address, never the
  password, so you can notice someone guessing. Anyone who can reach the sign-in page can use the overall limit to lock you out for 15
  minutes; that is a nuisance, not a way in.
- **The agent endpoint is separate.** `/mcp` stays behind its own token and is not affected; the health check stays open.
- **The password can come from a secret file** instead: `LOGBOOK_PASSWORD_FILE=/run/secrets/logbook_password`.

### A real domain name

If you own a domain pointing at this machine, Caddy can get a publicly trusted certificate (Let's Encrypt), so no device needs to
trust anything. Download `docker/docker-compose.domain.yml` and `docker/Caddyfile.domain` from the repository (keep them in a `docker`
folder beside `docker-compose.yml`), put this in `.env`:

```
LOGBOOK_HOSTS=logbook.example.com
LOGBOOK_ACME_EMAIL=you@example.com
LOGBOOK_PASSWORD=...
LOGBOOK_BIND=0.0.0.0
LOGBOOK_HTTPS_PORT=443
```

and start it with the extra file layered on top:

```
docker compose -f docker-compose.yml -f docker/docker-compose.domain.yml up -d
```

The logbook is then on the internet, so the password matters: make it long. The domain setup has not been run against Let's Encrypt
by me (its configuration is checked, but I had no real domain to try).

### Tailscale instead

If you use [Tailscale](https://tailscale.com), you can skip all of the above: it gives each device a private, encrypted address and
real HTTPS certificates for names on your tailnet. Leave the compose defaults (localhost only) and use Tailscale's `tailscale serve`
feature to publish `http://127.0.0.1:3000` over HTTPS on your tailnet (its command-line options have changed between versions, so
follow [Tailscale's documentation](https://tailscale.com/kb/1242/tailscale-serve) for your version; I have not tested this route).
Tailscale does the encryption and the access control, so a password is optional on that route, though setting one is harmless.

## Which version runs

Each release publishes an image for Intel/AMD and ARM (Raspberry Pi, Apple silicon) to the GitHub Container Registry as
`ghcr.io/ayeshlk/vehicle-logbook`. `docker-compose.yml` names one exact release, and every release updates that line, so the file you
download always matches a version that was tested. To run a different one, set it in `.env` or the shell:

```
LOGBOOK_VERSION=0.1.0
```

Image tags are the plain version (`0.1.0`), without the `vehicle-logbook-v` prefix the release tag carries; `latest` also exists but
moves on every release, so prefer a specific version. The versions are listed on the project's
[Releases page](https://github.com/ayeshLK/vehicle-logbook/releases), and the image is published by the release process (see
[Building, testing and releasing](releasing.md)).

## Building from source (for development)

`docker-compose-dev.yml` is the same stack with the logbook image built from this source tree, which is what you want when you change the code:

```
docker compose -f docker-compose-dev.yml up -d --build
```

It uses the same volumes and settings as the other file. A check in CI fails if the two files ever differ in anything but where the image comes
from. Set `COMPOSE_FILE=docker-compose-dev.yml` in your shell to drop the `-f` from the other commands in this guide.

## Where things are

| | In the container | Docker volume |
| --- | --- | --- |
| Database, documents, sign-in key | `/data` | `logbook-data` |
| Verified backups | `/backups` | `logbook-backups` |
| Certificate authority and certificates | `/data` in the `caddy` container | `caddy-data` |

| Setting | Default | Meaning |
| --- | --- | --- |
| `LOGBOOK_HTTPS_PORT` | `8443` | The HTTPS port on your computer |
| `LOGBOOK_HTTP_PORT` | `3000` | The plain-HTTP port on this computer only (delete that line in the compose file to remove it) |
| `LOGBOOK_BIND` | `127.0.0.1` | The address the HTTPS port is published on; `0.0.0.0` opens it to your network |
| `LOGBOOK_PASSWORD` | none | Turns on sign-in; at least 12 characters |
| `LOGBOOK_HOSTS` | none | Extra names or addresses it answers to, comma-separated (needs a password when `LOGBOOK_BIND` is wider than this computer) |
| `LOGBOOK_DEFAULT_SNI` | `localhost` | The address to use when you open it by IP |
| `LOGBOOK_VERSION` | the release named in the file | The release image to run |
| `LOGBOOK_ACME_EMAIL` | none | Only for the real-domain setup, which requires it |
| `BACKUP_EVERY_HOURS` | `24` | Hours between automatic backups; `0` turns them off |
| `BACKUP_KEEP` | `7` | How many verified backups to keep |

Set them in your shell or in a `.env` file next to `docker-compose.yml`.

## Backups: copy them off this machine

A backup in a Docker volume on the same disk does not survive that disk failing. Copy the backups somewhere else now and then:

```
docker compose cp logbook:/backups ./logbook-backups-copy
```

You can also download a full export from the **Data** screen at any time.

## The command-line tools

They are available inside the container as `logbook`:

```
docker compose exec logbook logbook check                 # integrity check
docker compose exec logbook logbook backup                # a verified backup now
docker compose exec logbook logbook export /tmp/export    # export to a folder inside the container
docker compose cp logbook:/tmp/export ./my-export         # ...and copy it out
```

To import an export, use the **Data** screen on a fresh install, or copy the zip in and run
`docker compose cp my-export.zip logbook:/tmp/` then `docker compose exec logbook logbook import /tmp/my-export.zip`.
An import only goes into an empty logbook; see [Export, import and backups](portability.md).

## Restoring a backup

From the **Data** screen choose **Restore…** on a backup, then restart so it is applied:

```
docker compose restart logbook
```

Or from the command line, with the app stopped (a safety copy of the current state is saved first):

```
docker compose stop
docker compose run --rm --no-deps logbook logbook restore /backups/<backup-folder-name> --yes
docker compose start
```

## Upgrading

```
docker compose exec logbook logbook backup                                                                    # a verified backup first
curl -fsSLO https://raw.githubusercontent.com/ayeshLK/vehicle-logbook/main/docker-compose.yml   # the new file names the new release
docker compose pull                                                                                           # fetch that image
docker compose up -d                                                                                          # replace the containers
```

(Or leave the file alone and run `LOGBOOK_VERSION=<new version> docker compose pull`, then `docker compose up -d`.) If you build from source,
`git pull` and `docker compose -f docker-compose-dev.yml up -d --build` instead.

The database migrates itself on start and your records are untouched. If an upgrade ever fails, restore the backup you just made.

## Using a folder instead of volumes

To keep the data in a folder on your computer, replace the `logbook-data` and `logbook-backups` volumes in `docker-compose.yml`
with, for example, `./data:/data` and `./backups:/backups`. The logbook container runs as user id 1000, so on Linux those folders
must be writable by it: `sudo chown -R 1000:1000 data backups`. Keep `caddy-data` as a volume.

If the folder is not writable, the logbook stops at once and says which folder and which user, instead of failing later. macOS and
Windows (Docker Desktop) map file ownership for you, so the `chown` is only needed on Linux.

## Using an agent

Connect your agent to `http://127.0.0.1:3000/mcp` (or the HTTPS address) exactly as described in [Connecting an agent](agent.md);
the token is created on the **Agent** screen and kept in the data volume.

## Troubleshooting

- **"Your connection is not private" / certificate warning:** the device does not trust Caddy's root certificate yet; see above.
- **"This address must be used over HTTPS":** you reached the app by a network name over plain HTTP. Use the `https://` address.
- **The container will not start and says it is "open to the network":** you published the TLS port on a wider address with extra names
  and no password. Set `LOGBOOK_PASSWORD` (12 or more characters), or set `LOGBOOK_BIND` back to `127.0.0.1`.
- **403 "only answers requests addressed to this computer":** the name in the address is not in `LOGBOOK_HOSTS`.
- **"cannot write there" and the container exits:** a folder you mounted is not writable by user id 1000; see *Using a folder instead of
  volumes*.
- **Caddy keeps restarting:** `docker compose logs caddy` says why, usually a typo in `LOGBOOK_HOSTS`.

## What has been tested

| | Status |
| --- | --- |
| Apple silicon (ARM), Docker Desktop-style VM | Run by hand: start, HTTPS, sign-in, data surviving restarts, backups, restore |
| Linux on Intel/AMD | Run on every change by CI: the stack starts, answers over HTTP and HTTPS, runs as a non-root user, and host folder mounts behave as described above |
| `docker-compose.yml` with the published image | Run by hand on Apple silicon with 0.1.0 pulled from the registry: healthy over HTTP and HTTPS, by name with a password, plain HTTP refused under a network name, Node 26, non-root, integrity check clean. From the next release on, CI also pulls each published image and starts it through this file on Linux/Intel, then checks both platforms exist |
| `docker-compose-dev.yml` (build from source) | Run by hand, and run by CI on every change |
| `docker/docker-compose.domain.yml` (real domain) | Renders and its Caddy configuration validates; not run against Let's Encrypt |
| ARM image on other hardware | Built on every push to `main`; not yet run on a Raspberry Pi or other ARM Linux |
| Windows (WSL 2 or Docker Desktop) | Not tested |
| The certificate steps for each device | The certificate was checked with `curl`; each operating system's steps are the standard ones, not run by me |

## What the images contain

The logbook image: Node 26, the compiled server and the built web screens, the `logbook` command, and the licence files
(`LICENSE`, `NOTICE`, `THIRD-PARTY-NOTICES.md`). No compiler, no tests. Caddy is the official `caddy:2-alpine` image, unmodified.
Releases publish the logbook image for both Intel/AMD and ARM.
