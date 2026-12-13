# Notifications: Webhooks

Part of [Notifications](Notifications).

## Webhooks

A webhook is an address of your own that NPMpro calls with a signed HTTP request when something happens: a certificate was renewed, a host was created, a backup failed. Use it to copy a renewed certificate to another machine, to post to a chat or to start a script. You add webhooks under Settings, Notifications, in the card **Webhooks**. The requests follow the [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md) signature scheme, so any of its libraries verifies them.

Only administrators see the card. Creating and editing a webhook, and rotating its secret, need a signed-in session; see [Who can change webhooks](Notifications-Webhook-delivery#who-can-change-webhooks).

### Adding a webhook

- **Name**: a name that is not used by another webhook (upper and lower case do not count).
- **URL**: where the requests go. `https://` to any public host. `http://` only to an address on your private LAN (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`), because plain HTTP over the internet would show the event to everyone on the way. No user name or password in the URL (the signature is the credential), at most 2048 characters. Redirects are never followed: an answer 3xx counts as a failure, so enter the final address.
- **Events**: tick the events to send, or **All events**, which also covers the events that later versions add. The `.resolved` recovery of a problem event is its own entry, so a webhook can choose to get only the problems.
- **Verify TLS**: on by default. Turn it off only for a receiver with a self-signed certificate on your own network.
- **Enabled**.

The URL is checked when you save it (see [Security](Security-Feature-notes#webhooks)), and again before every request. After saving, the **signing secret** is shown once, with a copy button. It starts with `whsec_`. NPMpro keeps it encrypted and cannot show it again: store it where your receiver reads it. If you lose it, rotate it.

**Send test** sends an event of the type `notification.test` at once and shows the status code and how long it took, or the error. A test is not queued and not retried, it is not recorded in the deliveries, and it does not touch the webhook's state (it can neither turn a webhook off nor count as a failure or a success). At most 5 tests per minute from one IP address, one at a time per webhook. It works also for a webhook that is turned off. **All events** never includes `notification.test`: only the button sends it.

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

#### Events

Problem events are sent when a problem starts, and each has a `.resolved` event with the same data when the problem is over. They are the events of [Monitoring](Monitoring#events).

| Event | Data |
|---|---|
| `certificate.expiring`, `certificate.renewal_failed` (and `.resolved`) | `id`, `nice_name`, `domain_names`, `provider`, `expires_on`; `state` and `days_left` for `expiring`; `error` for `renewal_failed` |
| `host.config_error` (and `.resolved`) | `type` (`proxy`, `redirection`, `dead` or `stream`), `id`, `domain_names` (a stream has `incoming_port` instead), `enabled`, `error` |
| `backup.failed` (and `.resolved`) | `schedule` (`id`, `name`), `error` |
| `geoip.failed` (and `.resolved`) | `reason` (`download`: the databases could not be downloaded; `missing`: access lists have country rules but there is no usable country database, so every visitor passes; `nginx`: the database is there but nginx refused it), `error` |
| `crowdsec.unreachable` (and `.resolved`) | `error` |
| `ddns.record_failed`, `ddns.record_stopped` (and `.resolved`) | `record` (`id`, `name`, `provider`), `error` |

Action events happen once, when something was done:

| Event | Data |
|---|---|
| `host.created`, `host.updated`, `host.deleted`, `host.enabled`, `host.disabled` | `type`, `id`, `domain_names` (a stream has `incoming_port`), `enabled`, `user` (`id`, `name`) |
| `certificate.issued`, `certificate.renewed`, `certificate.deleted` | `id`, `nice_name`, `domain_names`, `provider`, `expires_on` |
| `backup.succeeded` | `schedule` (`id`, `name`), `file`, `size` |
| `backup.restored` | `types` |
| `database.moved`, `database.move_failed` | `from`, `to`, `error` |
| `webhook.disabled` | `webhook` (`id`, `name`), `reason` (`gone` or `failing`) |
| `notification.test` | `version` (only sent by **Send test**) |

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

Python (`pip install standardwebhooks`), here with Flask:

```python
import os
from flask import Flask, request
from standardwebhooks import Webhook
from standardwebhooks.webhooks import WebhookVerificationError

wh = Webhook(os.environ["WEBHOOK_SECRET"])  # the whsec_ text, as shown once
app = Flask(__name__)

@app.post("/hook")
def hook():
    try:
        event = wh.verify(request.get_data(), dict(request.headers))
    except WebhookVerificationError:
        return "", 400
    # event["type"], event["timestamp"], event["data"]; remember request.headers["webhook-id"]
    return "", 204
```

To check without a library: the signature is `base64(HMAC-SHA256(key, id + "." + timestamp + "." + body))`, where `key` is the bytes you get by decoding the base64 part after `whsec_`, and the header holds `v1,` and that value. With the secret `whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw`, the id `msg_p5jXN8AQM9LWM0D4loKWxJek`, the timestamp `1614265330` and the body `{"test": 2432232314}`, the signature is `v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=` (a test vector of the libraries).

### Copy a renewed certificate

To keep a certificate on another machine up to date, make a webhook for `certificate.renewed`, and let the receiver fetch the files with an [API token](API-tokens-and-MCP). The token needs view permission on certificates. The event holds the certificate `id`:

```sh
curl -H "Authorization: Bearer npmpro_..." -o cert.zip \
  https://npm.example.com:81/api/nginx/certificates/<id>/download
unzip -o cert.zip fullchain.pem privkey.pem
```

The zip holds `fullchain.pem` and `privkey.pem` and every download is written to the audit log. The event itself never holds a key or a certificate.
