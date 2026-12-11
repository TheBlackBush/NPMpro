# DNS

Certificates & DNS holds your DNS credentials, the domains each credential manages, the DNS checks of your hosts and the dynamic DNS records. Which providers support which feature: [DNS providers](DNS-providers).

| I want to... | Page |
|---|---|
| Save a DNS credential, load or test its domains, or merge two credentials | [DNS: Credentials](DNS-Credentials) |
| Find out why a certificate request by DNS challenge fails, or clean up leftover challenge records | [DNS: Challenge checks](DNS-Challenge-checks) |
| See whether a host name reaches this server | [DNS: Host check](DNS-Host-check) |
| Let NPMpro create the DNS record of a host | [DNS: Host records](DNS-Host-records) |
| Keep a changing public IP in DNS | [DNS: Dynamic DNS](DNS-Dynamic-DNS) |
| See what a provider supports | [DNS providers](DNS-providers) |
| Set the DNS servers nginx uses for upstream names | [DNS resolver](Configuration-Settings-table#dns-resolver) |

## Domains

A domain is a DNS zone a credential manages, such as `example.com`. It covers itself and every name below it (`www.example.com`, `*.example.com`).

- Add domains in the DNS credential window (the Domains field, with **Load domains** for providers that list their zones), or from the Domains tab: **Add domains** asks which credential and opens its window.
- A domain is stored in lower case. An internationalized name is stored as punycode (`bücher.de` becomes `xn--bcher-kva.de`). A wildcard or a single label is refused.
- One owner keeps a domain on one credential only: a second credential of the same owner refuses it. Two users may each list the same domain on their own credentials.
- Domains are input help. Hosts and certificates keep plain names, and deleting a domain changes neither.
- A user limited to their own items sees only the domains of their own credentials.

## Suggestions while you type

Every Domain Names field (hosts, certificates, the certificate of a stream) suggests names as you type. Text without a dot is offered in front of each of your domains (`app` becomes `app.example.com`). Text with a dot is completed against your domains and against the names your hosts and certificates already use. Wildcards such as `*.example.com` are offered only where the field takes them: a host without a new certificate, or a certificate over the DNS challenge. You can always type any other name; Enter adds what you typed.

## DNS challenge

When you request a certificate with the DNS challenge, NPMpro picks the provider and credential whose domain covers all the names and says so under the credential field. Choose another one at any time. If it does not cover every name, a note says which names it has no domain for. Names that need different credentials, or a domain two users both listed, are shown instead of being guessed. The suggestion only fills the form: the request uses the credential you see.

## Permissions

Everything on this page uses the Certificates permission: view to read, manage to change. The other DNS pages end with what their own actions need.

| Action | Needs |
|---|---|
| See the Domains tab, credentials and their domains | Certificates view |
| Add, edit, test, merge or delete a credential or its domains | Certificates manage |
| See only your own credentials, domains and records | The user is limited to their own items |
