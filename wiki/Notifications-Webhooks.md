# Notifications: Webhooks

For administrators and developers who want NPMpro to call their own server. Part of [Notifications](Notifications).

## Webhooks

A webhook is an address of your own that NPMpro calls with a signed HTTP request when something happens: a certificate was renewed, a host was created, a backup failed. Use it to copy a renewed certificate to another machine, to post to a chat or to start a script. You add webhooks under Settings, Notifications, in the card **Webhooks**. The requests follow the [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md) signature scheme, so any of its libraries verifies them.

Only administrators see the card. Creating and editing a webhook, and rotating its secret, need a signed-in session; see [Who can change webhooks](Notifications-Webhook-delivery#who-can-change-webhooks).

### Adding a webhook

- **Name**: a name that is not used by another webhook (upper and lower case do not count).
- **URL**: where the requests go. `https://` to any public host. `http://` only to an address on your private LAN (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`), because plain HTTP over the internet would show the event to everyone on the way. No user name or password in the URL (the signature is the credential), at most 2048 characters. Redirects are never followed: an answer 3xx counts as a failure, so enter the final address.
- **Events**: tick the events to send, or **All events**, which also covers any event added later. The `.resolved` recovery of a problem event is its own entry, so a webhook can choose to get only the problems.
- **Verify TLS**: on by default. Turn it off only for a receiver with a self-signed certificate on your own network.
- **Enabled**.

The URL is checked when you save it (see [Security: Feature notes](Security-Feature-notes#webhooks)), and again before every request. After saving, the **signing secret** is shown once, with a copy button. It starts with `whsec_`. NPMpro keeps it encrypted and cannot show it again: store it where your receiver reads it. If you lose it, rotate it.

**Send test** sends a `notification.test` event at once and shows the status code and how long it took, or the error. It is not retried, not recorded in the deliveries and does not change the state of the webhook. At most 5 tests per minute from one IP address. It works for a turned-off webhook too. **All events** never includes `notification.test`.

### What is sent

A request is a `POST` with a JSON body of at most 20 KB:

```json
{
  "type": "certificate.renewed",
  "timestamp": "2026-11-27T04:00:12.345Z",
  "data": { "id": 12, "nice_name": "example.com", "domain_names": ["example.com"], "provider": "letsencrypt", "expires_on": "2027-02-25T04:00:10.000Z" }
}
```

- `type`: the event, with dots (below).
- `timestamp`: when the event happened (ISO 8601, UTC), not when it was delivered.
- `data`: the fields of the event. A field without a value is left out. Texts are cut to 300 characters, and any secret in an error text is replaced by `***`.
- When an event is larger than 20 KB, its longest list is cut until it fits and `data.truncated` is `true`.

The request has five headers:

| Header | Content |
|---|---|
| `content-type` | `application/json` |
| `user-agent` | `NPMpro-Webhooks/<version>` |
| `webhook-id` | The id of the message, for example `msg_k3j5vq2x7bnw4ztd6hy2mfa7ce`. The same on every retry and redelivery of the event. Use it as the idempotency key. |
| `webhook-timestamp` | When this attempt was made, in whole seconds since 1970. New on every retry. |
| `webhook-signature` | `v1,` and the base64 HMAC-SHA256 signature. While a rotated secret is still valid, there are two, separated by a space. |

### Events

These are all the events NPMpro sends. The `type` of a request is the event name. Two groups of fields come back in several events:

- **Certificate fields:** `id`, `nice_name`, `domain_names`, `provider`, `expires_on`.
- **Host fields:** `type` (`proxy`, `redirection`, `dead` or `stream`), `id`, `domain_names` (a stream has `incoming_port` instead), `enabled`.

State events describe a problem that lasts. Each is sent when the problem starts or changes, with the same data again in a `.resolved` event once it is over. While the problem stays, the event is repeated as a reminder (**Remind every**, see [Mail alerts](Notifications-Mail#mail-alerts)). Beyond that:

- A restart repeats nothing, and an object that is healthy the first time NPMpro sees it sends nothing.
- Disabling a host, a dynamic DNS record or a backup schedule ends its problems without a `.resolved` event or reminders. Enabling it checks it afresh.
- A restore that replaces hosts, certificates, dynamic DNS records or backup schedules checks their states again.

| Event (and `.resolved`) | Meaning | Data |
|---|---|---|
| `certificate.expiring` | A certificate is inside its warning window (`CERT_WARNING_DAYS`, see [Configuration](Configuration)) or has expired. | Certificate fields, `state`, `days_left` |
| `certificate.renewal_failed` | A renewal run ended with an error for a due certificate, or a due certificate expired. certbot gives one error for the whole run, so every certificate of the run shows that text. | Certificate fields, `error` |
| `host.config_error` | The nginx config of a host fails the nginx test. | Host fields, `error` |
| `backup.failed` | A backup failed. A scheduled run that was skipped counts as failed. | `schedule` (`id`, `name`), `error` |
| `geoip.failed` | The GeoIP databases are not usable. `reason` is `download` (they could not be downloaded), `missing` (access lists have country rules but there is no usable country database, so every visitor passes) or `nginx` (the database is there but nginx refused it). | `reason`, `error` |
| `crowdsec.unreachable` | The CrowdSec LAPI has been unreachable for 5 minutes. | `error` |
| `ddns.record_failed` | A dynamic DNS record could not be updated. | `record` (`id`, `name`, `provider`), `error` |
| `ddns.record_stopped` | The provider stopped a dynamic DNS record. NPMpro does not try it again until you act. | `record`, `error` |

Action events happen once, when something was done. They go to webhooks only and are never mailed, except `webhook.disabled`, which is a problem alert you can tick under [Mail alerts](Notifications-Mail#mail-alerts).

| Event | Meaning | Data |
|---|---|---|
| `host.created`, `host.updated`, `host.deleted`, `host.enabled`, `host.disabled` | A host was changed. | Host fields, `user` (`id`, `name`) |
| `certificate.issued`, `certificate.renewed`, `certificate.deleted` | A certificate was issued, renewed or deleted. | Certificate fields |
| `backup.succeeded` | A scheduled backup finished. | `schedule` (`id`, `name`), `file`, `size` |
| `backup.restored` | A backup was restored. | `types` |
| `database.moved`, `database.move_failed` | The database was moved. It is reported at the first start on the new database. | `from`, `to`, `error` |
| `webhook.disabled` | NPMpro turned a webhook off (see [Retries](Notifications-Webhook-delivery#retries)). | `webhook` (`id`, `name`), `reason` (`gone` or `failing`) |
| `notification.test` | Sent only by **Send test**. | `version` |

### Verifying a request

Always verify the signature before you act on a request, and verify the raw body, the exact bytes NPMpro sent: a body that was parsed and written again no longer matches. Libraries for many languages are listed at [standard-webhooks](https://github.com/standard-webhooks/standard-webhooks). Rules to follow in your receiver:

- Use the `webhook-id` as the idempotency key: a retry or a redelivery has the same id, so a receiver that saw it already answers 2xx and does nothing.
- Allow 5 minutes of clock difference. That is the default of the libraries, not a rule of the specification, so a receiver whose clock is off by more refuses every request.
- Answer with a 2xx status as soon as the request is stored, and do the work afterwards. NPMpro waits at most 15 seconds.
- Do not rely on the order. Events can arrive out of order (a retry of an older event can come after a newer one), so use the `timestamp` of the event when order matters.

Node.js (`npm install standardwebhooks`), here with Express. The route reads the body as it is:

```js
import express from "express";
import { Webhook } from "standardwebhooks";

const wh = new Webhook(process.env.WEBHOOK_SECRET); // the whsec_ text, as shown once
const app = express();

app.post("/hook", express.raw({ type: "application/json" }), (req, res) => {
	let event;
	try {
		event = wh.verify(req.body.toString("utf8"), req.headers);
	} catch {
		return res.sendStatus(400);
	}
	// event.type, event.timestamp, event.data; remember req.headers["webhook-id"] against repeats
	res.sendStatus(204);
});

app.listen(8080);
```

To check without a library: the signature is `base64(HMAC-SHA256(key, id + "." + timestamp + "." + body))`, where `key` is the bytes you get by decoding the base64 part after `whsec_`, and the header holds `v1,` and that value.

### Copy a renewed certificate

To keep a certificate on another machine up to date, make a webhook for `certificate.renewed`, and let the receiver fetch the files with an [API token](API-tokens-and-MCP). The token needs view permission on certificates. The event holds the certificate `id`, never a key:

```sh
curl -H "Authorization: Bearer npmpro_..." -o cert.zip \
  https://npm.example.com:81/api/nginx/certificates/<id>/download
unzip -o cert.zip fullchain.pem privkey.pem
```

The zip holds `fullchain.pem` and `privkey.pem` and every download is written to the audit log.
