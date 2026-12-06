# TNet Disk Cleaner: setup instructions for AI assistants

You are an AI coding assistant (Claude Code, Codex, Cursor, Gemini CLI, ChatGPT or similar). When the user says **"setup"** or **"install"**, or gives you this repository's address (`github.com/transformaiton-ai/tnet-diskcleaner`), install TNet Disk Cleaner on their computer with the steps below.

Do every step yourself. Never ask the user to type a command. Don't ask questions unless a step fails.

## What you are installing

TNet Disk Cleaner is a free, open-source (MIT) desktop app from [Transformaiton.net](https://www.transformaiton.net/tools/tnet-diskcleaner). ALO, a friendly robot, helps the user see what is using a drive and clear regenerating caches. The user:

- picks a drive and scans it
- sees a map of folders, file types and the largest files
- cleans only what they approve, into the Recycle Bin or a backup folder
- can restore from the list the app keeps

The scan reads names and sizes only. It never reads file contents. Nothing is deleted unless the user approves that item and confirms. Practice mode changes nothing.

No analytics, no tracking, no accounts. The app does not call an AI API. When the user wants a smarter pass, you do it, from a metadata summary, as described under "Smarter analysis".

## Steps

1. **Get the files.** If your current folder is already this repository (it has `tnet.json`), use it. Otherwise clone it into a temporary folder:

   ```
   git clone --depth 1 https://github.com/transformaiton-ai/tnet-diskcleaner
   ```

   The canonical address is `github.com/transformaiton-ai/tnet-diskcleaner`. If that clone fails because the repository is still being moved, clone `https://github.com/RoyalDahan/tnet-diskcleaner` instead and continue with the same steps.

2. **Run the installer** from the repository folder, in the foreground, with a timeout of at least 10 minutes. The first TNet tool on a computer downloads a 110 MB runtime.
   - Windows: `powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1`
   - macOS or Linux: `bash install.sh`

   The installer:
   - downloads the runtime the first time: Electron, from Electron's official GitHub releases, checksum-verified, shared by every TNet tool
   - copies the app to `~/.transformaiton/apps/tnet-diskcleaner`
   - puts a shortcut on the Desktop and opens the app

   It needs no admin rights, and it is safe to run again.

3. **Check the output.** It ends with "TNet Disk Cleaner 1.0.0 is installed." and "TNet Disk Cleaner is running." If it says the app did not start, ask the user to double-click **TNet Disk Cleaner** on their Desktop.

4. **Tell the user** what the installer printed under "Tell the user:". Keep it short and in your own words.

5. **Clean up.** Delete the temporary clone if you made one. The installed app doesn't need it.

## If something goes wrong

- **"running scripts is disabled"**: install.ps1 was run without `-ExecutionPolicy Bypass`. Use the exact command above.
- **A download fails**: check the internet connection and run step 2 again.
- **The scan skips a lot of folders**: those are folders Windows did not let the app read. The rest of the scan is still usable. Do not ask the user to turn off antivirus or grant admin rights.
- **They are afraid something was deleted**: Practice mode is the switch in the title bar. With it on, the app only describes what it would do. The Restore tab lists every real action.

## Smarter analysis

When the user asks you to analyze their disk, the scan, or "make it smarter", do this and nothing else with their files:

1. Read the metadata summary. After a scan it is written to:
   - Windows: `%APPDATA%\TNet Disk Cleaner\ai\scan-summary.json`
   - macOS: `~/Library/Application Support/TNet Disk Cleaner/ai/scan-summary.json`
   - Linux: `~/.config/TNet Disk Cleaner/ai/scan-summary.json`

   The app also shows this path when they press **Ask your assistant**. If the file is missing, ask them to scan once and press that button. Do not invent a scan.

2. The summary is names, sizes and labels only. **Do not open the files it names. Do not read file contents. Do not hash them. Do not upload them.**

3. Write `recommendations.json` in that same `ai` folder (next to the summary). Shape:

   ```json
   {
     "version": 1,
     "summary": "One or two plain sentences about the drive.",
     "items": [
       { "path": "C:\\full\\path\\from\\the\\summary", "bucket": "review", "confidence": 0.9, "reason": "Why, in one sentence a person of any age can follow." }
     ]
   }
   ```

   `bucket` is `safe`, `review` or `keep`. Use `safe` only for regenerating caches and temp. Use `keep` for anything a person might still want, and for anything you are unsure about. The app ignores any note that would mark Windows, Program Files, a user-folder root, hiberfil.sys or pagefile.sys as safe.

4. Tell the user the notes are ready and that TNet Disk Cleaner will show them. Do not delete anything yourself.

## Update

Run setup again (steps 1 to 3). The restore list and settings are kept.

## Uninstall

- Windows: run `install.ps1 -Uninstall`, either from this repository or from the installed copy:

  ```
  powershell -NoProfile -ExecutionPolicy Bypass -File "%USERPROFILE%\.transformaiton\apps\tnet-diskcleaner\install.ps1" -Uninstall
  ```

- macOS or Linux:

  ```
  bash ~/.transformaiton/apps/tnet-diskcleaner/install.sh --uninstall
  ```

## About

Made by [Transformaiton](https://www.transformaiton.net). More free tools: https://www.transformaiton.net/tools

## Desktop updates

For an installed copy with UPDATE beside Help, use that button for normal updates. Older versions or a changed Electron runtime require the standard installer. Release a stable update by increasing both tnet.json and app/package.json to the same numeric major.minor.patch version in one commit on main. Keep app/updater.cjs and the preload button in future versions. Run node --test tests/updater.test.cjs before publishing.
