# System Settings (Local) for Alfred

Type `settings` to browse the catalog, or add a query such as `settings full disk`,
`settings keyboard shortcuts`, `settings night shift`, or `settings remote login`.
Return opens the selected page. Tab completes its name; Command-C copies its URL.
The original direct keywords remain available. Additional direct keywords include
`menu bar`, `applecare`, `device management`, `full disk access`, `screen recording`,
`input monitoring`, `keyboard shortcuts`, `filevault`, and `firewall`.

Entries open settings pages; they do not change a setting or grant a permission.
For controls on a shared page, macOS may reveal or highlight the control instead
of opening a separate sheet. Some pages require supported hardware or an account.
Close an existing System Settings sheet before opening another destination;
macOS can ignore navigation requests while a modal sheet is open.
Firewall opens Network and explicitly asks you to choose Firewall there, because
the current macOS ignores its old deep links. Searching DNS, proxies, or TCP/IP
finds Network, where you can choose the relevant service.
The catalog targets this Mac's current macOS; private navigation anchors can change
after an OS upgrade and should be checked before adding or updating entries.

This is an independently maintained local workflow. It has its own bundle ID and
no website/update-feed registration. It remains inside the existing Alfred
preferences location and follows that location's normal synchronization.

## Local maintenance

In the source directory, edit `catalog.json`, then run:

```sh
/usr/bin/python3 build.py
/usr/bin/python3 -m unittest discover -s tests -v
```

Import the resulting `System Settings Local.alfredworkflow` to update the local
workflow. Runtime uses Alfred's native matching and Open URL action, plus macOS
`cat` to read a static JSON catalog. It needs no network service or third-party
runtime. Python is used only to build and test the package.

The catalog is the source of truth for destinations, search aliases, and direct
keywords. `bundle_source` and `anchor_source` record the installed macOS metadata
used to identify a destination. A listed search anchor is evidence of an intended
route; actual UI navigation must also be checked for changed macOS behavior.

The original installation is preserved outside Alfred in `backup/`. To restore
it, remove the local workflow in Alfred and import the original backup package;
the different identities intentionally do not overwrite each other on import.

Based on the original System Settings workflow by Vítor Galvão / Alfred,
with its existing icons and keyword coverage retained for this private local
adaptation. Original project: https://github.com/alfredapp/system-settings-workflow/.
