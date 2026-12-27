# Backup: Restore and merge

For administrators who restore a backup or merge it into a running instance, and for users who move single items between instances. Part of [Backup and restore](Backup-and-restore).

## Restoring

The restore window has two modes at the top: **Replace** swaps whole parts of this instance for the ones in the backup, **Merge** adds the backup's items without deleting anything (see [Merging](#merging)). A file exported from a list page holds only some items and can only be merged.

### Replace

1. Choose **Restore** in the menu of a stored backup and enter its passphrase if it has one.
2. The window shows what the backup holds. Untick the parts you want to keep as they are on this instance.
3. Check the lists below the selection:
   - references that will be cleared: for example a proxy host whose certificate is neither in the restore nor on this instance loses its certificate and is served without TLS until you choose another one
   - users that are skipped: your own account is never replaced
4. Tick the confirmation and click **Restore**.

What happens:

- The chosen parts on this instance are replaced by the ones in the backup, with the same ids. Parts you did not choose stay as they are.
- You stay signed in with your own account, password and two-factor setup. All other restored users are signed out and sign in again with the password and two-factor setup from the backup. Restored users keep their OIDC links, except a user linked to your own OIDC identity.
- [Allowed Proxy Hosts](Usage-Settings-and-users#allowed-proxy-hosts) stay when you restore users and proxy hosts together. Restoring only users or only proxy hosts empties the lists that could point at other hosts (only users: those of the restored users; only proxy hosts: every list). The result says how many users lost hosts: set their lists again under Users.
- NPMpro makes an automatic backup first. If the restore fails (for example because nginx rejects a restored custom nginx file), everything is rolled back and the error shows the nginx message.
- Hosts that nginx rejects on their own are taken offline and listed in the result; fix them on their host page.
- You keep your own [username](Authentication#usernames). A restored user whose username is yours, or is not valid, comes back without it, and the result names them.
- When restored settings only apply at start-up, the result asks you to restart the container.

One backup or restore runs at a time. Certificate renewal and the Dynamic DNS updater pause while a restore or merge runs. A backup made by a newer NPMpro version cannot be restored: update NPMpro first.

## Merging

Choose **Merge** in the restore window to add the items of a backup to this instance. Nothing is deleted, and every merge shows a dry run before anything changes.

1. Untick the parts you do not want. **Choose items** below a part picks single items from it; the part then shows for example "3 of 12".
2. Check **Changes**: the counts of what is added, replaced, skipped or matched, then **Needs a choice** with every item that meets one on this instance. **Show all changes** lists every item.
3. Make the choices (the first one is the default):
   - a proxy, redirection or 404 host whose domain is already used by a host here, or a stream with the same port and protocol: **Skip** or **Replace the existing one** (the existing host is overwritten and keeps its id). A host that meets several hosts, or a host of another type, can only be skipped.
   - a certificate with the same domains: **Use the existing one** or **Add as new**
   - an access list or DNS credential with the same name: **Use the existing one** or **Add as new** (a DNS credential gets " (2)" after its name)
   - a user with the same email: **Use the existing one** or **Replace the existing one**. Your own account is never replaced. A merged user's OIDC link is cleared; the user links again at the next OIDC sign-in.
   - a settings group or custom file that differs from this instance: **Keep this instance's** or **Take the backup's**
4. Check the linked items and the lists below them, then tick the confirmation and click **Restore** (in a page import the button is **Import**, see below).

Linked items: the certificate, mTLS CA, access list and DNS credential that a chosen host or certificate uses come along and show which items need them. Untick one to leave it out: the host then uses the matching item on this instance, or loses the link if there is none. Every link that is cleared is listed before you confirm, and so are the imported items that need their passwords, keys or credentials filled in (a backup without secrets).

An added or replaced user whose [username](Authentication#usernames) another user has, or whose username is not valid, comes without it. The result names them.

Imported items belong to the user with the same email on this instance, otherwise to you.

The Allowed Proxy Hosts of an added or replaced user follow the hosts of the same merge. Hosts that are skipped or left out are dropped from the list.

The merge applies exactly the dry run you confirmed. If the instance changed meanwhile (for example someone added a host with one of the backup's domains), it stops, changes nothing and shows the new dry run. As with Replace, an automatic backup is made first and everything is rolled back if nginx rejects the result.

## Import and export on the list pages

The Proxy hosts, Redirection hosts, 404 hosts, Streams, Certificates, Access lists and DNS credentials pages have **Export** and **Import** next to the Add button. They move single items between instances and are also open to users who are not administrators. DNS credentials use the Certificates permission: view to export, manage to import.

**Export** (needs view permission on the page):

1. Tick the items to export (all are ticked at first; **Select all** and **None** help with long lists).
2. Their linked certificates, access lists and DNS credentials are ticked under **Needed by the chosen items**; untick the ones you do not want. Linked items of a kind you cannot view are left out.
3. **Include secrets** with a passphrase entered twice adds private keys, access list passwords and DNS credential values, encrypted. It needs manage permission on the page and on the linked items you include. ACME account keys only go into an export with secrets made by an administrator.
4. Click **Download**. The file goes to your browser and is not stored on the server.

**Import** (needs manage permission on the page):

1. Click **Import** and choose a `.npmpro` file (up to 200 MB), then enter its passphrase if it has one.
2. The merge window opens for the page's kind and its linked items. There is no Replace, and users, settings and custom files are never imported from a page.
3. Make the choices as in [Merging](#merging), tick the confirmation and click **Import**.

Added items always belong to you, and a replaced host keeps its owner. What an import refuses or changes:

- If you are not an administrator, an item is refused when it holds a setting only administrators may set, see [Security](Security#hardening-in-npmpro).
- Every import and merge, also by an administrator, is refused when an item holds a value the API would refuse, for example a stream on a port NPMpro listens on itself or with a range wider than 1000 ports (a disabled stream may use such a port).
- A proxy host whose response buffering, or that of one of its custom locations, is not one of the known modes (only a damaged or hand-edited file has such a value) is skipped by a merge or import with the reason **Unknown buffering**; the other items are merged. A full restore of such a file is refused.
- The renewal settings of imported Let's Encrypt certificates are rebuilt for this instance: its own paths and ACME account, without hooks.
- Linked items of a kind you cannot manage are not imported: they are matched with an existing item or their link is cleared (hosts imported without their certificate are served without TLS until you choose one).
- **Replace** is offered only for hosts you may edit. A host you cannot see still blocks its domain, so the clashing item can only be skipped.
