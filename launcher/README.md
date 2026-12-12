# launcher/

`embarjo` starts the app from the portable folder (OPS-01 to OPS-04, NFR-10, C-13).
`Embarjo.cmd` in the folder runs it with the folder's own Python.

| Command | Does |
|---|---|
| `embarjo` | Starts the service on `127.0.0.1:8743` if it is not running, then opens the browser at `/app/`. If our service is already running it only opens the browser. If another program holds the port it names that program and exits; it never uses another port (NFR-10). |
| `embarjo --restore-backup [FILE]` | Rollback: puts back the newest (or the named) `user.sqlite` backup. Then start the previous version's folder. |
| `embarjo --reset-browser-data` | Opens the app with a request to delete its browser storage; then import the pre-upgrade export (FR-15). |
| `embarjo --no-browser` | Starts the service only. |

Settings come from `embarjo-settings.toml` in the app folder (`config.py` lists the keys;
the folder carries `embarjo-settings.example.toml`). On the first start of a new version
the launcher copies `user.sqlite` into `<user data>/backups/` before the service migrates
it (`upgrade.py`).

The folder itself is built by `tools/release/build_portable.py`.
