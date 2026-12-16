# DNS providers

For anyone choosing a DNS provider or setting up its token. Part of [DNS](DNS).

Every provider here has a certbot plugin for the DNS challenge (a certificate, wildcards included) with a saved [DNS credential](DNS-Credentials). The 18 providers below also have a labelled credential form (secrets hidden) and some extra features. Next to each feature is the page that explains it.

| Provider and key | Credential form | Fetch domains | Test | Cleanup | Dynamic DNS | What the token needs |
|---|---|---|---|---|---|---|
| Cloudflare (`cloudflare`) | API token, or account email and Global API key | Yes | Yes | Yes | Yes | Zone Read to list zones, and Zone DNS Edit for certificates and records |
| DigitalOcean (`digitalocean`) | API token | Yes | Yes | Yes | Yes | `domain:read`, `domain:create`, `domain:update` and `domain:delete` |
| Hetzner Cloud (`hetzner-cloud`) | API token | Yes | Yes | Yes | Yes | A project API token with read and write access to its DNS zones |
| Gandi (`gandi`) | Personal access token | Yes | Yes | Yes | Yes | A personal access token with Manage domain technical configurations; only the domains of your own organization are listed |
| OVH (`ovh`) | Endpoint, application key and secret, consumer key | Yes | Yes | Yes | Yes | `GET /domain/zone`, and GET, POST, PUT and DELETE on `/domain/zone/*` (records and refresh) |
| deSEC (`desec`) | API token, API endpoint | Yes | Yes | Yes | Yes | A token that may read the domains, and read and change their RRsets |
| Porkbun (`porkbun`) | API key, secret API key | Yes | Yes | Yes | Yes | The key and secret, API access switched on for the domain, and the key's IP list allowing this instance |
| PowerDNS (`powerdns`) | API endpoint, API key, server ID, disable notify | Yes | Yes |  |  | The API key and the server's `api-allow-from`; an `http://` endpoint only for a LAN address, any other needs `https://` |
| Linode (`linode`) | API token, API version | Yes | Yes |  |  | A personal access token with read/write access to Domains (read-only lists zones only) |
| Vultr (`vultr`) | API key | Yes | Yes |  |  | The API key, whose access control must allow the address of this instance |
| bunny.net (`bunny`) | API key | Yes | Yes |  |  | The account API key |
| IONOS (`ionos`) | API key prefix, API key secret, API endpoint | Yes | Yes |  |  | A key of the IONOS DNS API (prefix and secret), on an account IONOS allows to use it |
| DuckDNS (`duckdns`) | Token |  |  |  | Yes | The token and the subdomain must belong to the same DuckDNS account |
| Namecheap (`namecheap`) | Username, API key |  |  |  | Preset | API access switched on for the account, with the address of this instance on its IP allow list; Dynamic DNS takes the domain's Dynamic DNS password (Advanced DNS tab) |
| Hetzner (`hetzner`) | API token |  |  |  |  | - |
| netcup (`netcup`) | Customer number, API key, API password |  |  |  |  | - |
| INWX (`inwx`) | API URL, username, password, two factor shared secret |  |  |  |  | - |
| RFC 2136 (`rfc2136`) | DNS server, port, TSIG key name, secret and algorithm |  |  |  |  | - |

