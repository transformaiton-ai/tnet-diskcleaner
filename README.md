# TNet Disk Cleaner

**See what’s full. Clear the caches. Put it back if you miss it.**

A free disk cleaner with ALO, a robot who explains each folder in plain words. From [Transformaiton.net](https://www.transformaiton.net/tools/tnet-diskcleaner).

![TNet Disk Cleaner after a scan, with the folder map and the safe pile](docs/overview.png)

## Install

Paste this into Claude Code, Codex, Cursor, Gemini CLI, ChatGPT or another AI coding assistant:

```
Setup github.com/transformaiton-ai/tnet-diskcleaner
```

Your assistant follows [AGENTS.md](AGENTS.md): it downloads the app, puts a shortcut on your Desktop and opens it.

Or install it yourself:

- **Windows** (PowerShell):

  ```
  irm https://raw.githubusercontent.com/transformaiton-ai/tnet-diskcleaner/main/install.ps1 | iex
  ```

- **macOS / Linux** (Terminal):

  ```
  curl -fsSL https://raw.githubusercontent.com/transformaiton-ai/tnet-diskcleaner/main/install.sh | bash
  ```

## How it works

- **Pick a drive** (C: on Windows) and press **Scan**. The scan runs on several workers at once and shows ALO’s progress while it goes. It reads names and sizes only. It never opens a file.
- **The map:** a sunburst, or a treemap, that you can click into. Colors group video, pictures, installers, archives, virtual disks, dev caches (node_modules, npm, pip), AI caches (Claude and Cursor), browser caches and Windows itself.
- **Definitely safe** is one pile of regenerating caches and temporary files, with a size in GB. It does not include your documents, downloads or Windows.
- **The tour** walks the big folders from largest to smallest, one card at a time. ALO says what it is and which app it belongs to. You pick **Keep**, **Delete** or **Back up then remove**.
- **Nothing happens twice by accident.** Each item needs its own yes, and a final confirmation. Practice mode (the switch in the title bar) lists every step and touches nothing.
- **Delete** sends the item to the Recycle Bin. **Back up** moves it to a folder you pick, which can be a OneDrive or Google Drive folder, or zips it. A list records the original path, size, date and where the backup went.
- **Restore** searches that list and puts one item back, or everything.
- **Drive advice:** the app says whether the drive is an SSD or a hard disk. It recommends Windows Optimize Drives (TRIM for an SSD, defragment only for a hard disk) and Storage Sense, and opens them only after you agree. hiberfil.sys and pagefile.sys are shown as advice. They are never deleted.
- **Smarter notes:** press **Ask your assistant**. The app writes a summary of names and sizes (never file contents) and copies a prompt. Your assistant writes `recommendations.json`. The app reads it and shows the notes on the tour. There is no API key.

| | |
|---|---|
| ![ALO explains one folder](docs/tour.png) | ![The restore list](docs/restore.png) |
| One folder at a time | Everything that moved, and how to put it back |
| ![ALO carrying files to the bin](docs/shredder.png) | ![You freed space](docs/celebrate.png) |
| ALO takes the approved items to the bin | Then the count of what you freed |

## Safety

- Protected paths can never be deleted: Windows, Program Files, the drive itself, user-folder roots (your user folder, Desktop, Documents, Downloads and AppData themselves), and hiberfil.sys, pagefile.sys and swapfile.sys.
- The default for a real delete is the Recycle Bin, not a permanent shred.
- Leftovers are guessed by comparing folder names with the apps in the Windows uninstall list. If that list can’t be read, nothing is called a leftover.
- A folder inside another safe folder is counted once.

## Updates

Click **UPDATE** beside Help in the full desktop window. The button turns yellow when a newer version is available. Choose **Update and restart** or **Later**. Finish any active work before restarting.

The installed app checks its public GitHub version on startup and once a day while open. No task content, usage history, scan results or account credentials are sent to GitHub. It downloads app files from one commit and checks their Git blob hashes before replacing the installed copy. Local user data stays in place. The previous app files remain under `~/.transformaiton/updates` for recovery.

Already using an older version without the button? Run the setup command above once. Repeat setup if the shared Electron runtime changes. Browser previews and source checkouts cannot replace local desktop files.

## Privacy

- The scan stays on your computer. The desktop app checks GitHub for updates.
- No analytics, no tracking, no accounts. No AI API key.
- The summary for your assistant is metadata: paths, sizes and labels. Not file contents.
- The only links to us are Help and “Made by TransformAItion”. They open our website in your browser, and only when you click them.
- Open source (MIT).

## Requirements

Windows 10 or 11. macOS 12+ and Linux can run the app and the scan will not crash, but Optimize Drives, Storage Sense and the uninstall list are Windows-only.

Help: [transformaiton.net/tools/tnet-diskcleaner](https://www.transformaiton.net/tools/tnet-diskcleaner)

## Uninstall

- Windows:

  ```
  powershell -NoProfile -ExecutionPolicy Bypass -File "%USERPROFILE%\.transformaiton\apps\tnet-diskcleaner\install.ps1" -Uninstall
  ```

- macOS / Linux:

  ```
  bash ~/.transformaiton/apps/tnet-diskcleaner/install.sh --uninstall
  ```

Or ask your AI assistant to "uninstall TNet Disk Cleaner".

## For developers

- `app/`: the Electron app. It has no npm dependencies.
  - `main.js` and `preload.js`: the window
  - `scanner/`: worker threads that walk the drive
  - `lib/`: the classifier, the blocklist, the restore list and the assistant summary
  - `web/`: the page
- `app/tnet.js`: shared by every TNet tool. It handles the app’s name and identity, the Start Menu entry, start at login, and links to our website.
- `install.ps1` / `install.sh`: the shared TNet installer. It reads `tnet.json`.
- Tests (no install needed):

  ```
  node --test
  ```

- To run from source on Windows, after any TNet tool has installed the shared runtime:

  ```
  %USERPROFILE%\.transformaiton\runtime\electron-v45.6.0-win32-x64\electron.exe app
  ```

## About

TNet Disk Cleaner is one of the free AI tools from [Transformaiton](https://www.transformaiton.net). See them all at [transformaiton.net/tools](https://www.transformaiton.net/tools).

Transformaiton also makes [AdvertiseRobot.com](https://advertiserobot.com): an AI marketing team that never sleeps.
