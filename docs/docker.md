# Running the logbook with Docker

`docker compose up` starts two containers: the logbook itself (plain Node, running as an ordinary user) and **Caddy**, which puts
**HTTPS** in front of it. **TLS is the only way in:** the host publishes one port, Caddy's TLS port. The logbook speaks plain HTTP only to
Caddy, over a private Docker network that nothing else can join and that has no route out. Your records live in Docker volumes, so
containers can be replaced at any time without touching them.

There are two compose files, and they differ only in where the logbook image comes from:

| File | For | The logbook image |
| --- | --- | --- |
| `docker-compose.yml` | **Running it** | Pulled from the registry, pinned to a release |
| `docker-compose-dev.yml` | Working on the code | Built from this source tree |

## Start it

You need Docker with Compose 2.23 or newer (`docker compose version`); the Caddy configuration is inside the compose file, so that one file
is all you download. Make a **setup folder** and run every command in this guide from it (any name will do; `docker compose` finds the
file and `.env` there):

```
mkdir ~/logbook && cd ~/logbook
curl -fsSLO https://github.com/ayeshLK/vehicle-logbook/releases/latest/download/docker-compose.yml
```

On Windows PowerShell, use `curl.exe` (plain `curl` is a different command). The file is the compose file of the **latest release**, which
names one exact image; it pulls the image for your processor, Intel/AMD or ARM, automatically.

**What the folder is for.** It holds the compose file and your `.env`, and files you copy out of the containers (a backup, the root
certificate). **It does not hold your records:** those are in Docker volumes (see *Where things are*). Don't edit the compose file, because an
upgrade replaces it. Put settings in `.env`, or in a `docker-compose.override.yml` beside it, which Compose reads automatically. If `.env`
holds a password, restrict it (`chmod 600 .env`).

Then give the computer the name (next paragraph), and start it:

```
grep -q logbook.home.arpa /etc/hosts || echo '127.0.0.1 logbook.home.arpa' | sudo tee -a /etc/hosts   # once; see "The name" below
docker compose up -d
```

Give it a few seconds, then open **https://logbook.home.arpa:8443**. If you did not add the name, use **https://localhost:8443**: both work and
the certificate covers both, but a browser treats them as different sites (sign-in and the selected vehicle are remembered per address),
so pick one and stay on it. There is no plain-HTTP address. Your browser warns ("not private") until you trust the certificate once; that
is expected on a first run, and the steps are below.

`docker compose ps` should show both services running and the logbook *healthy*. `docker compose logs -f` follows the log.
`docker compose stop` / `start` pause and resume. `docker compose down` removes the containers but **keeps your records**.

> **Never run `docker compose down -v`** unless you mean to delete everything. `-v` removes the volumes, which hold your
> database, documents, backups and the certificate authority.

## The name: logbook.home.arpa

The logbook also answers to **`logbook.home.arpa`**, a name reserved for home networks that nothing on the internet can ever claim, so
you can use `https://logbook.home.arpa:8443` instead of `localhost`. A computer has to be told where that name points. On the computer that
runs the logbook, add one line to the hosts file (it needs administrator rights):

- **macOS or Linux:** `grep -q logbook.home.arpa /etc/hosts || echo '127.0.0.1 logbook.home.arpa' | sudo tee -a /etc/hosts` (safe to run twice)
- **Windows** (PowerShell as administrator): `if (-not (Select-String -Path C:\Windows\System32\drivers\etc\hosts -Pattern 'logbook.home.arpa' -Quiet)) { Add-Content C:\Windows\System32\drivers\etc\hosts '127.0.0.1 logbook.home.arpa' }` (Windows has not been tested)

`localhost` needs no entry. For **other devices**, point the name at the computer that runs the logbook (its address on your network) in
your router's DNS or a local DNS server such as Pi-hole or dnsmasq (for example `address=/logbook.home.arpa/192.168.1.20` in dnsmasq), or
add the same hosts line to each device with that address instead of `127.0.0.1`. Opening it to other devices also needs a password;
see below. The hosts-file line only affects the one computer it is on.

The names are set by `LOGBOOK_HOSTS` (default `logbook.home.arpa`), which gives Caddy's certificate its names and the application its list
of accepted names, so they cannot disagree. A request for any other name is refused: an unknown name fails the TLS handshake, and a known
name with a different `Host` header gets `421 Misdirected request`.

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

Before you install it on a device that got the file some way you do not fully control (a message, a shared folder), check it is the
right one. The fingerprint of the file you hold should match what the running container has:

```
openssl x509 -in logbook-root.crt -noout -fingerprint -sha256
docker compose exec caddy cat /data/caddy/pki/authorities/local/root.crt | openssl x509 -noout -fingerprint -sha256
```

