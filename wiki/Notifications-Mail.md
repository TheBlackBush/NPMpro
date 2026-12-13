# Notifications: Mail

Part of [Notifications](Notifications).

## Mail alerts

The card **Mail alerts** shows once mail is set up. It mails the problems of the [events](Monitoring#events) you tick, and their recovery.

- **Send to administrators** (on by default): every enabled administrator with a valid address gets the alerts. A disabled administrator gets none.
- **Also send to**: more addresses, for example a team list. Up to 20 plain addresses. `ALERT_ADDRESSES` sets the list and locks the field (see [Configuration](Configuration)).
- **Events**: the problems the mail channel offers, grouped by area: certificates that are about to expire or could not be renewed, hosts whose nginx configuration is refused, failed backups, a GeoIP database download or a CrowdSec connection that fails, dynamic DNS records that fail or are stopped, and a webhook that NPMpro turned off. Ticking an event also sends its recovery. Action events (a host created, a backup succeeded and the like) are never mailed; they go to webhooks only.
- **Remind every** (hours, default 24): while a problem stays open, its alert is repeated after this many hours. `0` never repeats it; the maximum is 168.
- **Send a sample**: sends a sample alert, marked **Sample**, at once to every current recipient. Nothing is wrong in it; it only shows what an alert looks like. The button shares the limit of 5 test mails a minute and runs one sample at a time. A server error stops the sample: the message at the top of the page says how many addresses got it and which one failed, and the rest are not tried.

How the alert mails go out:

- Each recipient gets one mail. Alerts that come within about a minute are grouped into it, so a single mail can say "3 problems, 1 resolved": the subject counts them and the body lists each one, problems first, with the error text where there is one.
- A reminder says since when the problem is open, and a recovery says when it was resolved.
- Recipients are chosen when the alert happens and checked again before the mail is sent. An administrator who was disabled, or an address that was removed from the list, gets nothing after that. The same check drops a queued alert whose event was unticked in the meantime, and every queued alert once mail is no longer set up: no mail goes out and nothing is written to the audit log.
- Each recipient gets the mail in their own language: an administrator in the language they chose (see [Public URL and language](Notifications#public-url-and-language)), an address from the list in the default mail language.
- A group that fails is tried again as a whole, on the schedule described in [How the mail server is reached](Notifications#how-the-mail-server-is-reached).
- Ticking an event sends nothing about the problems that are already open when you tick it. Their recovery and reminders follow the normal rules from then on.
- Each mail ends with the reason you get it: you are an administrator of NPMpro, or your address is listed for alerts. With a public URL set, the mail has an **Open NPMpro** button.

## Account mails

Besides the events of [Monitoring](Monitoring#events), NPMpro sends mails about a user's own account, to that user. Two switches under Settings, Notifications, in the card **Mail server**, control them: **Invitations** and **Account notices**. Both are on by default and can be set with `MAIL_INVITATIONS` and `MAIL_ACCOUNT_NOTICES` (see [Configuration](Configuration)).

| Mail | To | When | Switch |
|---|---|---|---|
| **Reset link**: "Reset your NPMpro password" | The user who asked | Someone asks for a password reset (see [Authentication](Authentication#password-reset-by-mail)). The link works once and for 30 minutes. Sent at once, not queued, not retried. | The reset switch in Settings, Authentication |
| **Reset notice**: "Your NPMpro password was reset" | The user | After every reset made with the link. It gives the time (UTC), the address the request came from and how many API tokens are still active. | None: always sent, even when Account notices is off |
| **Invitation**: "You are invited to NPMpro" | The invited user | An administrator creates a user with the invitation option, or sends the invitation again (see [Invitations](Usage-Settings-and-users#invitations)). The link works once and for 72 hours. Sent at once, not queued, not retried. | Invitations |
| **Password changed** | The user | The password is changed from the account window or by an administrator. All earlier sessions were signed out. It says "by an administrator" when an administrator made the change. | Account notices |
| **Address changed** | Both the old and the new address | The email address of the user is changed. The old address is told that it is no longer used and never gets the new address; the new address is told that it is now used. | Account notices |
| **Two-factor sign-in turned off** | The user | Two-factor sign-in is turned off by the user or by an administrator (the mail says "by an administrator" for the latter). | Account notices |
| **New backup codes** | The user | The user makes new backup codes. The earlier codes no longer work. The codes are never in the mail. | Account notices |

Rules for all of them:

- Account mails go to the address of the account and in the user's language (see [Public URL and language](Notifications#public-url-and-language)). A user who is disabled or has no password gets no reset mail.
- The notices are queued, so a mail server that is down gets the retries described in [How the mail server is reached](Notifications#how-the-mail-server-is-reached). A notice that cannot be queued is logged and never fails the change that caused it.
- No mail holds a password, a code, a token or the name of an administrator. Only the invitation and reset link mails hold a link.
- Accepting an invitation sends no mail (it is audited as `invitation-accepted`).
- The password and two-factor reset from the command line (`password-reset.js`) sends no notice. Nobody can be told that way: the command runs on the host.
- Users created by their first OIDC sign-in, and users restored from a backup, get no notice, because no password is written.
- Without mail or the switch, nothing is sent and the changes themselves work as before. Invitations also need the public URL.

## What a mail contains

Every mail has a plain text part and an HTML part with the same text. The HTML part has the NPMpro look (the logo, in light and dark mode). The logo is embedded in the mail, so nothing is loaded from the internet and nothing reports back when a mail is opened; there is no tracking.

## Who can change it

Saving the mail server settings, the public URL and the default mail language needs a signed-in session: an [API token](API-tokens-and-MCP#session-only-settings-and-actions) is refused. A token can still read both cards. The same goes for restoring the Notifications part of a backup, see [Backup and restore](Backup-and-restore#good-to-know). The password is sealed, never returned and only part of a backup made with secrets. See [Security](Security-Feature-notes#outbound-mail).
