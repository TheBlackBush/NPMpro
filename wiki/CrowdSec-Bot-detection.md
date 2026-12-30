# CrowdSec: Bot detection

For administrators who want to keep automated browsers away from their hosts, and to choose the page visitors see during the check. Part of [CrowdSec](CrowdSec).

Bot detection checks every new browser with a short page before it reaches your site. It is off until you set it up in CrowdSec: the default collection `TheBlackBush/npmpro` does not include it. Clients that cannot solve the check, such as mobile apps or API clients, are blocked: [turn it off](#turn-it-off-for-one-host) for the hosts they use. AppSec must work first ([steps 4 and 7 of the install guide](CrowdSec-Install#4-create-the-acquisition-file)). Full documentation: https://doc.crowdsec.net/docs/next/appsec/bot_detection/enable.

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

To see the check, open one of your hosts in a private window. NPMpro also shows whether it is on: open **Settings, Landing pages** and look at the label beside **CrowdSec bot detection**.

| Label | Meaning |
|---|---|
| Active | AppSec sends the check to new browsers. |
| Not active | AppSec answers without the check: the collection or the line of step 2 is missing, or CrowdSec was not restarted. A check that you limited to some hosts or paths can show this too. |
| CrowdSec not set up | The bouncer is off in **Settings, CrowdSec**, or nginx did not load it (the status there says so). |
| AppSec not set up | No AppSec URL is set in **Settings, CrowdSec**. |
| Unknown | AppSec does not answer, refuses the API key or blocks the question. **Test connection** in **Settings, CrowdSec** shows the first two. |

NPMpro asks when you open the page, or as an administrator a proxy host without **Disable Crowdsec Appsec** (for the [bot detection switch](#turn-it-off-for-one-host)), with one or two harmless requests to AppSec, and keeps the answer for 30 seconds. After a change in CrowdSec, wait that long and reload the page.

## Turn it off

- **For one host or location:** see [below](#turn-it-off-for-one-host). The other AppSec checks stay on.
- **For the admin UI:** choose **Bans only** in **Settings, CrowdSec, Admin UI and CrowdSec**.
- **Everywhere:** comment the line of step 2 out again and restart CrowdSec. Installing the collection alone does not turn the check on: the line decides.

### Turn it off for one host

Use this for hosts that apps connect to, for example Home Assistant, Jellyfin or Nextcloud. It needs a small rule in CrowdSec, once, and then a switch on each host.

The rule needs CrowdSec 1.8.0 or newer, like bot detection itself, and NPMpro 2026.12.2 or newer. Do not add it for an older release: that one passes a visitor's own header on, so a bot could skip the check. Before you go back to an older release, remove the rule (see the end of this section).

**1. Give CrowdSec the rule.** Keep this order: CrowdSec does not start when the acquisition file names a configuration that is not there, and a typo in the name stops it at every restart. While CrowdSec is down, NPMpro also blocks the requests to your hosts, unless **When AppSec cannot be reached** is set to let them through ([If CrowdSec is down](CrowdSec-Troubleshooting#if-crowdsec-is-down)).

1. Create `/opt/crowdsec/conf/appsec-configs/npmpro-bot-exempt.yaml` with this content:
   ```yaml
   name: TheBlackBush/npmpro-bot-exempt
   inband:
     pre_eval:
       - filter: req.Header.Get('X-Npmpro-Bot-Detection') == 'off'
         apply:
           - ExemptFromChallenge("npmpro")
   ```
2. Check that CrowdSec sees it: `docker exec crowdsec cscli appsec-configs list` shows `TheBlackBush/npmpro-bot-exempt`.
3. Add it to the AppSec part of the [acquisition file](CrowdSec-Install#4-create-the-acquisition-file). Add only the last line to your list; the block shows the whole list as an example:
   ```yaml
   appsec_configs:
     - crowdsecurity/appsec-default
     - crowdsecurity/appsec-bot-*
     - TheBlackBush/npmpro-bot-exempt
   ```
4. Test the configuration: `docker exec crowdsec crowdsec -t`. It must end without an error such as `no appsec-config found`. Do not restart CrowdSec before it does.
5. Restart CrowdSec: `docker restart crowdsec`.

**2. Turn on the switch.** Open the proxy host and turn on **Disable bot detection** under **Options**. Each custom location has its own switch and does not take over the host's: turn it on there too if the app uses that path. Like **Disable Crowdsec Appsec**, it does not reach the sign-in paths of forward authentication or locations you write yourself under Advanced. While **Disable Crowdsec Appsec** is on, the switch is greyed out, because AppSec checks nothing there.

While CrowdSec does not have the rule, the switch is greyed out for administrators, with a link to these steps below it. After you add the rule, wait 30 seconds and open the host again. A switch that is already on when the rule goes missing can still be turned off, and a warning shows below it: the check is on again, and CrowdSec bans the address of an app that keeps failing it.

The switch stays usable while NPMpro cannot tell whether the rule is there: CrowdSec does not answer, its bot detection is off, or you limited bot detection to some hosts in CrowdSec yourself. Users who are not administrators can always use it, and NPMpro does not tell them that the rule is missing.

NPMpro tells CrowdSec with a header in its own request to AppSec. It sets or removes this header on every request, so a visitor cannot send it to skip the check. Other proxies do not do this: if another proxy asks the same CrowdSec AppSec, a visitor of that proxy could send the header. Do not add the rule to that CrowdSec.

To remove the rule again, take the line out of the acquisition file first, restart CrowdSec, and then delete the file.

### Apps such as Emby

For apps with a path of their own: the rest of the host keeps the check. Without this, CrowdSec soon bans the app's address.

1. [Add the rule](#turn-it-off-for-one-host) to CrowdSec, and leave the host's **Disable bot detection** off.
2. In the proxy host, open **Custom Locations** and choose **Add Location**: path `/emby`, forward settings as the host's.
3. Turn on **Disable bot detection** for this location and save.

No slash after `/emby`, although the window warns: `/emby/` would leave out Emby's live connection, `/embywebsocket`.

Check: in a private window, `/emby/System/Info/Public` shows Emby's answer and `/web/index.html` shows the check.

| Path | Bot detection | Other AppSec checks |
|---|---|---|
| `/`, `/web/index.html` | on | on |
| `/emby/...`, `/embywebsocket` | off | on |
| `/EMBY/...` (other capitals) | on | on |

What stays open:

- Emby also serves its web client at `/emby/web/index.html`, so a bot can use it without the check. Use strong passwords.
- Log-based bans still apply, for example after repeated wrong passwords.
- In the open web client, after CrowdSec restarts, reload the page if new screens stay empty.

To lift a ban: `docker exec crowdsec cscli decisions delete --ip 203.0.113.7`.

Another app's paths show with `grep app.example.com /opt/npmpro/nginx/logs/access.log`. If it has no path of its own, [turn the check off for the host](#turn-it-off-for-one-host).

## The page visitors see

While CrowdSec checks a browser, the visitor sees a short page. You choose it in **Settings, Landing pages**, card **Access and security**, line **CrowdSec bot detection**. There is nothing to set up in CrowdSec for it:

- **Browser check page** (the default): NPMpro's page. It looks like the other [landing pages](Landing-pages) and follows the visitor's language.
- **CrowdSec's own page:** the page CrowdSec sends, unchanged. Choose this if you gave CrowdSec a page of your own (`challenge.template_path`), or NPMpro's page takes its place.
- **Custom page:** your own HTML, see [Your own page](#your-own-page).

**Preview** shows the saved page without the check. To see the real one, open a host in a private window: a browser that has passed the check does not see the page again until its cookie expires (12 hours by default) or CrowdSec restarts.

NPMpro takes the check out of CrowdSec's page and puts it into the chosen one. This needs CrowdSec 1.8.3 or newer (`docker exec crowdsec cscli version` shows yours). With an older version, or when a future CrowdSec sends a page NPMpro does not know, visitors get CrowdSec's own page and the check still works; the nginx error log then says `the bot detection check was not found in CrowdSec's page`. The label "Security check powered by CrowdSec" is part of the check and is on every page.

### Your own page

The rules of [custom pages](Landing-pages#custom-pages) apply, with two more rules:

- Put `{{.CrowdsecChallenge}}` exactly once where the check goes, best right before `</body>`. A page without it is refused when you save, because no visitor could pass the check.
- Files from other hosts are blocked by the policy CrowdSec sends with the page. Keep styles, scripts and images inside the page. Fonts inside the page are blocked too, although Preview shows them: use fonts of the system.

NPMpro fills in only `{{.CrowdsecChallenge}}`. The other template values in CrowdSec's documentation do not work here: `{{.Title}}` and `{{.Meta}}` are removed, longer ones such as `{{or .Vars.lang "en"}}` stay in the page as text. Write the title and the language into your HTML. If you need those values, set the page up in CrowdSec (`challenge.template_path`) and choose **CrowdSec's own page**.

The admin UI never shows your own page: it uses the Browser check page there, because a script in a custom page could act with the session of an administrator.

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>One moment</title>
</head>
<body>
  <h1>Checking your browser</h1>
  <p id="state">This takes a few seconds.</p>
  <script>
    addEventListener("crowdsec-challenge-status", (event) => {
      if (event.detail.status === "rejected") document.getElementById("state").textContent = "Your browser was refused.";
    });
  </script>
  {{.CrowdsecChallenge}}
</body>
</html>
```

The page can listen to the event `crowdsec-challenge-status` to show how the check is going. The states are in [CrowdSec's documentation](https://docs.crowdsec.net/docs/appsec/bot_detection/custom_page/).