The certificate authority is kept in the `caddy-data` volume, so **you only do this once**: it survives restarts and upgrades.

> **Only install this root certificate on devices you own**, and treat the `caddy-data` volume as private. Whoever holds that volume
> can create certificates your devices will trust. Never share the root's private key (it never leaves the volume; you only
> export the public `root.crt`).

## Using it from your phone or another device

By default the TLS port is published on this computer only. To reach it from other devices, you give it a password, list the names
it answers to (keep `logbook.home.arpa` in the list if you want it), and open the TLS port to your network. In a `.env` file next to
`docker-compose.yml`:

```
LOGBOOK_PASSWORD=choose a long password of at least twelve characters
LOGBOOK_HOSTS=logbook.home.arpa, 192.168.1.20
LOGBOOK_DEFAULT_SNI=192.168.1.20
LOGBOOK_BIND=0.0.0.0
```

Then `docker compose up -d` and, on a device that trusts the certificate and knows the name, open `https://logbook.home.arpa:8443` (or
`https://192.168.1.20:8443`). You get a password page first.

- **`LOGBOOK_HOSTS`** lists every name or address you will type, comma-separated. The app answers only to these and to
  `localhost`; Caddy makes a certificate for each.
- **`LOGBOOK_DEFAULT_SNI`** is needed only when you open it by an **IP address**: browsers send no server name for an IP, so this
  says which address's certificate to offer (one address). Names need nothing.
- **Names are easier than IPs.** Give the machine a name in your router's DNS and list that instead.
- **The app enforces HTTPS.** For any name other than this computer's own, it refuses plain HTTP with a message, and the host publishes no
  plain-HTTP port at all. (`ALLOW_PLAIN_HTTP=true` switches the check off, only for a network you fully trust; I would not use it.)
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
real HTTPS certificates for names on your tailnet. This route is **not set up yet**. The logbook no longer has a plain-HTTP port on the host that Tailscale could publish, so a host-installed
Tailscale would have to proxy to the TLS port instead, and a proper Tailscale setup (a sidecar container with a real certificate) is
planned as a separate change. I have not tested any Tailscale arrangement.

## Which version runs

Each release publishes an image for Intel/AMD and ARM (Raspberry Pi, Apple silicon) to the GitHub Container Registry as
`ghcr.io/ayeshlk/vehicle-logbook`. `docker-compose.yml` names one exact release, and every release updates that line, so the file you
download always matches a version that was tested (each release attaches its file once its image is published). To run a different
one, set it in `.env` or the shell:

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
| `LOGBOOK_HTTPS_PORT` | `8443` | The TLS port on your computer. `443` gives an address with no port number, if nothing else on the computer owns it (see Troubleshooting) |
| `LOGBOOK_BIND` | `127.0.0.1` | The address the HTTPS port is published on; `0.0.0.0` opens it to your network |
| `LOGBOOK_PASSWORD` | none | Turns on sign-in; at least 12 characters |
| `LOGBOOK_HOSTS` | `logbook.home.arpa` | The names or addresses it answers to besides `localhost`, comma-separated. They also name Caddy's certificates. Needs a password when `LOGBOOK_BIND` is wider than this computer |
| `LOGBOOK_DEFAULT_SNI` | `localhost` | The address to use when you open it by IP |
| `LOGBOOK_VERSION` | the release named in the file | The release image to run |
| `LOGBOOK_ACME_EMAIL` | none | Only for the real-domain setup, which requires it |
| `BACKUP_EVERY_HOURS` | `24` | Hours between automatic backups; `0` turns them off |
| `BACKUP_KEEP` | `7` | How many verified backups to keep |

Set them in your shell or in a `.env` file next to `docker-compose.yml`.

## Starting automatically after a restart

Both containers are set to `restart: unless-stopped`, so **Docker brings them back whenever Docker itself starts**, with no change to the
logbook. What decides whether that happens after a restart is whether Docker starts on its own:

- **Docker Desktop (macOS, Windows):** *Settings → General → "Start Docker Desktop when you sign in"*.
- **Rancher Desktop:** *Preferences → Application → General → "Automatically start at login"* (the wording may differ by version). It is
  **off by default.**
- **Linux:** `sudo systemctl enable docker.service containerd.service` once; the engine then starts at boot, before anyone logs in.

Things to know:

- **Desktop apps start at login, not at power-on.** After a restart the logbook is back once you have signed in and the app has started
  Docker. For a machine that must serve it with nobody at the keyboard, use Linux, or enable automatic login.
- **`unless-stopped` remembers a manual stop.** If you ran `docker compose stop` or `docker compose down` before the restart, the containers
  stay stopped afterwards. Run `docker compose up -d` (or `start`) to bring them back. Run it once after installing, too.
