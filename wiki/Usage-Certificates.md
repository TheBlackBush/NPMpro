# Usage: Certificates

For anyone who requests, uploads, renews or re-issues certificates. Part of [Usage](Usage).

## Certificates

Under Certificates you can request certificates from your ACME server (Let's Encrypt by default) or upload your own:

- **HTTP challenge:** the domain must point to NPMpro and port 80 must be reachable from the internet. The reachability check in the dialog tests this (it uses site24x7.com).
- **DNS challenge:** works without open ports and for wildcard certificates. Choose your DNS provider and a saved DNS credential. Credentials are saved once on the **DNS credentials** tab of the Certificates page (**Add DNS credential**) and reused by several certificates. Most providers have a form with one field per value; the others take the content of the provider's credentials file in **Credentials (INI)**. Secrets are never shown again: when you edit a credential, leave a secret empty to keep the saved value. A credential still used by certificates cannot be deleted or switched to another provider, and **Change DNS credential** on a certificate picks another one. Saved credentials are stored encrypted with the instance key, so keep that key with your backups, see [Instance key](Instance-key#the-instance-key).
- **Domains:** the **Domains** tab lists the DNS domains of your DNS credentials. See [DNS](DNS).
- **Custom certificates:** upload a certificate and key (keys protected with a passphrase are not supported). A custom certificate can be replaced later.

Certificates renew automatically; the renewal check interval, key type and size, ACME profile and OCSP options are in Settings, Certificates & TLS.

A certificate shows as **expiring soon** when less time is left than **Warn before expiry** (Settings, Certificates & TLS, 14 days by default). The window is never more than a third of the certificate's lifetime, so a short-lived certificate is not expiring soon from the day it is issued. An expired certificate is shown as expired.

## Certificate authorities

**Settings, Certificates & TLS, ACME account** shows the connection to the certificate authority (CA) for new certificates: Connected (with the date and email), Waiting (the CA could not be reached yet, it connects at the next certificate request), Failed (with the CA's message) or Not connected.

- **Change** (or **Connect**) opens a window where you choose the CA, the email and the EAB keys. A CA that cannot be reached can be saved anyway, and **Try again** retries. Certificates already issued stay with their old CA until they are re-issued.
- **Replace account** registers a new account at the same CA and moves its certificates to it, for a leaked key or a new EAB key. Keep the old account unless its key leaked, because it can still revoke what it issued. The window asks for a new EAB pair, because a CA accepts a pair only once.
- `ACME_SERVER`, `ACME_EMAIL`, `ACME_EAB_KID` and `ACME_EAB_HMAC_KEY` set the account and lock its fields.

**Other CAs** is a list under the main connection on the same card. **Add a CA** opens the same Connect window for a further CA. Each row shows that CA's status with its buttons (**Change**, **Try again**, **Replace account**) and **Remove**. **Remove** is refused while the instance or a certificate uses the CA. The account stays at the CA and its files stay on disk. A removed CA stays removed after a restart; adding it again uses the kept account. A runtime settings backup carries the list of removed CAs, and restoring a certificates backup that holds the CA's account brings the CA back. Only administrators add, change or remove CAs.

Each certificate is requested from the CA chosen in its window: the instance CA (marked "default") or another CA from **Other CAs**. A CA that is not connected yet is marked "Not connected yet" and connects at the request. The Certificates list shows the CA in the **CA** column, and renewals keep using the CA that issued the certificate.

**Re-issue** in a certificate's menu requests it again from another CA under the same name. If that fails, the current certificate stays. After a successful re-issue the old certificate is revoked at its old CA. Re-issuing to Let's Encrypt (staging) is the exception: that is a test CA whose certificates browsers do not trust, so the window warns and keeps the old certificate valid. Certbot refuses a re-issue to another CA with "staging" in its URL.

## Edit a certificate

**Edit** on an ACME certificate (the edit button of its row) changes its domain names. The certificate is requested again under the same entry, so it counts toward the CA's rate limits, and the hosts keep using it. **Save** stays disabled until the names change. If hosts use this certificate with names the new list does not cover, the window warns "Hosts use these names, but the new list does not cover them" and lists them. If the CA does not issue the certificate, the certificate and its names stay as they were and the CA's message is shown. **Edit** on a custom certificate replaces its files instead.
