# Installation on Unraid

NPMpro has an Unraid template, [npmpro.xml](https://github.com/TheBlackBush/unraid-templates/blob/main/templates/npmpro.xml) in the [unraid-templates](https://github.com/TheBlackBush/unraid-templates) repository. It starts the container with bridge networking, the ports 81, 8080 and 8443, the data in `/mnt/user/appdata/npmpro` and the same reduced capabilities as `compose.yaml`.

## Install

**From the Apps tab:** Apps, search for NPMpro, Install. NPMpro is listed in [Community Applications](https://ca.unraid.net/apps/npmpro-14z7vlh10di5tl).

**From the template file:** open a terminal on the Unraid server (the `>_` icon) and run

```sh
wget -O /boot/config/plugins/dockerMan/templates-user/my-NPMpro.xml https://raw.githubusercontent.com/TheBlackBush/unraid-templates/main/templates/npmpro.xml
```

Then Docker, Add Container, Template: choose NPMpro under User templates. Check the fields (below) and Apply.

## The fields

| Field | Default | What it is |
|---|---|---|
| Web UI port | 81 | The web UI, https only. |
| HTTP port | 8080 | Container port 80: HTTP for your hosts and the Let's Encrypt HTTP challenge. |
| HTTPS port | 8443 | Container port 443 over tcp: HTTPS for your hosts. |
| HTTP/3 port | 8443 | Container port 443 over udp: HTTP/3. Keep it equal to the HTTPS port. |
| Appdata | `/mnt/user/appdata/npmpro` | All NPMpro data (database, certificates, configs, logs). |
| PUID, PGID | 99, 100 | The user and group NPMpro runs as (`nobody` and `users` on Unraid). |

The template limits the container log to three files of 10 MB each with `--log-opt max-size=10m --log-opt max-file=3` in Extra Parameters (advanced view). Change the numbers there to keep more.

Unraid passes the server's time zone to every container as `TZ`, so NPMpro uses it (Settings, Advanced, Time zone then shows it as set by the environment).

Show more settings for the advanced ones: `COOKIE_SECRET` (optional, see [Configuration](Configuration#cookie_secret)), `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` (the first admin without the setup page, first start only), their `_FILE` forms and the Secrets folder (see below). Unraid passes an empty field as an empty variable, and NPMpro treats an empty variable as not set.

Change only the left side of a port (the host port): the container keeps listening on 81, 80 and 443, and NPMpro needs no variable for the outside ports.

## First start

Open the WebUI from the container's menu (`https://<server-ip>:81`) and create the admin account on the setup page. The browser warns about the certificate at first; [Quick setup](Quick-setup) explains why and what to do next.

## Ports, your router and HTTP/3

Forward the ports of your router to the Unraid server: 80/tcp to 8080, 443/tcp to 8443 and 443/udp to 8443 (HTTP/3). Visitors then use the normal ports, and NPMpro's redirects (HTTP to HTTPS) and its HTTP/3 announcement (`Alt-Svc`) name the port the visitor used: none for 80 and 443. When you test on the server, open the HTTPS port directly: `https://<host>:8443`.

With bridge networking NPMpro sees the real client IP for connections from other machines. Connections from the Unraid server itself, and from containers on the same server that reach it through the server's IP, may show a Docker address instead.

## br0: its own IP and the real ports

For the real ports 80 and 443 (no router port mapping needed) give NPMpro its own IP: edit the container, set Network Type to br0 (or another custom network, such as a VLAN), and set Fixed IP address. The port fields then do not apply: NPMpro listens on 80, 443 (tcp and udp) and 81 at that IP. Unraid's own web UI keeps the server's IP, so there is no clash.

On a custom network the Unraid server cannot reach the container, and the container cannot reach the server's IP, unless Settings, Docker, "Host access to custom networks" is enabled (advanced view, Docker stopped). Enable it when NPMpro proxies to containers on the server's IP.

## Capabilities

The template's Extra Parameters (advanced view) drop all capabilities and add back `NET_BIND_SERVICE`, `SETGID`, `SETUID` and `CHOWN`, like `compose.yaml`, plus `FOWNER` and `DAC_OVERRIDE`, which NPMpro needs because the template sets `PUID` and `PGID`. `no-new-privileges` is on. Add more only for a feature that needs it, see [Installation](Installation#capabilities). Do not turn on Privileged.

With `PUID` 99 and `PGID` 100 (Unraid's usual `nobody:users`) the appdata files belong to the same user as every other app's. Leave both empty for a stricter split: nginx's workers then run as a separate user, but the appdata files belong to root.

## Secrets from files

A value in a field is stored in the template on the flash drive and shown by `docker inspect`. To keep the first admin's password out of both, put it in a file:

```sh
mkdir -p /mnt/user/appdata/npmpro-secrets
(umask 077 && read -rsp 'Password: ' p && printf '%s' "$p" > /mnt/user/appdata/npmpro-secrets/initial_admin_password)
```

Then, in the advanced fields, set Secrets folder to `/mnt/user/appdata/npmpro-secrets` and `INITIAL_ADMIN_PASSWORD_FILE` to `/run/secrets/initial_admin_password`, and leave `INITIAL_ADMIN_PASSWORD` empty (set the value or its `_FILE` form, never both). Keep the folder outside the Appdata folder; the files must be readable by root (created in the Unraid terminal they are owned by root with mode 600). The rules are in [Secrets from files](Configuration-Secrets-from-files#secrets-from-files).

The key that seals the stored secrets is in `/mnt/user/appdata/npmpro/npmpro/secret.key` by default, so a copy of the Appdata folder holds it. To keep it out, set `SECRET_KEY_FILE` the same way. On a new install, before the first start, write a new key with `openssl rand -base64 32`. On an existing install write the current key instead (`base64 -w0 /mnt/user/appdata/npmpro/npmpro/secret.key`): a new key stops the start. Details, and how to check or rotate the key: [Instance key](Instance-key).

## Other variables

The template has only the fields above. Every other variable (`ACME_EMAIL`, `TRUST_IP`, `LOGROTATE`, `GOA`, ...) is in [Configuration](Configuration); most are settings in the web UI too, and a variable you set wins over the UI and locks the field. To add one: edit the container, Add another Path, Port, Variable, Label or Device, Config Type Variable, the name as Key and the value.

## Updating

Docker, Check for Updates, then apply the update: Unraid pulls the new image and recreates the container with the same fields; the data in the Appdata folder stays. Read the [Upgrade notes](Upgrade-notes) first. The template uses the `latest` image. A container installed before the first release (2026.12.0) may still use `ghcr.io/theblackbush/npmpro:develop`: change its Repository field to `ghcr.io/theblackbush/npmpro:latest` once.

An existing NPMpro data folder works as it is: point Appdata at it.

## Help

Unraid questions: the [support thread](https://forums.unraid.net/topic/201703-support-npmpro-reverse-proxy-with-a-web-ui/) on the Unraid forum. Common problems, and what to include in a bug report: [Troubleshooting](Troubleshooting).
