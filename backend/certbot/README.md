# Certbot dns-plugins

This file contains info about available Certbot DNS plugins.
This only works for plugins which use the standard argument structure, so:
`--authenticator <plugin-name> --<plugin-name>-credentials <FILE> --<plugin-name>-propagation-seconds <number>`

File Structure:

```json
{
  "cloudflare": {
    "name": "Name displayed to the user",
    "package_name": "Package name in PyPi repo",
    "version": "The pinned version (Renovate updates it)",
    "credentials": "Template of the credentials file",
    "full_plugin_name": "The full plugin name as used in the commandline with certbot, e.g. 'dns-njalla'"
  },
  ...
}
```

Optional fields of an entry:

- `deprecated: true`: kept for the certificates and DNS credentials that already use it, not offered for new ones.
- `extra_packages`: a list of `{ "package_name": "...", "version": "..." }` with packages the plugin imports but does not declare. They are installed in the same pip run as the plugin. One package has the same version in every entry, since all plugins share one Python folder.
- `ignore_certbot_limit: true`: the plugin works with the image's certbot but declares an older one. Its dependencies (`extra_packages`) are installed first, then the plugin alone with `--no-deps`. `backend/test/certbot-plugins.test.js` lists the entries that use it.

Keep the keys sorted and `version` right below `package_name`: the Renovate rule and the file's layout depend on it (`jq --sort-keys --indent 2`). `.github/scripts/dns-plugins-check.sh <container>` installs and loads every plugin. A removed provider that certificates may still name goes into `backend/lib/removed-dns-providers.js`.

## Saved credential fields

Field definitions for the DNS credential form live in `dns-fields.json`. Its keys must match the variable names in the plugin's INI template in `dns-plugins.json`; a unit test (`backend/test/dns-credential-values.test.js`) checks this. Providers without an entry in `dns-fields.json` (e.g. Google, TransIP) use a plain INI text box instead.
