# Installation

Short version: [Quick setup](Quick-setup).

On Unraid, install it from the template instead: see [Installation on Unraid](Installation-on-Unraid).

## Requirements

- **CPU architecture:** x86_64-v2 (amd64v2) or aarch64 (arm64). Plain x86-64 (v1) is not supported; check with `/lib/ld-linux-x86-64.so.2 --help` (it lists the supported levels). 32-bit systems are not supported.
- **Container runtime:** Docker with Docker Compose; Podman should also work. LXC works but is discouraged: run Docker on the host or in a VM instead.
- **Network:** the default compose file uses `network_mode: host`, which is recommended (CrowdSec and multipath TCP need it). NPMpro then listens on:
  - 80/tcp for HTTP (and the HTTP challenge of Let's Encrypt)
  - 443/tcp and 443/udp for HTTPS and HTTP/3
  - 81/tcp for the web UI (`NPM_PORT`)
- **For public certificates:** a domain whose DNS points to your server, and ports 80 and 443 forwarded to it. Without port 80 use the DNS challenge (see [Usage: Certificates](Usage-Certificates)).
- **Database:** nothing extra. SQLite is the default and recommended. MySQL, MariaDB and PostgreSQL work (MySQL and PostgreSQL are tested in CI); Settings, Database moves an instance between them (see [Database](Database)).
- **Browser for the web UI:** Chrome or Edge 118, Safari 17.4 (macOS and iOS) or Firefox 146, or newer. Older browsers are not supported; the UI also needs JavaScript and local storage (private modes that block storage are not supported).

## Install with Docker Compose

1. Download the [compose.yaml](https://raw.githubusercontent.com/TheBlackBush/NPMpro/refs/heads/main/compose.yaml) of the repository into an empty folder (or paste its content into a Portainer stack).
2. Check the volume: `/opt/npmpro:/data` keeps all NPMpro data in `/opt/npmpro` on the host. Change the host path if you want.
3. Set `TZ` to your time zone. To choose it in the web UI instead (Settings, Advanced), comment `TZ` out and keep one other variable active, because Compose refuses an empty `environment:` list.
4. Start it:
   ```bash
   docker compose up -d
   docker logs -f npmpro
   ```
   If the container stays `Up` but not `healthy` after two minutes, read `docker logs npmpro` and look for a message from [Troubleshooting](Troubleshooting#the-container-stops-at-start).
5. Open `https://<server-ip>:81`. Your browser warns about the certificate: the web UI uses a generated placeholder certificate until you choose a default certificate in Settings, Certificates & TLS.
6. Create the admin account on the setup page. The page creates the account only for a browser on a local or private address: on a server you reach over the internet, set `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` instead, or open an SSH tunnel to port 81 (see [Quick setup](Quick-setup#3-sign-in-the-first-time) for the limits of this check). To create it without the setup page (automated installs), set `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` before the first start and remove them afterwards. `INITIAL_ADMIN_EMAIL_FILE` and `INITIAL_ADMIN_PASSWORD_FILE` read them from files instead, see [Secrets from files](Configuration-Secrets-from-files#secrets-from-files). Coming from nginx-proxy-manager? Turn on the switch **Take over an existing nginx-proxy-manager** on the same page first: see [the wizard](Migrating-from-Nginx-Proxy-Manager#with-the-wizard).

Leave the other variables commented out for now. Most of them are settings in the web UI, and a variable you set wins over the UI and locks the field. The file lists every supported variable with its default. To keep a secret out of `compose.yaml`, put it in a file and use the `_FILE` form of the variable, see [Secrets from files](Configuration-Secrets-from-files#secrets-from-files).

Optional: `COOKIE_SECRET` signs the session cookie. Without it NPMpro makes one on the first start and keeps it in the data folder. Set it only when the secret must not live in the data volume, see [Configuration](Configuration#cookie_secret).

The compose file keeps the container log to three files of 10 MB each, because Docker keeps it without limit by default. Change `max-size` and `max-file` under `logging` to keep more.

Images: `docker.io/blackbush/npmpro` or `ghcr.io/theblackbush/npmpro`, tags `latest`, `develop`, version tags such as `2026.12.0` and month tags such as `2026.12` (the newest release of that month). Versions are `YYYY.M.PATCH`: the year and month of the release and a patch number.

## Capabilities

The compose file drops all capabilities and adds back only `NET_BIND_SERVICE`, `SETGID`, `SETUID` and `CHOWN`. With `SETUID` and `CHOWN` the nginx workers, which handle all internet traffic, run as the unprivileged `npmpro-worker` user (uid/gid 101) instead of root; without them they stay root and the container log says so. Uncomment more in `cap_add` when you use a feature that needs them (the comments in `compose.yaml` name them): `BPF`, `PERFMON` and `NET_ADMIN` for `NGINX_QUIC_BPF`; `FOWNER` and `DAC_OVERRIDE` when you change `PUID`/`PGID`; `NET_RAW` for `ping` inside the container.

Do not set `user:` for the container. It must start as root and drops to `PUID`/`PGID` itself.

## Changing variables later

Edit `compose.yaml` and run `docker compose up -d`: Compose recreates the container. A plain restart does not pick up changed variables. Settings that are marked "Restart required" in the UI (Time zone, GoAccess) are the exception: they are saved in the UI and applied by `docker restart npmpro`.

Variables can also be put into `/opt/npmpro/.env` (the `.env` file in the data folder). It is read as root, so it must be owned by root and not writable by group or others (`chown root:root /opt/npmpro/.env && chmod 600 /opt/npmpro/.env`); otherwise the container waits with a message. After changing it, recreate the container; a restart after a change of this file is refused. Variables in `environment:` or `env_file:` of `compose.yaml` need none of this.

## Reaching the web UI through a domain

To open the web UI with a domain and a real certificate, either choose that certificate as the default certificate (Settings, Certificates & TLS, it is used on the web UI port), or create a proxy host for the domain that forwards to `127.0.0.1` port `81` with the scheme **https** (the web UI only speaks https).

## Build the image yourself

The published images are built by CI. To build one from a clone:

    git clone https://github.com/TheBlackBush/NPMpro.git && cd NPMpro
    docker build --build-arg VERSION="local-$(git rev-parse --short HEAD)" -t npmpro:local .

- `VERSION` is what the start log and the web UI show as the version. Without it they show `0.0.0`.
- The first build compiles aws-lc and nginx and takes a while; later builds reuse Docker's build cache.

Then use `image: npmpro:local` in `compose.yaml` (and remove `pull_policy: always`).

## Next steps

- [Usage](Usage) for your first hosts and certificates
- [Backup and restore](Backup-and-restore) before you rely on the instance
- [CrowdSec](CrowdSec) to block attackers
- [Forward authentication](Forward-Authentication) to put a login in front of your services
- [Configuration](Configuration) for the settings and variables
- [Troubleshooting](Troubleshooting) when the container does not start
