# Vesper Viewers

Open **Vesper Viewers** on the registered Windows account. The app refreshes every 15 seconds while visible. Choose **Refresh** to check immediately. Minimize or close it to stop polling. A sleeping service can take a little time to wake up. A failed request clears the display so old counts never look live.

**Watching now** counts active playback. **Online** counts active browsers, including those browsing, loading or paused. Several tabs of one browser count once. Playing takes priority. The same nickname on separate browsers appears on separate rows. The numbers beside repeated names distinguish the rows in this snapshot. They are not account IDs. Guests choose their names freely.

The website reports its current activity only. A browser that closes without sending a final update drops off after 90 seconds. The service keeps everything in process memory. It has no playback history, and the reader writes no viewer list to disk.

## Windows build and recovery

Run `.\owner\build.ps1 -Verify` from the repository root in Windows PowerShell. This creates the standalone reader under `release` and runs a sample WPF rendering check. Add `-Install` to copy the reader into the registered account’s local app folder and create a Start menu shortcut. The Windows player installer and website omit the reader. The reader has a fixed HTTPS endpoint and never follows redirects. Running the reader with `--check` exits with 0 for a successful report, 2 for missing credentials, 3 for denied access or an unavailable route, and 4 for connection or other errors.

The owner credential is a random 32-byte value generated on the owner's PC. Only its SHA-256 verifier is deployed as `server/owner.sha256`. Windows protects the original in `%LOCALAPPDATA%\Vesper\Owner\viewers.dat` using [DPAPI with CurrentUser scope](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.dataprotectionscope). Keep the Windows account private. Anyone running programs as this user has its access. Copying the executable to a different account does not grant access.

To replace a lost credential, run `.\owner\provision.ps1 -Rebind` on the new owner account and deploy the new verifier. This revokes the old key when the API updates. Only the verifier belongs in source control. An optional `VIEWER_TOKEN_SHA256` server variable overrides the file and must be rotated separately if set. `VIEWER_ORIGINS` can restrict writes to a comma-separated set of site origins.

The reader submits its credential in the Authorization header. The report accepts no browser-origin requests and has no browser UI or public CORS responses. The separate presence endpoint accepts reports and returns no viewer data.
