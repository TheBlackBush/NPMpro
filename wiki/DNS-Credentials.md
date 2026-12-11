# DNS: Credentials

Part of [DNS](DNS).

## Domains from the provider

In the DNS credential window, **Load domains** (beside the Domains label) asks the provider once for its zones, with the values in the window, also before the credential is saved; nothing is stored until Save. The zones show in the field's list with a box each: tick the ones this credential manages, untick to remove; a domain on another of your credentials shows which one and cannot be ticked. Typing still adds a domain the provider does not list. At most 100 domains are shown; type part of a name to find others. Text typed to find a domain is only a filter: a tick clears it, and it is not saved as a name unless Enter adds it. One save adds at most 100 domains the credential does not have yet; save, then add the rest (the domains it already has do not count, so a credential may hold more). A failed list is a note under the field and never blocks typing or Save.

The providers that list their zones are Cloudflare, DigitalOcean, Hetzner Cloud, Gandi, OVH, PowerDNS, Linode, Vultr, deSEC, bunny.net, Porkbun, IONOS and GoDaddy. The token needs the right to list zones: Cloudflare Zone Read, DigitalOcean `domain:read`, Hetzner Cloud a project API token with read access to its DNS zones, Gandi a personal access token that can see your domains (only the domains of your own organization are listed), OVH a right on `GET /domain/zone`, PowerDNS the API key (an `http://` endpoint is accepted only for a LAN address, any other needs `https://`), Linode a personal access token with read access to Domains, Vultr the API key (its access control must allow the address of this instance), deSEC a token that may read the domains, bunny.net the account API key, Porkbun the API key and secret (the key's IP list must allow this instance), IONOS a key of the IONOS DNS API (prefix and secret), GoDaddy the API key and secret of an account GoDaddy allows to use its domains API. A fetch never removes a domain. Zones the credential cannot change are left out: secondary zones (Linode, IONOS) and Porkbun domains with API access turned off or not hosted at Porkbun. At most 1000 zones are listed. A domain already on this credential is ticked, and one on another of your credentials shows which one and cannot be picked.

## Test a credential

**Test** sits under the provider's fields in the credential window, for a new credential and when editing, and in the credential's row menu. It reads once with the values in the window (a secret left empty means the saved one) and stores nothing; the result says **not saved yet** for values that are not saved. It needs the Certificates manage permission. A provider that cannot list its zones (see [DNS providers](DNS-providers)) has nothing to test with, and the button is off.

A test only reads. It asks the provider for one page of the zone list and, when a domain of the credential is a zone on that page and the provider can read records (Cloudflare, DigitalOcean, Hetzner Cloud, Gandi, deSEC and Porkbun), for the A record at the apex of the first such domain. A domain below a zone, or one the page does not show, is not read. Nothing is stored and nothing is written at the provider, and a test leaves no audit log entry.

The answer is one of:

- **Works: 3 domains readable. The write right cannot be tested without a change.** The key reads zones (the number is what the provider's first page of the zone list held); whether it may also change records is shown only when a certificate request or a dynamic DNS update writes.
- **The provider refused the key.** The provider answered "unauthorized": the key is wrong, expired or revoked.
- **The key works but lacks a right:** followed by the right the credential needs, as in [Domains from the provider](DNS#domains-from-the-provider).
- **The provider refused the key or a right is missing.** The provider refused, and cannot say which of the two it is. Check the rights listed in [Domains from the provider](DNS#domains-from-the-provider) and any IP allow list of the key (Porkbun, Vultr), then test again.
- **The provider answered with an error.** The provider's own message is shown below.
- **The provider did not answer.** A timeout or a network failure.
- **NPMpro does not send requests to this address.** The endpoint is refused by the outbound check (see [Security](Security#dns-provider-apis)).

How a refusal reads depends on the provider. OVH always shows the general **The provider refused the key or a right is missing.** DigitalOcean, Hetzner Cloud, Linode and Porkbun tell a missing right (a 403 answer) from a wrong key. Gandi, bunny.net, deSEC, GoDaddy, IONOS, PowerDNS and Vultr show **The provider refused the key.** only for a 401 answer and the general refusal for a 403; a wrong Gandi token answers 403, so for Gandi it reads as the general refusal. Cloudflare refuses a zone call the same way for both, so after a refusal NPMpro makes a second read-only call (the token check of Cloudflare): a token Cloudflare does not know shows **The provider refused the key.**, any other refusal (an account-owned token, for example) stays the general one.

## Merge credentials

Two saved credentials can hold the same key, for example when the same key was saved twice. The list row of such a credential shows **Holds the same key as** and the name of the other one. The row menu of the credential to remove has **Merge into...**: pick the credential to keep. Both credentials must have the same provider and the same owner. A credential cannot be merged into itself, and a merge is refused when the target's stored values cannot be read. Only users who manage DNS credentials see **Merge into...**.

A merge moves the certificates, the Dynamic DNS records and the domains of the source to the target. A domain name the target already holds is dropped, and the summary says how many are dropped. The source is deleted. The target keeps its own values, so the certificates moved from the source use the target's values. When the two credentials may hold different values, the window warns before you merge. A merge waits for a renew, re-issue or edit of a moved certificate that is running, and for a running Dynamic DNS update of a moved record. When one of the two credentials changes while the merge waits (its provider, or a certificate or Dynamic DNS record added to the source), the merge is refused, nothing moves, and you can try again.
