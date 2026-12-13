# Security: Feature notes

For administrators who want to know what NPMpro's outbound connections, mail, webhooks and password reset can and cannot do. Part of [Security](Security).

## Outbound connections you set

NPMpro makes requests to addresses an administrator or a certificate manager types in: DNS provider APIs, dynamic DNS address services, Custom HTTP records, webhooks, the mail server. One rule guards all of them, and the sections below only name what is added to it.

- **Scheme:** `https://` only. Plain `http://` is allowed to a private LAN address (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`) for a PowerDNS API endpoint and for a webhook, and to no other address listed here.
- **Refused addresses:** this host (`127.0.0.0/8`, `::1`), `0.0.0.0/8` and `::`, link-local (`169.254.0.0/16`, which holds the cloud metadata address, and `fe80::/10`), multicast and reserved (`224.0.0.0/4`, `240.0.0.0/4`, `ff00::/8`). An IPv6 address that carries one of them (such as `::ffff:127.0.0.1`) is refused too, and an address written in a short or numeric form (`2130706433`) is read as the address it stands for. Private LAN addresses are allowed.
- **Names:** a name is resolved and every address of it must be allowed, so a name cannot mix an allowed and a refused address. The connection goes to an address that was checked, and the check runs again when the connection opens, so a name cannot switch to another address in between.
- **No redirect** is followed.

The OIDC button icon URL ([Authentication](Authentication#oidc-login)) passes the same address check, but it takes `http://` to any allowed address and follows up to 3 redirects, each checked again. An ACME directory URL has its own rules, see [Network and TLS](Security-Network-and-TLS#acme-servers).

## DNS provider APIs

Zone lists, record reads and writes and the dynamic DNS address services go through the rule above. Error messages from providers are cut, and every secret of the credential is replaced by `***`.

- **Address services** (`DDNS_IPV4_SERVICES`, `DDNS_IPV6_SERVICES`): a service on your network can tell an address, but only a public one it answers is used, and a new address is written only when a second service confirms it. Provider tokens never appear in the status, the history or the log.
- **Custom HTTP records:** the URL often holds a token, so only administrators can add, see or change such a record. It is stored encrypted and never shown again, written to the log, the history, an error or the audit log, or put in a backup without secrets. It is checked at save and at every call. The account details of the Namecheap, No-IP and Dynu presets are stored the same way.
- **A credential's endpoint** is not an admin-only setting: any user who may manage certificates can set it, so a PowerDNS endpoint can point at a LAN address over `http://`. **Load domains** then sends one GET request there, also with the values of a credential not saved yet. From an answer other than 200 only a short message with the secrets removed comes back. This is no more than certbot can already reach with such a credential, since its PowerDNS challenge contacts the same endpoint.
- **The checks only read.** The credential Test, the host check and the CAA check write nothing and keep only states, addresses and scrubbed messages. Only the challenge cleanup deletes at a provider, as [Leftover challenge records](DNS-Challenge-checks#leftover-challenge-records) describes. Those actions need the Certificates manage permission and use the saved credential.
- **Host records** are off by default and write only for a name you ticked, never over a record NPMpro did not create, until you press **Adopt and update**. Its reach test sends one request to the public address this instance found (never a typed or resolved one) with the host name as Host header, for a one-time file in the challenge folder that is removed afterwards. See [DNS records for a host](DNS-Host-records#dns-records-for-a-host).

## Outbound mail

The mail server goes through the rule above, except that it has no URL, so there is no scheme to check. A login is never sent in plain text to an address outside your private LAN: with **Security** set to **None**, NPMpro refuses it. See [Notifications](Notifications#how-the-mail-server-is-reached).

The mail password is encrypted in the database, never returned by the API, and goes into a backup only with secrets, where the whole file is encrypted. Saving the mail server settings needs a signed-in session, so an API token cannot change where mail goes (the [session only table](API-tokens-and-MCP#session-only-settings-and-actions) lists every such setting).

## Webhooks

Webhooks (see [Notifications: Webhooks](Notifications-Webhooks#webhooks)) make NPMpro send requests to addresses an administrator chooses. They follow the rule above on every attempt, not only when you save, and add:

- **Administrators only.** Creating or editing a webhook and rotating its secret need a signed-in session, so an [API token](API-tokens-and-MCP#session-only-settings-and-actions) cannot point one at a server of its own. A token with the Administrator switch can list, read the deliveries, send a test, redeliver and delete (delete needs Allow delete).
- **Encrypted.** The URL and the signing secrets are encrypted in the database. The API shows only a short hint of the address (scheme, host and port, and the first 40 characters of the path, never a query) and whether a secret is set. The secret is shown once, when it is made. The URL, the secrets and the content of an event never reach the log, the audit log or an error text.
- **Signed.** Each webhook has its own secret, so a receiver can tell that a request comes from your instance (see [Verifying a request](Notifications-Webhooks#verifying-a-request)).
- **Size.** At most 20 KB is sent, and at most 2 KB of the answer is kept, with the address and the secrets removed.
- **Backups.** The URL and the secrets go into a backup only with secrets; without them a webhook is restored turned off, see [Backup and restore](Backup-and-restore#good-to-know).

## Password reset by mail

The reset is off by default. Turning it on lets anyone who controls a user's mailbox set that user's password, so the account is only as safe as the mailbox. Use a mailbox with two-factor sign-in, and keep the switch off on an instance whose mail reaches people you do not trust.

- **No account enumeration:** the request answers the same way for every address, and before NPMpro looks the address up, so an unknown address, a disabled user, an OIDC-only user and a real user cannot be told apart by the answer or by how long it takes.
- **Tokens, limits, sessions and the notice mail** are described in [Authentication](Authentication#password-reset-by-mail). Neither the clear token nor the link is logged, audited or kept after the mail is sent.
