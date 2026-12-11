# DNS: Challenge checks

For administrators whose certificate requests use the DNS challenge: how to remove leftover challenge records, and how the CAA check warns before a CA is refused. Part of [DNS](DNS).

## Leftover challenge records

A certificate request with the DNS challenge adds a TXT record at `_acme-challenge.<name>` and removes it afterwards. A request that was cut off can leave it behind. **Clean up challenge records** in the row menu of a DNS credential lists those records and deletes the ones you tick. It is on for the providers marked in the Cleanup column of [DNS providers](DNS-providers); for any other provider the entry is off.

What counts as a leftover:

- Only TXT records at `_acme-challenge` or a name below it, in the domains of this credential. Nothing else at the provider is listed or touched. At most 100 domains and 500 records are listed: when the list is cut, delete these and open the window again.
- A domain the provider does not know as a zone (a name below a zone, for example) is named in a note with the provider's answer.
- A CNAME at `_acme-challenge` is a delegation you set up on purpose. It is not listed and never deleted. The window only says how many it left alone.

Each record shows its age and a state:

- **In use:** a certificate request or renewal of this instance is running. Every record is **In use**, nothing can be ticked and the delete is refused. Wait for the request, then open the window again.
- **Recent:** changed less than 10 minutes ago. Another ACME client may still be using it.
- **Age unknown:** DigitalOcean, Hetzner Cloud, Gandi, OVH and Porkbun give no change time for a record, so none of theirs is ticked in advance and another program may be using it.

Records older than 1 hour with a known age are ticked in advance. Nothing else is, so tick only what you know is a leftover.

When you press Delete, the window asks **Delete N records at the credential?** and nothing is deleted before you confirm. Then each record gets one result:

| Result | Meaning |
|---|---|
| **Deleted** | The record is removed. |
| **Already gone** | It was removed since the list was read. |
| **Skipped** | The record changed since the list was read, or lies outside the credential's domains, or a certificate request started and the delete stopped. List again and decide. |
| **Failed** | The provider refused. Its message is shown. |

The audit log keeps the names and the count, never the values (they are challenge tokens). Gandi, deSEC and Hetzner Cloud keep all TXT values of one name in one set, and the delete removes the whole set after it checked that the set still holds the values the list showed.

## CAA check

A CAA record says which certificate authorities may issue for a domain. The CAA check reads the records of the names before a request and tells you whether they allow the CA that would issue the certificate. It only reads and **never blocks a request or a save**: it shows a note.

- The note shows in the windows that request or re-issue an ACME certificate, and in the certificate window of a host, a moment after you change names or the CA.
- In the Certificates list a small warning icon after the names of an ACME certificate shows when a name is refused, limited or could not be checked, with a line per name in its tooltip.
- Custom certificates are not checked. Results are kept for a few hours, shorter for a name that could not be checked,; a save, re-issue or renewal clears the result.

How a name is checked:

- NPMpro looks for CAA records at the name and, when there are none, at each parent name up to the top label, and uses the first set it finds (RFC 8659). A name under a wildcard starts at the name without `*.`. A failed lookup (a timeout, a server failure) makes the name **Unknown**.
- A wildcard name follows the `issuewild` records when there are any, otherwise `issue`.
- The CA's CAA identities come from the CA's own ACME directory. When the directory names none, NPMpro knows Let's Encrypt (`letsencrypt.org`), ZeroSSL (`sectigo.com` and related names) and Google Trust Services (`pki.goog`). Any other CA that names none is **not checked**, and the note says so.
- No CAA records anywhere, or records without an `issue` property, allow every CA. A record that lists the CA allows it. Records that list only other CAs, an empty `issue ";"`, or a critical flag with a tag the check does not know refuse it (**The CAA records do not allow the CA**).
- For Let's Encrypt the check also compares `validationmethods` with the challenge of the certificate (`dns-01` or `http-01`) and shows a restriction by `accounturi` as **The CAA records limit the account**. For the other CAs these two parameters are not compared.

## Permissions

| Action | Needs |
|---|---|
| See the CAA check in windows and in the Certificates list | Certificates view |
| Open and use **Clean up challenge records** | Certificates manage |

A user limited to their own items reaches only the credentials, and so the records, of their own.
