# Quick setup

For someone with an empty Linux server and a domain name. After these steps your domain opens a service of yours over HTTPS with a Let's Encrypt certificate. It takes about 10 minutes. Everything optional is linked under [Next](#next).

## What you need

- A Linux machine with Docker and Docker Compose. The CPU is x86-64-v2 or newer, or arm64 ([requirements](Installation#requirements)).
- A domain name whose DNS A record points at the public address of this machine.
- Ports 80/tcp, 443/tcp and 443/udp (HTTP/3) forwarded to the machine, so the internet reaches NPMpro.
- Port 81 reachable from your own network, for the web interface.
- A service to publish: any address that answers HTTP, for example `127.0.0.1:8080` or a container.

Three cases that differ:

- On Unraid, install from the template: [Installation on Unraid](Installation-on-Unraid).
- On Docker Desktop (macOS or Windows): LIVECHECK: does `network_mode: host` work there, and what must be changed in the compose file?
- If port 80 is closed, or you want a wildcard certificate such as `*.example.com`, use the DNS challenge: [DNS](DNS).

## 1. Get the compose file

1. Make a folder and open it: `mkdir npmpro && cd npmpro`.
2. Download the file:
   ```bash
   curl -fLO https://raw.githubusercontent.com/TheBlackBush/NPMpro/refs/heads/develop/compose.yaml
   ```
3. Open `compose.yaml` and set `TZ` to your time zone, for example `Europe/Berlin`. It is the only variable that is active in the file.

Leave every other line as it is. The volume `/opt/npmpro:/data` keeps all your data on the machine (the left side is the folder on the host). The compose file uses host networking, so ports 80, 443 and 81 must be free on the machine.

## 2. Start NPMpro

1. Start it:
   ```bash
   docker compose up -d
   ```
2. Wait until the container is healthy. This takes up to two minutes on the first start:
   ```bash
   docker compose ps
   ```
   The status column then reads `healthy`. LIVECHECK: quote the exact log line of `docker logs npmpro` that says NPMpro is ready, if there is one.

If the container stops, read the log with `docker logs npmpro`. The first line that names a problem is the one to fix; [Troubleshooting](Troubleshooting) lists the common ones.

## 3. Sign in the first time

1. Open `https://<server-ip>:81` in a browser.
2. The browser warns about the certificate. NPMpro uses a generated placeholder certificate for its own web interface until you choose another one. Accept the warning for now.
3. The setup page asks for a full name, an email address and a password of 8 to 255 characters. Click **Create account**.

This account is the administrator. There is no default password. LIVECHECK: does the setup page sign you in directly after Create account, and where does it land?

To skip the setup page in an automated install, set `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` together in `compose.yaml` before the first start. They only work on the first start.

## 4. Add the proxy host

1. Open **Proxy Hosts** in the menu.
2. Click **Add Proxy Host**. LIVECHECK: the exact button and window names on an empty list and on a list with hosts.
3. On the **Details** tab fill in:
   - **Domain Names:** your domain. Type it and press Enter.
   - **Scheme:** `http` or `https`, as your service speaks it.
   - **Forward Hostname / IP / Path:** the address of your service, for example `127.0.0.1`.
   - **Forward Port:** the port of your service.
4. Leave the other fields as they are.

## 5. Get the certificate

1. In the same window open the **TLS** tab.
2. Under **TLS Certificate**, choose **Request a new Certificate**. LIVECHECK: is TLS a tab, as the code says, and does the request ask for an email address or for the Let's Encrypt terms?
3. Switch on **Force HTTPS**. Switch on **HTTP/3 Support** if you want it.
4. Click **Save**.

NPMpro asks Let's Encrypt for the certificate with the HTTP challenge, so the domain must reach this machine on port 80. LIVECHECK: does Save wait for the request, what does the window show meanwhile, and how long does it take?

If the request fails, the window shows the reason. The usual causes are a DNS record that points elsewhere and a closed port 80. [DNS](DNS) and [Troubleshooting](Troubleshooting) cover both.

## 6. Check it

Open `https://<your-domain>` in a browser. You see your service, and the address bar shows a valid certificate. Opening `http://<your-domain>` leads to the HTTPS address.

If the host shows a red error instead, open it in the list and read the message: [Troubleshooting](Troubleshooting#a-host-shows-offline-or-config-error).

## Next

- [Backup and restore](Backup-and-restore): do this before you rely on it.
- [CrowdSec](CrowdSec): blocks attackers before they reach your services.
- [DNS](DNS): the DNS challenge and wildcard certificates.
- [Forward authentication](Forward-Authentication): a login in front of a service.
- [Configuration](Configuration): every setting and variable.
- [Upgrade notes](Upgrade-notes): what to check when you update.
