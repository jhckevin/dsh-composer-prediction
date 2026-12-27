# Updates and recovery

[简体中文](../updates.zh-CN.md)

Open **Settings → Composer Prediction → Updates and recovery**. Checks run at first connection, after a host or plugin version change, and on subsequent launches at least 24 hours after the last check. No timer or model request is involved. Manual checks remain available when automatic checks are off.

DSH queries its configured registry for npm installations. Recommendations exclude incompatible, deprecated and prerelease versions. A given combination of host, plugin, target and diagnostic state is shown once. Network errors keep the current version.

**Back up and review** rechecks the target, pauses new predictions, drains pending requests and verifies a local snapshot before opening DSH. Check the version and source there and confirm installation. If cancelled, resume immediately or let the pause expire after 10 minutes. Updating directly in DSH bypasses preparation.

Startup checks protect the live path and history access independently. Missing input actions disable insertion. If DSH refuses to load an old plugin, use DSH or the Windows installer directly.

Snapshots are also taken before opening existing data on version migration. See `~/.dsh/plugins-data/composer-prediction/update-backups/<id>` by default. These private files include profiles, settings, instructions, exclusions, state, cached drafts and ledgers. Each SQLite backup is checked separately. Keep them private and clean up when appropriate.

DSH may reinstall the previous version if a hot update fails. To recover data, exit DSH, preserve the current folder and verify the hashes in `manifest.json`. Restore verified files into a clean folder with a compatible plugin. Never mix in stale SQLite WAL/SHM files or use incomplete `.partial-` directories. Later usage is not merged automatically.
