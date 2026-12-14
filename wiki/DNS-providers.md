# DNS providers

For anyone choosing a DNS provider or setting up its token. Part of [DNS](DNS).

Every provider here has a certbot plugin for the DNS challenge (a certificate, wildcards included) with a saved [DNS credential](DNS-Credentials). The 19 providers below also have a labelled credential form (secrets hidden) and some extra features. Next to each feature is the page that explains it.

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
| GoDaddy (`godaddy`) | API key, API secret | Yes | Yes |  |  | The key and secret of an account GoDaddy allows to use its domains API |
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

The other 65 providers take the plugin's INI text as its documentation shows it, and have the DNS challenge only (Dynu also has its Dynamic DNS preset):

<details>
<summary>The 65 providers</summary>

ACME-DNS (`acmedns`), Active24 (`active24`), Akamai Edge DNS (`edgedns`), Aliyun (`aliyun`), All-Inkl (`kas`), ArvanCloud (`arvan`), Azure (`azure`), Baidu (`baidu`), Beget (`beget-dns`), cdmon (`cdmon`), ClouDNS (`cloudns`), cPanel (`cpanel`), DDNSS (`ddnss`), DirectAdmin (`directadmin`), DNS Made Easy (`dnsmadeeasy`), DNSimple (`dnsimple`), DomainOffensive (do.de) (`domainoffensive`), Domeneshop (`domeneshop`), Dreamhost (`dreamhost`), Dynu (`dynu`), easyDNS (`easydns`), EuroDNS (`eurodns`), First Domains (`firstdomains`), FreeDNS (`freedns`), Gcore DNS (`gcore`), Glesys (`glesys`), Google (`google`), hoster.by (`hosterby`), Hosting.nl (`hostingnl`), Hostinger.com (`hostinger`), Hover (`hover`), Hurricane Electric (`he`), Hurricane Electric - DDNS (`he-ddns`), Infomaniak (`infomaniak`), ip-projects (`ipp`), ISPConfig (`ispconfig`), Isset (`isset`), Joker (`joker`), LeaseWeb (`leaseweb`), Loopia (`loopia`), LuaDNS (`luadns`), LWS (`lws`), MC-HOST24 (`mchost24`), mijn.host (`mijnhost`), Name.com (`namecom`), Neostrada (`neostrada`, not tested with a real Neostrada account), nic.ru (`nicru`), Njalla (`njalla`), NS1 (`nsone`), Plesk (`plesk`), RcodeZero (`rcode0`), reg.ru (`regru`), rockenstein AG (`rockenstein`), Scaleway (`scaleway`), Selectel api v2 (`selectelv2`), Simply (`simply`), Spaceship (`spaceship`), Strato (`strato`), Tencent Cloud (`tencentcloud`), Tencent Cloud EdgeOne (`edgeone`), Timeweb Cloud (`timeweb`), TransIP (`transip`), Websupport.sk (`websupport`), Wedos (`wedos`), ZoneEdit (`zoneedit`).

</details>

**Deprecated** plugins are kept for credentials that already use them: their projects are no longer maintained or the provider closed the API, so they may no longer work. They are not offered for new certificates or credentials: Beget old plugin (`beget`), CloudXNS (`cloudxns`), Constellix (`constellix`), Core Networks (`corenetworks`), DNSPod (`dnspod`), GoogleDomainsDNS (`googledomains`) and Oracle Cloud Infrastructure DNS (`oci`). CloudXNS, Constellix, Core Networks, DNSPod, GoogleDomainsDNS and Oracle Cloud Infrastructure DNS no longer install with this NPMpro version, so a certificate request with them fails. Move such a domain to another provider.
