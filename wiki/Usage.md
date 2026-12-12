# Usage

## First sign-in

Open `https://<server-ip>:81` and create the admin account on the setup page (or sign in with `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` if you set them on the first start). The dashboard shows your hosts and, for administrators, a short monitoring row.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/dashboard-dark.png">
  <img alt="The dashboard with host counts, the traffic summary and recent changes" src="images/dashboard-light.png" width="720">
</picture>

On the login page, **Sign in** becomes available once a valid email address and a password are entered. If you leave the email field with an address that is not valid, "Invalid email address" shows under it. In the two-factor step, **Verify** becomes available once a code is entered.

Your own account is one **Account** window, opened from the user menu (your avatar, top right) with its one **Account** entry. It has the parts **Profile**,
**Password**, **MFA** and **API tokens**, listed on the left (on a phone, the window opens on the part, and the back
arrow shows the list of parts). Each part saves on its own; edits in one part stay while you look at another, a dot
marks a part with unsaved changes, and closing the window asks before discarding them.

In the **MFA** part you can turn on two-factor authentication (TOTP, with one-time backup codes). Scripts and AI
assistants can use an API token from the **API tokens** part, see [API tokens and MCP](API-tokens-and-MCP).

Administrators edit another user in Settings, Users: **Edit** opens the same window with **Profile** (with the
**Administrator** and **Disabled** switches) and **Sign-in** (**Set Password**, **Reset MFA**, **Revoke sessions**,
**Unlink OIDC**, as in the row menu). **Edit** on your own row opens your own Account window.

## Appearance and navigation

Open the user menu (your avatar, top right) and use **Appearance**:

- **Navigation:** **Top bar** (the default, a row of pages under the header) or **Sidebar**. The sidebar can collapse to icons; NPMpro remembers whether you collapsed it. Below 1024 px it shows as icons by itself, without changing what you saved: the sidebar button opens it for that visit, and a window of 1024 px or more uses your saved choice again.
- **Edit windows:** **Dialog** (a window in the middle of the page) or **Side sheet** (a panel that slides in from the right). The choice applies to every edit window.

Both choices are saved in your browser, so each browser or device keeps its own.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/proxy-host-dialog-dark.png">
  <img alt="A proxy host in an edit dialog" src="images/proxy-host-dialog-light.png" width="720">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/proxy-host-sheet-dark.png">
  <img alt="The same proxy host in a side sheet" src="images/proxy-host-sheet-light.png" width="720">
</picture>

The theme (**Light**, **Dark** or **System**, which follows the operating system) and the language are menus next to each other in the header (in the Sidebar layout, at the bottom of the sidebar), on the sign-in page as well.

**Search** in the header opens the command palette; so does `Ctrl+K` (`Cmd+K` on a Mac). Type to find a page, or, as an administrator, a Settings section, and press Enter to open it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/command-palette-dark.png">
  <img alt="The command palette listing pages" src="images/command-palette-light.png" width="720">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/appearance-menu-dark.png">
  <img alt="The Appearance part of the user menu" src="images/appearance-menu-light.png" width="720">
</picture>

## On a phone

On a narrow screen the menu button in the header opens the navigation. Edit windows fill the screen (whichever Edit windows choice you made), and lists such as the hosts become cards with the actions in a menu on each card.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/phone-dashboard-dark.png">
  <img alt="The dashboard on a phone" src="images/phone-dashboard-light.png" width="260">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/phone-proxy-hosts-dark.png">
  <img alt="The proxy host list as cards on a phone" src="images/phone-proxy-hosts-light.png" width="260">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/phone-menu-dark.png">
  <img alt="The navigation menu on a phone" src="images/phone-menu-light.png" width="260">
</picture>

## Saving forms

- **Save never stays unavailable without a reason.** While a field has an error, the button looks disabled and a red note next to it names the fields to fix ("Fix before saving: ..."); clicking it checks the whole form, marks every field to fix (also ones you have not visited yet) and goes to the first of them, on the earliest tab with an error, opening a closed card that holds it. Messages a window set itself (such as refused typed text or a server error) stay. When an edit form has no changes, the button is disabled and a grey note says "No changes to save". Errors show once you leave a field or try to save, so an empty form does not open full of red.
- **Unsaved changes are not lost by accident.** Closing a host, certificate, access list, DNS credential, user, permissions or backup schedule window with unsaved changes asks "You have unsaved changes. Close and discard them?". Leaving a Settings page with unsaved changes asks "You have unsaved changes. Leave and discard them?" first. Both questions open as a themed dialog in the page, not as a browser prompt.

## Languages

The web UI is available in 13 languages: English, Deutsch, Español, Français, Italiano, 日本語, 한국어, Nederlands, Polski, Português (Europeu), Русский, Українська and 中文.

Choose the language with the languages button in the top bar (in the footer of the sidebar when you use the sidebar layout), or on the login and setup pages. The choice is stored in your browser (not in your account), and the page reloads in the new language. English is used until you choose another one.

NPMpro has its own 13 languages and asks the browser not to translate its pages. A browser translation changes the page behind NPMpro's back and broke it, so turn it off for NPMpro if your browser offers it anyway.

To fix or complete a translation, edit the files in [`frontend/translations`](https://github.com/TheBlackBush/NPMpro/tree/develop/frontend/translations) and open a pull request:

- `ui/<code>.json` holds the UI texts, with `ui/en.json` as the reference. Every language must have every key of `en.json`: the checks of a pull request fail when a key is missing or unknown.
- `help/<code>/*.md` holds the help texts that open from the forms. Every language needs every help file of `help/en` too.
- A new language also needs an entry in `lang-list.json` (its native name and flag). The [translations README](https://github.com/TheBlackBush/NPMpro/blob/develop/frontend/translations/README.md) has the details and the scripts that sort the files and list missing keys.
