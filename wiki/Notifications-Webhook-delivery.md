# Notifications: Webhook delivery

Part of [Notifications](Notifications).

## Retries

A request succeeds when the receiver answers 2xx. Anything else is a failure and is tried again, up to 8 attempts in all: the first one at once, then after about 5 seconds, 5 minutes, 30 minutes, 2 hours, 5 hours, 10 hours and 24 hours, each with up to 10 % added at random. That is a bit over 41 hours in all. This is NPMpro's own schedule, shorter than the example in the Standard Webhooks specification. After the last attempt the delivery is marked failed.

- A request that gets no answer within 15 seconds counts as a failure. A connection error does too.
- A redirect (3xx) is a failure and is not followed.
- An answer with a `Retry-After` header (a number of seconds or an HTTP date) delays the next attempt at least that long, at most 24 hours. Any other value is ignored.
- **410 Gone** means the receiver is gone for good: the webhook is turned off at once, and its waiting deliveries are dropped.
- A webhook that keeps failing is turned off. NPMpro notes when the failures started (the first failure after a success). The next failure that comes after 3 days without any success turns the webhook off. Plainly: a webhook whose last event failed days ago and has had no success since is turned off by the next failure, even a single one; it is not turned off by the passing of time alone.
- A webhook that is turned off sends nothing and its waiting deliveries are dropped. It is shown with its reason (answered 410 Gone, failing for 3 days, restored without its URL). Turn it on in its window; that clears the reason and the failing period.
- A receiver that is down costs one attempt per pass: when a request gets no answer (a timeout, a connection error, a refused address), or the answer is 5xx, 408 or 429, the webhook's other waiting events wait for that retry too (with a `Retry-After`, until that time). Any other error answer, such as 400, 404 or 422, counts for that one event only: the other events are still sent, and the refused one is retried on its own schedule. At the next try the events that were not tried yet go first. One pass spends at most one minute on one webhook, and a slower receiver gets the rest in the next pass.
- A delivery fails at once, without a retry, when the stored address or secret cannot be opened (for example after the encryption key changed). Save the webhook again with its URL, or rotate the secret.

When a webhook is turned off by 410 or by repeated failure, NPMpro raises the event `webhook.disabled` and mails the alert if you ticked it under [Mail alerts](Notifications-Mail#mail-alerts).

## Deliveries and redelivery

**Deliveries** on a webhook lists its newest first: the event, when it was made, the state (waiting, sending, delivered, failed, dropped), the number of attempts, the status code, the time it took, the error and the first 2 KB of the answer. The address and the secret are removed from the error and the answer, and so is the part of the path that the hint does not show. NPMpro keeps the newest 100 rows of a webhook for at most 30 days.

**Redeliver** sends a failed delivery again at once, with the same `webhook-id` (and a new `webhook-timestamp`). It is offered only for a failed delivery whose content is still kept, which is for 7 days after the failure, and only while the webhook is turned on. A delivered row keeps no content. The content is never shown in the list.

## Changing the secret

**Rotate secret** makes a new secret and shows it once. For the next 24 hours NPMpro signs every request with both, so the header holds two signatures (`v1,<new> v1,<old>`) and either secret verifies it. Switch your receiver to the new secret within that time, then the old one stops working. Rotating again within 24 hours keeps only the secret that was in use just before.

## Who can change webhooks

The card is for administrators. Creating a webhook, editing it and rotating its secret need a signed-in session, and an [API token](API-tokens-and-MCP#session-only-settings-and-actions) is refused. An administrator's token can list the webhooks, see their deliveries, send a test, redeliver and delete (delete needs the token's Allow delete switch). Restoring the Webhooks part of a backup needs a session too, see [Backup and restore](Backup-and-restore#good-to-know). See [Security](Security-Feature-notes#webhooks).
