# DNS: Challenge checks

Part of [DNS](DNS).

## Leftover challenge records

A certificate request with the DNS challenge adds a TXT record at `_acme-challenge.<name>` and removes it afterwards. A request that was cut off can leave it behind. **Clean up challenge records** in the row menu of a DNS credential (Certificates manage permission) lists those records and deletes the ones you tick. It works for Cloudflare, DigitalOcean, Hetzner Cloud, Gandi, OVH, deSEC and Porkbun (the Cleanup column of [DNS providers](DNS-providers)); for any other provider the entry is off.

What counts as a leftover:

- Only TXT records at `_acme-challenge` or a name below it, in the domains of this credential (at most 100 domains and 500 records in all: when the list is cut, delete these and open the window again). A domain the provider does not know as a zone (a name below a zone, for example) is named in a note with the provider's answer, and the other domains are listed.. Nothing else at the provider is listed or touched.
- A CNAME at `_acme-challenge` is a delegation you set up on purpose. It is not listed and never deleted; the window only says how many it left alone.

Each record shows its age and a state:

- **In use:** a certificate request or renewal of this instance is running. All records are **In use**, nothing can be ticked, and the delete is refused until the run ends: wait for the certificate request to end, then open the window again. The delete itself also waits for the certificate locks and is refused when it cannot take them, so a request cannot start beside it.
- **Recent:** changed less than 10 minutes ago. Another ACME client may still be using it.
- Records older than 1 hour with a known age are ticked in advance. Nothing else is: tick only what you know is a leftover.
- **Age unknown:** DigitalOcean, Hetzner Cloud, Gandi, OVH and Porkbun give no change time for a record. None of their records is ticked in advance, and another program may be using such a record.

After you tick records and press Delete, the window asks **Delete N records at the credential?** and nothing is deleted before you confirm. The records are sent in batches of 100. Each is read again first: a record that changed since the list was read is skipped (**Skipped: the record changed since the list was read**), one that is gone counts as **Already gone**, and one outside the credential's domains is skipped. If a certificate request or renewal starts while the records are deleted, the delete stops and the rest are skipped. The window lists again only when it opens and after a delete, so a ticked record keeps the values you saw; a record whose values changed loses its tick. The results list says **Deleted**, **Already gone**, **Skipped** or **Failed** for each record. The audit log keeps the names and the count, never the values (they are challenge tokens).

Gandi, deSEC and Hetzner Cloud hold all the TXT values of one name in one set, and the delete removes the whole set after it checked that it still holds the values the list showed. There is a small window between that check and the delete: a value another program adds to the same set in that moment is removed with it.

## CAA check

A CAA record at your domain says which certificate authorities may issue for it. The CAA check tells you before a request whether the CAA records of the names allow the CA that would issue the certificate. It only reads and **never blocks a request or a save**: it shows a note.

The note shows in the windows that request or re-issue an ACME certificate, and in the certificate window of a host, a moment after you stop typing names or change the CA. In the Certificates list a small warning icon after the names of an ACME certificate shows when a name is refused, limited or could not be checked, with a line per name in its tooltip. Custom certificates are not checked. List results are kept for 6 hours, or 5 minutes for a name that could not be checked (up to 25 certificates are refreshed each time the list loads, within 60 seconds), and a save, a re-issue or a renewal of a certificate forgets its result. A user who may view certificates sees the checks.

How a name is checked:

- NPMpro looks for CAA records at the name and, if there are none, at each parent name up to the top label, and uses the first set it finds (RFC 8659). A name under a wildcard starts at the name without `*.`. The climb goes up at most 16 levels: a climb that ends without finding a CAA set within 16 levels says the name could not be checked (**The name has more than 16 labels, so the lookup stopped before the top.**). An answer of no data or no such name moves up; any other failure (a timeout, a server failure) stops the climb and the name is **Unknown**.
- A wildcard name follows the `issuewild` records when there are any, otherwise `issue`.
- The CA's CAA identities come from the CA's own ACME directory. If the directory names none, Let's Encrypt uses `letsencrypt.org`, ZeroSSL uses `sectigo.com` and its related names (`trust-provider.com`, `usertrust.com`, `comodoca.com`, `comodo.com`, `entrust.net`, `affirmtrust.com`) and Google Trust Services uses `pki.goog`. A CA of your own that names none is **not checked** (the note says so).
- No CAA records anywhere, or records that set no `issue` property, allow every CA. A record that lists the CA allows it. Records that list other CAs only, or an empty `issue ";"`, refuse it (**The CAA records do not allow the CA**), and so does a record with the critical flag and a tag the check does not know.
- For Let's Encrypt the check also compares `validationmethods` with the challenge of the certificate (`dns-01` or `http-01`; a record that allows other methods only refuses) and shows `accounturi` as **The CAA records limit the account**: NPMpro does not compare the account. For the other CAs these two parameters are not compared: a record with them counts as allowing the CA, and no note is shown.
