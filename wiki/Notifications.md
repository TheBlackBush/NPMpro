# Notifications

NPMpro tells you about problems and changes by mail and by webhook. Under Settings, Notifications you set the mail server, the public address, the language of the mails, which problems are mailed and the webhooks.

| I want to | Go to |
|---|---|
| Get mails about problems (certificates, hosts, backups) | [Mail alerts](Notifications-Mail#mail-alerts) |
| Send invitations and account mails | [Account mails](Notifications-Mail#account-mails) |
| Have my own server called when something happens | [Webhooks](Notifications-Webhooks) |
| See every event and its data | [Events](Notifications-Webhooks#events) |
| Know when a webhook is retried or turned off | [Webhook delivery](Notifications-Webhook-delivery) |

Only administrators see this page. Every setting here can also be set with an environment variable, see [Configuration](Configuration) (a set variable locks its field). A value that is not valid, from a restored backup or an environment variable, is named in a red box at the top of the page; no mail is sent until you correct and save it.

## Mail server

The card **Mail server** holds the server NPMpro sends through:

- **Host**: the name or address of the SMTP server.
- **Port**: 587 by default, any port from 1 to 65535.
- **Security**: **STARTTLS** (the default, usually port 587) starts with a plain connection and upgrades it to encrypted. **TLS** is encrypted from the start (usually port 465). **None** sends without encryption.
- **Verify certificate**: on by default. Turn it off only for a server on your own network.
- **User** and **Password**: the login, when the server needs one. The password is saved encrypted and is never shown again. Type a new one to change it, or choose **Remove**.
- **Sender name** and **Sender address**: who the mails come from. The sender address is one plain address.
- **Reply-to**: where replies go. Empty means the sender address.

With **Security** set to **None**, a user name is only allowed for a host on your private LAN, because the login would travel in plain text.

### Send test mail

The button **Send test mail** sits in the card header. It sends at once, to your own address by default or to any address you type, with the saved settings, so save first. It is not queued and not retried, and at most 5 are sent per minute from one IP address.

When the mail cannot be sent, the window says why, for example an untrusted certificate or a **Security** that does not fit the port (port 465 usually needs TLS, port 587 STARTTLS). The password is removed from the message.

## How the mail server is reached

A mail server on your private LAN works. Loopback, link-local (which include the cloud metadata address), unspecified, multicast and reserved addresses are refused, and so is a host name that does not resolve. The check runs before every send. The threat model is in [Security: Feature notes](Security-Feature-notes#outbound-mail).

## If sending fails

A mail that fails for a temporary reason (a 4xx reply from the server or a network error) is tried again after 1 minute, 5 minutes, 30 minutes, 2 hours and 6 hours. A 5xx reply (for example a refused sender), a failed login or a certificate problem fails at once.

## Public URL and language

The card **Links and language** holds two settings:

- **Public URL**: the address people open NPMpro at, for example `https://npm.example.com`. It must start with `https://` and be the origin only: no path, no query, no `#` part and no user name. **Use this browser's address** fills in the page you have open, and works only over HTTPS.
- **Default mail language**: the language of the mails for people who have not signed in yet or have not chosen a language.

Every mail goes out in the language of its recipient. A user who picked a language with the language switch of the interface gets mails in it. Everyone else, including people who use the interface in English without choosing it, gets the default mail language. An address from the alert list gets the default too.

The host of the public URL names your instance in the mails. Without a public URL, the host name of the container is used.
