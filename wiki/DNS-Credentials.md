# DNS: Credentials

For administrators who save the provider keys NPMpro uses for the DNS challenge and for dynamic DNS. Part of [DNS](DNS).

## Write the credential lines

Write each value as `name = value`. A save refuses new text with a line that has no name, and gives the line number.

Empty lines, comments that start with `#` (not `;`), `[section]` lines and values in triple quotes are accepted. A JSON credential, such as a Google service account, and the credentials of Spaceship and Oracle Cloud, which use another format, are not checked this way. Saved text that you do not change stays.

## Domains from the provider

In the DNS credential window, **Load domains** (beside the Domains label) asks the provider once for its zones. It uses the values in the window, also before the credential is saved, and stores nothing until you press Save.

- The zones show in the field's list with a box each. Tick the ones this credential manages and untick to remove. A domain on another of your credentials shows which one and cannot be ticked.
- Typing still adds a domain the provider does not list. Text typed to find a domain is only a filter: a tick clears it, and it is saved as a name only when you press Enter.
- At most 100 domains are shown, and at most 1000 zones are read. Type part of a name to find others.
- One save adds at most 100 domains the credential does not have yet. Save, then add the rest.
- A failed list is a note under the field. It never blocks typing or Save, and a fetch never removes a domain.

Which providers list their zones is in the Fetch domains column of [DNS providers](DNS-providers), and which right the token needs in its What the token needs column. Zones the credential cannot change are left out: secondary zones (Linode, IONOS) and Porkbun domains with API access turned off or not hosted at Porkbun.

## Test a credential

**Test** sits under the provider's fields in the credential window (for a new credential and when editing) and in the credential's row menu. It reads with the values in the window, and a secret left empty means the saved one. A provider that cannot list its zones (see [DNS providers](DNS-providers)) has nothing to test with, and the button is off.

A test only reads: nothing is stored, nothing is written at the provider, and the audit log gets no entry. It asks for one page of the zone list. When a domain of the credential is a zone on that page and the provider can read records (Cloudflare, DigitalOcean, Hetzner Cloud, Gandi, deSEC and Porkbun), it also reads the A record at the apex of the first such domain. A domain below a zone, or one the page does not show, is not read. The result says **not saved yet** for values that are not saved.

| Message | Meaning | What to do |
|---|---|---|
| **Works: 3 domains readable. The write right cannot be tested without a change.** | The key reads zones (the number is what the first page of the zone list held). | Nothing. Whether it may also change records shows only when a certificate request or a dynamic DNS update writes. |
| **The provider refused the key.** | The provider answered "unauthorized": the key is wrong, expired or revoked. | Check or replace the key. |
| **The key works but lacks a right:** and the right | The key is valid but misses the named right. | Add that right to the token, then test again. |
| **The provider refused the key or a right is missing.** | The provider refused and cannot say which of the two it is. | Check the rights in [DNS providers](DNS-providers) and any IP allow list of the key (Porkbun, Vultr), then test again. |
| **The provider answered with an error.** | The provider's own message is shown below. | Read that message. |
| **The provider did not answer.** | A timeout or a network failure. | Check the network and the endpoint, then test again. |
| **NPMpro does not send requests to this address.** | The outbound check refuses the endpoint (see [Security](Security-Feature-notes#outbound-connections-you-set)). | Use an address the check allows. |

How a refusal reads depends on the provider, and some cannot tell a wrong key from a missing right: OVH always shows the general refusal, and so does a wrong Gandi token.

## Merge credentials

Two saved credentials can hold the same key, for example when the same key was saved twice. The list row of such a credential shows **Holds the same key as** and the name of the other one. To merge, open the row menu of the credential to remove, choose **Merge into...** and pick the credential to keep.

- Both credentials need the same provider and the same owner. A credential cannot be merged into itself, and a merge is refused when the target's stored values cannot be read.
- The certificates, the Dynamic DNS records and the domains of the source move to the target, and the source is deleted. A domain name the target already holds is dropped, and the summary says how many.
- The target keeps its own values, so the moved certificates use them. When the two credentials may hold different values, the window warns before you merge.
- A merge waits for a running renew, re-issue or edit of a moved certificate and for a running Dynamic DNS update of a moved record. It is refused, with nothing moved, when one of the credentials changes meanwhile. Try again.

## Permissions

| Action | Needs |
|---|---|
| See credentials and their domains | Certificates view |
| Save, edit, delete, test or merge a credential, Load domains | Certificates manage |

A user limited to their own items sees and uses only their own credentials.
