# Security: Geoblocking

For administrators who want to allow or block visitors by country. Part of [Security](Security).

## Geoblocking

Access lists can allow or block visitors by country. NPMpro looks the country up in its GeoIP database (Settings, GeoIP, see [Monitoring](Monitoring)), and nginx checks it before the request reaches your upstream. Visitor IPs are never sent anywhere.

### Country rules in access lists

Set the rules on the Countries tab of the access list window. Choose a mode:

- **Off:** no country rules (the default).
- **Allow only these countries:** every other country is blocked.
- **Block these countries:** every other country passes.

Add countries with **Add a country**. The picker searches by the country's name in the interface language or by its two-letter code, so with the interface in German both "Deutschland" and "DE" find Germany. A list with country rules applies to every proxy host and custom location that uses it.

Two switches sit under the picker:

- **Block visitors whose country is unknown** (see [Unknown countries](#unknown-countries)).
- **Close the connection without an answer (444)**: a blocked country gets no answer instead of 403 with the denied page. It applies to country blocks only; IP and password refusals keep the denied page.

How a request is checked:

- Countries are checked first, then the IP and password rules of the list. Satisfy any covers the IP rules and the passwords only: a visitor from a blocked country is refused even if an IP rule would allow the address or the password is right.
- A proxy host or location can use several access lists. The first list that blocks the visitor decides the answer.
- NPMpro answers the refusal itself, so forward authentication (Tinyauth, Authelia, VoidAuth) and Anubis never see it. An `error_page 403` in the advanced config of a location does not apply to country refusals; one at server level does.
- Certificate challenges (`/.well-known/acme-challenge/`) are never blocked, also in a custom location of that path with the type empty, `^~` or `=`. A regex location (`~`, `~*`) keeps the country rules, as it can match other paths too.
- On plain HTTP, a host with Force HTTPS refuses a blocked visitor before the redirect to HTTPS when `location /` and every enabled custom location use the list. The answer is the same as on HTTPS: 403 with the denied page, or 444. With only [Redirect all HTTP to HTTPS](Security-Network-and-TLS#redirect-all-http-to-https) on, the redirect comes first and the visitor is refused on HTTPS.
- If one custom location does not use the list, or the host's custom nginx config adds `location` blocks, the host redirects first and refuses on HTTPS. Locations NPMpro does not see are not checked separately and refuse on plain HTTP with the rest of the host: those in `/data/custom_nginx` files, those your custom nginx config pulls in with `include`, and the sign-in paths of forward authentication.
- On plain HTTP this refusal also comes before the maintenance page: a blocked visitor sees the denied page there, and the maintenance page on HTTPS.

### Private and local addresses

These ranges always pass country rules: `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10` (CGNAT), `::1/128`, `fc00::/7` and `fe80::/10`. Behind a proxy that NPMpro does not trust, every visitor looks like the proxy's private address and passes. Set Trusted proxy IPs (Settings, Network) first.

### Unknown countries

Some public addresses have no country in the database. Each list decides with the switch "Block visitors whose country is unknown": it is on by default in allow mode and off in block mode. Turn it the other way to change that.

### Without a database

Without a usable GeoIP country database, country rules let every visitor pass (they fail open), so a missing database never locks you out. Saved countries stay. While the database is missing you can rename the list, remove countries, change the 444 setting and turn the country rules off, but you cannot turn a mode on, change it or add a country. The `geoip.failed` notification fires with the reason `missing`, see [Notifications](Notifications).

The same happens when the database is there but nginx refuses NPMpro's `geoip_country` line, for example a duplicate it did not see (below). Every country passes so nginx keeps working, NPMpro logs the nginx error and sends `geoip.failed` with the reason `nginx`. Saving country rules still works then.

A list with only country rules cannot be switched off or emptied of countries, because an access list needs at least one rule or user. Delete the list, or add an IP rule first.

### Your own geoip_country

If `/data/custom_nginx/http_top.conf` or `/data/custom_nginx/http.conf` has its own `geoip_country` line, it wins: the country rules use the database that line names, and NPMpro writes none. Remove the line to use the database of NPMpro's provider. NPMpro notices an added or removed line when you save an access list, a proxy host or another host, at a restart, and otherwise within an hour.

- Only a `geoip_country` that starts a line in those two files is seen. One in an included file, in conf.d or after another statement on the same line is not: nginx then refuses the duplicate and every country passes (see Without a database) until you fix it.
- If your own line names a database file that is gone, nginx does not start. NPMpro only rescues its own line: when its file is missing, empty, truncated or not a MaxMind database, every country passes at start.

### API

The access list fields are `npmpro_geo_mode` (`off`, `allow` or `deny`), `npmpro_geo_unknown` (`auto`, `pass` or `block`), `npmpro_geo_drop` (boolean) and `npmpro_countries` (a list of `country` and `npmpro_comment`, returned with `expand=npmpro_countries`). `GET /api/nginx/access-lists/geoip` reports whether a country database is usable and whether the rules let every visitor pass now. See the Swagger UI at `/api/docs`.

## Moving from a hand-written geoblocking config

If your custom nginx config blocks countries with a `map` on `$geoip_country_code` and an `if` that returns 444 or 403, the access list country rules replace it:

1. Add the countries to an access list as country rules (mode Allow only these countries or Block these countries), and use the list on your hosts.
2. Remove the old `map` and `if` blocks from your custom config.

While a `geoip_country` line exists in a custom config, it decides which database the country rules use. Remove that line too if you want the database of your provider (Settings, GeoIP).