- **Fetch domains:** **Load domains** in the credential window lists the provider's zones to tick ([Domains from the provider](DNS-Credentials#domains-from-the-provider)). For the others type the domains.
- **Test:** the **Test** button reads one page of the zone list and, where the provider can read records, one record, and says whether the key works ([Test a credential](DNS-Credentials#test-a-credential)).
- **Cleanup:** **Clean up challenge records** lists and deletes leftover `_acme-challenge` TXT records ([Leftover challenge records](DNS-Challenge-checks#leftover-challenge-records)).
- **Dynamic DNS:** NPMpro keeps an address record (A/AAAA) at the public IP, or, on Cloudflare, DigitalOcean, Hetzner Cloud and Gandi, an alias (CNAME) pointing at a name ([Dynamic DNS](DNS-Dynamic-DNS#records)). Wildcard records (`*.example.com`) work only on Cloudflare and DigitalOcean. Namecheap, No-IP and Dynu are presets with their own account details (no DNS credential), and Custom HTTP (administrators only) calls a URL you set; these keep an address record only.

The other 70 providers take the plugin's INI text as its documentation shows it, and have the DNS challenge only (Dynu also has its Dynamic DNS preset):

<details>
<summary>The 70 providers</summary>

ACME-DNS (`acmedns`), Active24 (`active24`), Akamai Edge DNS (`edgedns`), Aliyun (`aliyun`), All-Inkl (`kas`), ArvanCloud (`arvan`), Azure (`azure`), Baidu (`baidu`), Beget (`beget-dns`), cdmon (`cdmon`), ClouDNS (`cloudns`), Constellix (`constellix`), Core Networks (`corenetworks`), cPanel (`cpanel`), DDNSS (`ddnss`), DirectAdmin (`directadmin`), DNS Made Easy (`dnsmadeeasy`), DNSimple (`dnsimple`), DNSPod (`dnspod`), DomainOffensive (do.de) (`domainoffensive`), Domeneshop (`domeneshop`), DreamHost (`dreamhost-api`), Dynu (`dynu`), easyDNS (`easydns`), EuroDNS (`eurodns`), First Domains (`firstdomains`), FreeDNS (`freedns`), Gcore DNS (`gcore`), Glesys (`glesys`), GoDaddy (`godaddy-v3`), Google (`google`), hoster.by (`hosterby`), Hosting.nl (`hostingnl`), Hostinger.com (`hostinger`), Hover (`hover`), Hurricane Electric (`he`), Hurricane Electric - DDNS (`he-ddns`), Infomaniak (`infomaniak`), ip-projects (`ipp`), ISPConfig (`ispconfig`), Isset (`isset`), Joker (`joker`), LeaseWeb (`leaseweb`), Loopia (`loopia`), LuaDNS (`luadns`), LWS (`lws`), MC-HOST24 (`mchost24`), mijn.host (`mijnhost`), Name.com (`namecom`), Neostrada (`neostrada`, not tested with a real Neostrada account), nic.ru (`nicru`), Njalla (`njalla`), NS1 (`nsone`), Oracle Cloud Infrastructure DNS (`oci`), Plesk (`plesk`), RcodeZero (`rcode0`), reg.ru (`regru`), rockenstein AG (`rockenstein`), Scaleway (`scaleway`), Selectel api v2 (`selectelv2`), Simply (`simply`), Spaceship (`spaceship`), Strato (`strato`), Tencent Cloud (`tencentcloud`), Tencent Cloud EdgeOne (`edgeone`), Timeweb Cloud (`timeweb`), TransIP (`transip`), Websupport.sk (`websupport`), Wedos (`wedos`), ZoneEdit (`zoneedit`).

</details>

Good to know before you choose one of them:

- **Constellix, Core Networks and DNSPod:** their plugins declare an older certbot than NPMpro has, so NPMpro installs them without that limit. They are tested against a copy of the provider's API, not with a real account.
- **DreamHost:** needs an API key of the new DreamHost API with the scopes `dns:read` and `dns:write`; a key of the old API does not work. DreamHost applies a change within minutes, so a request usually takes about 5 minutes and can take up to 50. Not tested with a real account.
- **GoDaddy:** needs a personal access token with the scopes `domains.domain:read` and `domains.dns:update`. A token expires after a year at most, and renewals fail from then on: put a new one into the credential before. The new entry has no Load domains and Test. Not tested with a real account.
- **Hetzner** (`hetzner`): needs a token from the Hetzner Console. A token of the old DNS Console (closed in May 2026) does not work.
- **Hover and Hosting.nl:** a bug in both plugins makes a request for a name such as `app.example.com` fail. Request `example.com` or the wildcard `*.example.com` instead, they work.
- **Oracle Cloud Infrastructure DNS:** the plugin is young (its author calls it alpha), and NPMpro downloads Oracle's SDK for it, about 480 MB on disk.
- **Strato, Hover, Hurricane Electric and FreeDNS:** the plugins sign in to the provider's website like a browser, so a change of the website can break them.

**Deprecated** plugins are kept for the certificates and credentials that already use them and are not offered for new ones:

- **Beget (old plugin)** (`beget`): use Beget (`beget-dns`).
- **GoDaddy (old plugin)** (`godaddy`): signs in with an API key and secret, which GoDaddy ends for domains during 2026. Use GoDaddy (`godaddy-v3`). Until then Load domains and Test work for a saved credential.

CloudXNS, Google Domains and the old DreamHost plugin were removed: see [Upgrade notes](Upgrade-notes#data-and-operations).
