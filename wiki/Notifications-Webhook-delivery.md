# Notifications: Webhook delivery

For anyone whose receiver misses events or whose webhook was turned off. Part of [Notifications](Notifications).

## Retries

A request succeeds when the receiver answers 2xx. Anything else is a failure and is tried again, up to 8 attempts in all: the first one at once, then after about 5 seconds, 5 minutes, 30 minutes, 2 hours, 5 hours, 10 hours and 24 hours, each with up to 10 % added at random. That is a bit over 41 hours in all. After the last attempt the delivery is marked failed.

- A request that gets no answer within 15 seconds counts as a failure. A connection error does too.
- A redirect (3xx) is a failure and is not followed.
- An answer with a `Retry-After` header (a number of seconds or an HTTP date) delays the next attempt at least that long, at most 24 hours. Any other value is ignored.
- **410 Gone** means the receiver is gone for good: the webhook is turned off at once, and its waiting deliveries are dropped.
- A webhook that keeps failing is turned off. NPMpro notes when the failures started (the first failure after a success), and the next failure that comes after 3 days without any success turns the webhook off. Time passing alone does not.
- A webhook that is turned off sends nothing and its waiting deliveries are dropped. It is shown with its reason (answered 410 Gone, failing for 3 days, restored without its URL). Turn it on in its window; that clears the reason and the failing period.
- When a receiver does not answer (a timeout, a connection error, a refused address) or answers 5xx, 408 or 429, the other waiting events of that webhook wait for the retry too, or until the `Retry-After` time. Any other error answer, such as 400, 404 or 422, counts for that one event only, and the others are still sent. One pass spends at most one minute on one webhook.
- A delivery fails at once, without a retry, when the stored address or secret cannot be opened, for example after the instance key changed. Save the webhook again with its URL, or rotate the secret, and see [Instance key](Instance-key).

When a webhook is turned off by 410 or by repeated failure, NPMpro raises the event `webhook.disabled` and mails the alert if you ticked it under [Mail alerts](Notifications-Mail#mail-alerts).

## Deliveries and redelivery

**Deliveries** on a webhook lists its newest first: the event, when it was made, the state (waiting, sending, delivered, failed, dropped), the number of attempts, the status code, the time it took, the error and the first 2 KB of the answer. The address and the secret are removed from the error and the answer. NPMpro keeps the newest 100 rows of a webhook for at most 30 days.

**Redeliver** sends a failed delivery again at once, with the same `webhook-id` (and a new `webhook-timestamp`). It is offered only for a failed delivery whose content is still kept, which is for 7 days after the failure, and only while the webhook is turned on. A delivered row keeps no content. The content is never shown in the list.

## Changing the secret

**Rotate secret** makes a new secret and shows it once. For the next 24 hours NPMpro signs every request with both, so the header holds two signatures (`v1,<new> v1,<old>`) and either secret verifies it. Switch your receiver to the new secret within that time, then the old one stops working. Rotating again within 24 hours keeps only the secret that was in use just before.

## Who can change webhooks

Creating a webhook, editing it and rotating its secret need a signed-in session, and an [API token](API-tokens-and-MCP#session-only-settings-and-actions) is refused. What an administrator's token may still do is in [Security: Feature notes](Security-Feature-notes#webhooks).
