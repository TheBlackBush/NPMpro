## Certificates & TLS

Defaults for the certificates NPMpro requests from your ACME server (Let's Encrypt unless you set another with `ACME_SERVER`), how they are stapled and renewed, and which certificate answers for unknown hosts. This is the Settings section, not the Certificates list page.

A variable set on the container wins over the UI and locks the field (the field shows a lock badge such as "Set by ACME_KEY_TYPE"). Some fields follow another: a lone `ACME_KEY_SIZE` that is an ECDSA curve keeps the key type on ECDSA, and Must-Staple keeps OCSP stapling on. Use the UI for anything not set in the container.

### ACME account

**ACME account.** The card shows the connection to your certificate authority (CA): Connected, Waiting (the CA could not be reached yet), Failed (with the CA's message) or Not connected. **Change** or **Connect** opens a window where you choose the CA (Let's Encrypt, ZeroSSL, Google Trust Services or the directory URL of another CA, https, not this host), the email and the EAB keys. ZeroSSL needs an email, Google an email and EAB keys. **Connect** registers the account; a CA that cannot be reached can be saved anyway and connects at the next certificate request. **Try again** retries the connection. Each CA keeps its own account; certificates stay with the CA that issued them until they are re-issued. **Replace account** is a button next to **Change**: it registers a new account and moves the CA's certificates to it; deactivate the old one only when its key leaked.

**Other CAs.** Under the main connection, this list holds the accounts at more CAs, one row each with its status and its buttons (**Change**, **Try again** or **Replace account**, **Remove**); **Add a CA** opens the same window. Each certificate is requested from the CA chosen in its window and stays with it. Only administrators add CAs; anyone who may manage certificates chooses among them. **Remove** is refused while the instance or a certificate uses the CA; the account itself stays at the CA and its files stay on disk.

### Certificate requests

These apply from the next certificate request.

- **Key type**: `ECDSA` (default, recommended: smaller keys, faster handshakes) or `RSA` for clients that cannot use ECDSA. Variable: `ACME_KEY_TYPE`.
- **Key size**: the curve for ECDSA (`secp256r1`, `secp384r1`, `secp521r1`; default `secp384r1`) or the bits for RSA (`2048`, `3072`, `4096`; default `4096`). Variable: `ACME_KEY_SIZE`.
- **ACME profile**: the profile requested from the server, checked with the server when you save. Empty uses the server default. With Let's Encrypt the default is `shortlived`; clients that need a Common Name do not work with `shortlived` and `tlsserver` certificates. The list shows the profiles the CA offers; Server default lets the CA choose. Variable: `ACME_PROFILE` (`none` for empty).
- **OCSP Must-Staple**: marks new certificates as must-staple and keeps OCSP stapling on. Only for CAs that support it (ZeroSSL); Let's Encrypt refuses such requests. Default: on for Google Trust Services and ZeroSSL, otherwise off. Variable: `ACME_MUST_STAPLE`.
- **Verify the ACME server certificate**: default on. Turn it off only for a private ACME server with a self-signed certificate. Variable: `ACME_SERVER_TLS_VERIFY`.

### Stapling

Both apply after the nginx reload that saving runs, and both turn TLS certificate compression off.

- **OCSP stapling for ACME certificates**: sends the OCSP response with certificates from the ACME server, when the CA offers OCSP. Default: on for Google Trust Services and ZeroSSL, otherwise off. Variable: `ACME_OCSP_STAPLING`.
- **OCSP stapling for custom certificates**: the same for uploaded certificates. Default: off. Variable: `CUSTOM_OCSP_STAPLING`.

### Default certificate

- **Certificate for unknown hosts and the web UI**: served for host names NPMpro has no host for and on the web UI port. Default: built-in, a generated placeholder. Variable: `DEFAULT_CERT_ID` (a certificate ID; `0` is built-in). Applies after the nginx reload that saving runs.

### Renewal

- **Renewal check interval**: 1 to 499 hours between checks. A certificate is renewed only when due. Default: 3. Variable: `CERTBOT_RUN_INTERVAL`. Applies at once.
- **Warn before expiry**: 1 to 60 days. A certificate shows as expiring soon (the Certificates list, the dashboard) this many days before it expires, but at most a third of its lifetime, so a short lived certificate is not flagged from its first day. Notifications use the same window. Default: 14. Variable: `CERT_WARNING_DAYS`. Applies at once.

### ECH

- **ECH key rotation interval**: 1 to 24 hours between runs of your ECH script (`/data/tls/ech/cron.sh`). Used only when the script is not empty. Default: 1. Variable: `ECH_ROTATION_INTERVAL`. Applies at once.

More in the wiki: Security: Network and TLS.