- **Your records are not affected either way:** they are in Docker volumes, which survive restarts.
- **Caddy can start a few seconds before the logbook is healthy** and answer `502` for a moment. It settles by itself.

To check after a restart, run `docker compose ps` in the setup folder (both services running) and open the address. What has been
checked: the restart policy in the compose file. An actual restart of a machine has not been run by me; try it once and tell me if anything
differs.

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

From the setup folder:

```
docker compose exec logbook logbook backup     # a verified backup first
curl -fsSLO https://github.com/ayeshLK/vehicle-logbook/releases/latest/download/docker-compose.yml   # the new file names the new release
docker compose pull                             # fetch that image
docker compose up -d                            # replace the containers
```

(Or leave the file alone and run `LOGBOOK_VERSION=<new version> docker compose pull`, then `docker compose up -d`.) The release notes list
anything you have to change, such as a new address. If you build from source, `git pull` and
`docker compose -f docker-compose-dev.yml up -d --build` instead.

The database migrates itself on start and your records are untouched. If an upgrade ever fails, restore the backup you just made.

## Using a folder instead of volumes

To keep the data in a folder on your computer, replace the `logbook-data` and `logbook-backups` volumes in `docker-compose.yml`
with, for example, `./data:/data` and `./backups:/backups`. The logbook container runs as user id 1000, so on Linux those folders
must be writable by it: `sudo chown -R 1000:1000 data backups`. Keep `caddy-data` as a volume.

If the folder is not writable, the logbook stops at once and says which folder and which user, instead of failing later. macOS and
Windows (Docker Desktop) map file ownership for you, so the `chown` is only needed on Linux.

## Using an agent

Connect your agent to `https://logbook.home.arpa:8443/mcp` (or `https://localhost:8443/mcp`) as described in
[Connecting an agent](agent.md), which also explains making the agent host trust the certificate; the token is created on the
**Agent** screen and kept in the data volume.

## Troubleshooting

- **"Your connection is not private" / certificate warning:** the device does not trust Caddy's root certificate yet; see above.
- **`404 page not found` from another server on the TLS port, or the logbook never answers there:** something else on the computer owns
  that port. Docker still lists the port as published, but the other service answers. On a computer running Rancher Desktop with Kubernetes
  enabled, its ingress owns port 443 (this is why the default is 8443). Use a free port in `LOGBOOK_HTTPS_PORT`, or stop the other service.
- **The name does not resolve ("server not found"):** the computer has no hosts entry or DNS record for `logbook.home.arpa`; see *The name*.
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
| `docker-compose-dev.yml` on Apple silicon (Rancher Desktop) | Run by hand with the TLS-only setup: only the TLS port is published, other containers cannot reach the logbook, it has no outbound access yet backs up and passes its integrity check, the name's certificate, unknown names and foreign `Host` headers refused, an added name, custom ports, sign-in over TLS, and the agent endpoint with the official MCP client (trusting the root: works; not trusting it: fails clearly; no token: 401) |
| Earlier setup on Apple silicon | Sign-in, data surviving restarts, backups and restore were run by hand before the TLS-only change and not repeated since |
| Linux on Intel/AMD | Run on every change by CI: the stack starts, answers over HTTP and HTTPS, runs as a non-root user, and host folder mounts behave as described above |
| `docker-compose.yml` with a published image | Pulled from the registry and run by hand on Apple silicon for 0.1.0, **before** the TLS-only change, so the current file has not been run with a published image yet. From the next release on, CI pulls each published image and starts it through this file on Linux/Intel, then checks both platforms exist |
| `docker-compose-dev.yml` in CI | Run on every change on Linux/Intel (from the checks being moved to the TLS address) |
| Starting after a machine restart | The restart policy is in the compose file and Rancher Desktop's start-at-login setting was read (it was off); a real restart has not been tried |
| `docker/docker-compose.domain.yml` (real domain) | Renders and its Caddy configuration validates; not run against Let's Encrypt |
| ARM image on other hardware | Built on every push to `main`; not yet run on a Raspberry Pi or other ARM Linux |
| Windows (WSL 2 or Docker Desktop) | Not tested |
| The certificate steps for each device | The certificate was checked with `curl`, `openssl` and the MCP client library; each operating system's steps are the standard ones, not run by me, and the owner has tried the agent endpoint with Claude Code and Codex (both worked; versions not recorded). Other agent hosts, and browsers trusting the root, have not been tried yet |

## What the images contain

The logbook image: Node 26, the compiled server and the built web screens, the `logbook` command, and the licence files
(`LICENSE`, `NOTICE`, `THIRD-PARTY-NOTICES.md`). No compiler, no tests. Caddy is the official `caddy:2-alpine` image, unmodified.
Releases publish the logbook image for both Intel/AMD and ARM.
