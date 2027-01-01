# Quick setup

For someone with an empty Linux server and a domain name. After these steps your domain opens a service of yours over HTTPS with a Let's Encrypt certificate. It takes about 10 minutes.

## What you need

- A Linux machine with Docker and Docker Compose, CPU x86-64-v2 or newer, or arm64 ([requirements](Installation#requirements)).
- A domain name whose DNS A record points at the public address of this machine.
- Ports 80/tcp, 443/tcp and 443/udp (HTTP/3) forwarded to the machine, so the internet reaches NPMpro.
- Port 81 reachable from your own network, for the web interface.
- A service to publish: any address that answers HTTP, for example `127.0.0.1:8080`. For a container, use the port it publishes on this machine.

Cases that differ:

- On Unraid, install from the template: [Installation on Unraid](Installation-on-Unraid).
- On Docker Desktop (macOS or Windows): host networking is off by default. Docker supports it from version 4.34 as an opt-in: **Settings**, **Resources**, **Network**, **Enable host networking**, then restart ([Docker's documentation](https://docs.docker.com/engine/network/drivers/host/)). It does not work with Windows containers.
- Behind CGNAT, with no public IPv4 address, with port 80 closed, or for a wildcard certificate such as `*.example.com`: use the DNS challenge ([step 5](#5-get-the-certificate)). Behind CGNAT you also need a tunnel or VPN to reach your services.

## 1. Get the compose file

1. Make a folder and open it: `mkdir npmpro && cd npmpro`.
2. Download the file:
   ```bash
   curl -fLO https://raw.githubusercontent.com/TheBlackBush/NPMpro/refs/heads/main/compose.yaml
   ```
3. Open `compose.yaml` and set `TZ` to your time zone, for example `Europe/Berlin`. It is the only variable that is active in the file.

Leave the other lines as they are. The volume `/opt/npmpro:/data` keeps all your data on the machine. The compose file uses host networking, so ports 80, 443 and 81 must be free on the machine.

## 2. Start NPMpro

1. Start it:
   ```bash
   docker compose up -d
   ```
2. Wait until the container is healthy (up to a minute):
   ```bash
   docker compose ps
   ```
   The status column then reads `healthy`. The log (`docker logs npmpro`) shows `Backend PID <number> listening on unix socket...` when the backend is ready.

If the container stops, or stays `Up` without becoming `healthy` after two minutes, read `docker logs npmpro`: the first line that names a problem is the one to fix. [Troubleshooting](Troubleshooting) lists the common ones.

## 3. Sign in the first time

1. Open `https://<server-ip>:81` in a browser.
2. The browser warns about the certificate. NPMpro uses a generated placeholder certificate for its own web interface until you choose another one. Open **Advanced** and continue to the address for now.
3. The setup page asks for **Full Name**, **Email address**, an optional **Username** to sign in with, and **New Password**, 8 to 255 characters and not your email address or username. Click **Create account**.

The setup page only creates the account for a browser on your local network (a private or local address). From the internet it is refused with "Create the first administrator from your local network", so nobody who finds a new server can claim it first. On a server you reach over the internet, use `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` (below), or open an SSH tunnel to port 81 (`ssh -L 8081:127.0.0.1:81 user@server`) and use `https://127.0.0.1:8081`.

This account is the administrator (there is no default password). You are signed in at once, on the Dashboard.

To skip the setup page in an automated install, set `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` together in `compose.yaml` before the first start (they work only then). `INITIAL_ADMIN_USERNAME` adds a [username](Authentication#usernames) to them; one that is not valid is left out with a line in the log. A password that is easy to guess is accepted with a warning in the log.

The check looks at the address the backend sees. When every visitor reaches it from a private address, it cannot tell them apart: a proxy host of NPMpro in front of its own admin UI must forward to `127.0.0.1:81`, not to a LAN or container address. Some Docker setups (rootless Docker, the userland proxy) show every outside visitor as the gateway address, so the setup page stays open to them. The carrier-grade NAT range `100.64.0.0/10` counts as local too (Tailscale uses it), but a mobile or home carrier may share it with strangers, and some cloud load balancers forward every visitor from a private or `100.64.0.0/10` address. Use `INITIAL_ADMIN_*` in all of these cases. A refused setup is written to the log with the address it came from; after five refusals that address gets "Too many requests" for five minutes.

## 4. Add the proxy host

1. Open **Proxy Hosts** in the menu.
2. Click **Add Proxy Host**. On an empty list the button is in the middle of the page, otherwise above the table.
3. On the **Details** tab fill in:
   - **Domain Names:** your domain. Type it and press Enter.
   - **Scheme:** `http://` (the default) or `https://`, as your service speaks it.
   - **Forward Hostname / IP / Path:** the address of your service, for example `127.0.0.1`.
   - **Forward Port:** the port of your service.
4. Leave the other fields as they are.

## 5. Get the certificate

1. In the same window open the **TLS** tab.
2. Under **TLS Certificate**, choose **Request a new Certificate** ("with Certbot"). It asks for no email address and no terms box.
3. Switch on **Force HTTPS**. Switch on **HTTP/3 Support** if you want it. Both switches work only after you have chosen a certificate.
4. Click **Save**.

By default NPMpro asks Let's Encrypt with the HTTP challenge, so the domain must reach this machine on port 80. Save waits for the request. The window shows "Requesting certificate" with the seconds elapsed, and closes when the certificate is issued.

For the DNS challenge, switch on **Use DNS Challenge** (under **Request a new Certificate**), choose the **DNS Provider** and, under **Select DNS credential**, a saved credential. With none saved, click **+** beside the field: enter a **Name**, the provider's token or keys and the **Domains** it manages, and **Save**; the credential is then selected. Click **Save** in the host window. This takes about a minute; then the window closes. Details: [DNS](DNS).

If the request fails, the window stays open with a red "Internal Error". Click the link under it to read the reason, for example "DNS problem: NXDOMAIN looking up A" for a name without a DNS record. Usual causes: a DNS record that points elsewhere, a closed port 80. See [DNS](DNS) and [Troubleshooting](Troubleshooting).

## 6. Check it

Open `https://<your-domain>` in a browser. You see your service, and the address bar shows a valid certificate from Let's Encrypt for exactly this name. Opening `http://<your-domain>` leads to the HTTPS address.

In the host list the **TLS** column shows the domain and the status is **Online**. **Certificates & DNS** lists the certificate as **In Use**, CA Let's Encrypt, with an expiry date. Let's Encrypt certificates are valid for 6 days by default (the short-lived profile; Settings, Certificates & TLS, ACME profile changes it). NPMpro renews them on its own.

If the host shows a red "Config error" instead, click that status in the list to read the message: [Troubleshooting](Troubleshooting#a-host-shows-offline-or-config-error).

## Next

- [Backup and restore](Backup-and-restore): do this before you rely on it.
- [CrowdSec](CrowdSec): blocks attackers before they reach your services.
- [DNS](DNS): the DNS challenge and wildcard certificates.
- [Forward authentication](Forward-Authentication): a login in front of a service.
- [Configuration](Configuration): every setting and variable.
- [Upgrade notes](Upgrade-notes): what to check when you update.
