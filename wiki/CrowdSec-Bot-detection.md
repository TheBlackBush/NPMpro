# CrowdSec: Bot detection

For administrators who want to keep automated browsers away from their hosts, and to choose the page visitors see during the check. Part of [CrowdSec](CrowdSec).

Bot detection checks every new browser with a short page before it reaches your site. It is off until you set it up in CrowdSec: the default collection `TheBlackBush/npmpro` does not include it. Clients that cannot solve the check, such as mobile apps or API clients, are blocked, so use it only for hosts that are opened in a browser. AppSec must work first ([steps 4 and 7 of the install guide](CrowdSec-Install#4-create-the-acquisition-file)). Full documentation: https://doc.crowdsec.net/docs/next/appsec/bot_detection/enable.

## Which collection

Install one of these. Start with `crowdsecurity/appsec-bot-challenge`:

| Collection | Refuses from a score of | Choose it when |
|---|---|---|
| `crowdsecurity/appsec-bot-challenge` | 75 | you are not sure: the balanced default |
| `crowdsecurity/appsec-bot-challenge-permissive` | 100 | real visitors are refused by mistake |
| `crowdsecurity/appsec-bot-challenge-strict` | 45 | too many bots still get through; expect more real visitors to be refused |

All three run the same checks, which add up to the score of a browser. Keep only one installed, because the lowest limit wins. To change it, put the new one into the `COLLECTIONS` variable and remove the old one, for example `docker exec crowdsec cscli collections remove crowdsecurity/appsec-bot-challenge`, then restart CrowdSec.

## Turn it on

1. Add the collection to the `COLLECTIONS` variable of the CrowdSec container, next to the one that is there, and run `docker compose up -d crowdsec`:
   ```yaml
   - "COLLECTIONS=TheBlackBush/npmpro crowdsecurity/appsec-bot-challenge"
   ```
2. Uncomment the bot detection line in the [acquisition file](CrowdSec-Install#4-create-the-acquisition-file). The wildcard matches the bot detection configs of the installed collection:
   ```yaml
   appsec_configs:
     - crowdsecurity/appsec-default
     - crowdsecurity/appsec-bot-*
   ```
3. Restart CrowdSec: `docker restart crowdsec`.

To see the check, open one of your hosts in a private window.

## Turn it off

- **For one host:** turn on **Disable Crowdsec Appsec** on the host (each custom location has its own switch). This turns off all of AppSec there, not only bot detection. Use it for hosts that apps connect to.
- **For the admin UI:** choose **Bans only** in **Settings, CrowdSec, Admin UI and CrowdSec**.
- **Everywhere:** comment the line of step 2 out again and restart CrowdSec. Installing the collection alone does not turn the check on: the line decides.

## The page visitors see

While CrowdSec checks a browser, the visitor sees a page of CrowdSec. CrowdSec 1.8.3 or newer can show NPMpro's page instead, which looks like the other [landing pages](Landing-pages) and follows the visitor's language. CrowdSec loads the page itself, so it is set up there and not in the NPMpro settings. Check the version first with `docker exec crowdsec cscli version`: an older CrowdSec does not start with this config. The folders below are those of the [install guide](CrowdSec-Install):

1. Download the page and its config file on the host:
   ```bash
   url=https://raw.githubusercontent.com/TheBlackBush/NPMpro/develop/scripts/crowdsec-challenge
   mkdir -p /opt/crowdsec/data/challenge /opt/crowdsec/conf/appsec-configs
   curl -fsSL "$url/npmpro-challenge.html" -o /opt/crowdsec/data/challenge/npmpro-challenge.html
   curl -fsSL "$url/npmpro-challenge-page.yaml" -o /opt/crowdsec/conf/appsec-configs/npmpro-challenge-page.yaml
   ```
2. Add the config to the `appsec_configs` list of the [acquisition file](CrowdSec-Install#4-create-the-acquisition-file), below the bot detection line. The wildcard of that line does not include it:
   ```yaml
     - crowdsecurity/appsec-bot-*
     - npmpro/appsec-bot-challenge-page
   ```
3. Check the configuration, and restart CrowdSec only if the check reports no error (otherwise remove the line of step 2 again):
   ```bash
   docker exec crowdsec crowdsec -t
   docker restart crowdsec
   ```

The CrowdSec log then says `using custom challenge page challenge/npmpro-challenge.html`. A browser that has passed the check does not see the page again until its cookie expires (12 hours by default) or CrowdSec restarts, so look at it in a private window.

An NPMpro update does not change the page: repeat steps 1 and 3 to get a newer one. To go back to CrowdSec's page, remove the line of step 2 and restart CrowdSec. The label "Security check powered by CrowdSec" comes from CrowdSec and is on every page. The texts and the logo are in the HTML file, which you can edit; keep `{{.CrowdsecChallenge}}` exactly once, because the check does not work without it ([CrowdSec's documentation](https://docs.crowdsec.net/docs/appsec/bot_detection/custom_page/)).
