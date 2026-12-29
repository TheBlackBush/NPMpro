# Usage

For everyone who works in the NPMpro web UI. To go from nothing to a first proxy host with HTTPS, follow [Quick setup](Quick-setup).

| I want to... | Page |
| --- | --- |
| Add a proxy, redirection or 404 host, or a stream | [Hosts](Usage-Hosts) |
| Retry a host with a "Config error" | [Hosts](Usage-Hosts#retry-a-failed-host) |
| Restrict a host by password, IP address or country | [Access lists](Usage-Hosts#access-lists) |
| Get, renew, re-issue or upload a certificate | [Certificates](Usage-Certificates) |
| Use another certificate authority (CA) | [Certificates](Usage-Certificates#certificate-authorities) |
| Change a setting, add a user, invite someone, read the audit log | [Settings and users](Usage-Settings-and-users) |
| Change my password, turn on MFA, create an API token | [Your account](#your-account) |
| Choose the theme, the language or the layout | [Appearance and navigation](#appearance-and-navigation), [Languages](#languages) |

## First sign-in

Open `https://<server-ip>:81` and create the admin account, see [Quick setup](Quick-setup#3-sign-in-the-first-time) and [Installation](Installation).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/dashboard-dark.png">
  <img alt="The dashboard with host counts, the traffic summary and recent changes" src="images/dashboard-light.png" width="720">
</picture>

## Your account

The user menu (your avatar, top right) opens the **Account** window with the parts **Profile**, **Password**, **MFA** and **API tokens**. Each part saves on its own. In **MFA** you turn on two-factor authentication (TOTP, with one-time backup codes). Scripts and AI assistants use an API token from **API tokens**, see [API tokens and MCP](API-tokens-and-MCP).

An administrator opens another user's window with **Edit** in Settings, Users, see [Settings and users](Usage-Settings-and-users#users-and-permissions). **Edit** on your own row opens your own Account window.

## Appearance and navigation

Open the user menu and use **Appearance**:

- **Navigation:** **Top bar** (the default, a row of pages under the header) or **Sidebar**. The sidebar can collapse to icons; NPMpro remembers that.
- **Edit windows:** **Dialog** (a window in the middle of the page) or **Side sheet** (a panel that slides in from the right). The choice applies to every edit window.

Both choices are saved per browser.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/proxy-host-dialog-dark.png">
  <img alt="A proxy host in an edit dialog" src="images/proxy-host-dialog-light.png" width="720">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/proxy-host-sheet-dark.png">
  <img alt="The same proxy host in a side sheet" src="images/proxy-host-sheet-light.png" width="720">
</picture>

The theme (**Light**, **Dark** or **System**, which follows the operating system) and the language are two menus next to each other in the header (in the Sidebar layout, at the bottom of the sidebar), on the sign-in page too.

**Search** in the header opens the command palette, as does `Ctrl+K` (`Cmd+K` on a Mac). Type to find:

- pages and, as an administrator, Settings sections
- proxy, redirection and 404 hosts, streams, certificates and access lists, by the same text as the search box of their list: a proxy host for example by name, forward address, group, tag or description

Pick a row with the arrow keys and `Enter`, or click it:

- a page or a Settings section opens
- a host, a stream or an access list opens in its window, over the page you are on
- a certificate opens the certificate list, filtered to its name
- **Show all**, below the first five results of a kind, opens the list with the same search

You only find what your permissions let you see. While a window is open, `Ctrl+K` does nothing: close the window first.

## On a phone

On a narrow screen the menu button in the header opens the navigation. Edit windows fill the screen, and lists such as the hosts become cards with the actions in a menu on each card.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/phone-proxy-hosts-dark.png">
  <img alt="The proxy host list as cards on a phone" src="images/phone-proxy-hosts-light.png" width="260">
</picture>

## Saving forms

- While a field has an error, the button looks disabled and a red note names the fields to fix ("Fix before saving: ..."). Clicking it marks every field to fix and goes to the first one. An edit form without changes says "No changes to save".
- Closing a window with unsaved changes asks "You have unsaved changes. Close and discard them?". Leaving a Settings page asks "You have unsaved changes. Leave and discard them?".

## Languages

The web UI is available in 13 languages: English, Deutsch, Español, Français, Italiano, 日本語, 한국어, Nederlands, Polski, Português (Europeu), Русский, Українська and 中文.

Choose the language with the languages button in the header (at the bottom of the sidebar in the Sidebar layout), or on the login and setup pages. The choice is stored in your browser, not in your account. English is used until you choose another one.

NPMpro asks the browser not to translate its pages, because a browser translation changes the page behind NPMpro's back and broke it. Turn it off for NPMpro if your browser offers it anyway.

To fix or complete a translation, see the [translations README](https://github.com/TheBlackBush/NPMpro/blob/develop/frontend/translations/README.md) for the file layout and the scripts, then open a pull request.
