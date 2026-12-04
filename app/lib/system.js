'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { readStatfs } = require('../scanner');

function execText(cmd, args, timeout = 20000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      if (err) resolve('');
      else resolve(String(stdout || ''));
    });
  });
}

function driveLetter(id) {
  const m = String(id || '').match(/^([a-zA-Z]):/);
  return m ? m[1].toUpperCase() : '';
}

async function listDrives() {
  if (process.platform === 'win32') {
    const raw = await execText('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      'Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,VolumeName,Size,FreeSpace,DriveType | ConvertTo-Json -Compress',
    ]);
    let rows = [];
    try {
      const parsed = JSON.parse(raw);
      rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    } catch { rows = []; }
    const drives = rows
      .filter((r) => r && r.DeviceID && (r.DriveType === 2 || r.DriveType === 3 || r.DriveType === 4))
      .map((r) => ({
        id: `${r.DeviceID}\\`,
        label: r.VolumeName ? `${r.DeviceID} ${r.VolumeName}` : `${r.DeviceID} Drive`,
        total: Number(r.Size) || 0,
        free: Number(r.FreeSpace) || 0,
        kind: r.DriveType === 2 ? 'removable' : r.DriveType === 4 ? 'network' : 'fixed',
      }));
    if (drives.length) return drives;
    return [{ id: 'C:\\', label: 'C: Drive', total: 0, free: 0, kind: 'fixed' }];
  }
  const home = os.homedir();
  const drives = [];
  const homeStat = readStatfs(home);
  drives.push({
    id: home,
    label: 'Home',
    total: homeStat ? homeStat.total : 0,
    free: homeStat ? homeStat.free : 0,
    kind: 'home',
  });
  if (home !== '/' && fs.existsSync('/')) {
    const rootStat = readStatfs('/');
    drives.push({
      id: '/',
      label: 'Computer',
      total: rootStat ? rootStat.total : 0,
      free: rootStat ? rootStat.free : 0,
      kind: 'fixed',
    });
  }
  return drives;
}

function defaultDriveId(drives) {
  const c = (drives || []).find((d) => driveLetter(d.id) === 'C');
  return (c || drives[0] || { id: process.platform === 'win32' ? 'C:\\' : os.homedir() }).id;
}

async function mediaType(driveId) {
  if (process.platform !== 'win32') return 'unknown';
  const letter = driveLetter(driveId);
  if (!letter) return 'unknown';
  const raw = await execText('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    `try { (Get-Partition -DriveLetter ${letter} | Get-Disk | Select-Object -First 1 -ExpandProperty MediaType) } catch { '' }`,
  ], 15000);
  const text = raw.trim().toUpperCase();
  if (text.includes('SSD')) return 'ssd';
  if (text.includes('HDD')) return 'hdd';
  if (text.includes('UNSPECIFIED') || !text) {
    const alt = await execText('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      'Get-PhysicalDisk | Select-Object -ExpandProperty MediaType',
    ], 15000);
    const a = alt.toUpperCase();
    if (a.includes('SSD') && !a.includes('HDD')) return 'ssd';
    if (a.includes('HDD') && !a.includes('SSD')) return 'hdd';
  }
  return 'unknown';
}

function statFile(filePath) {
  try {
    const st = fs.statSync(filePath);
    return st.size;
  } catch {
    return 0;
  }
}

function systemFileSizes(driveId) {
  if (process.platform !== 'win32') return { hiberfilBytes: 0, pagefileBytes: 0 };
  const root = path.win32.resolve(driveId || 'C:\\');
  return {
    hiberfilBytes: statFile(path.win32.join(root, 'hiberfil.sys')),
    pagefileBytes: statFile(path.win32.join(root, 'pagefile.sys')),
  };
}

async function loadInstalledApps() {
  if (process.platform !== 'win32') return [];
  const raw = await execText('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    `$paths = @(
      'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
      'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
      'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
    )
    Get-ItemProperty $paths -ErrorAction SilentlyContinue |
      Where-Object { $_.DisplayName } |
      Select-Object DisplayName, InstallLocation, Publisher |
      ConvertTo-Json -Compress`,
  ], 25000);
  let rows = [];
  try {
    const parsed = JSON.parse(raw);
    rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  } catch { rows = []; }
  return rows.map((r) => ({
    name: String(r.DisplayName || '').trim(),
    location: String(r.InstallLocation || '').trim(),
    publisher: String(r.Publisher || '').trim(),
  })).filter((r) => r.name);
}

module.exports = { listDrives, defaultDriveId, mediaType, systemFileSizes, loadInstalledApps, driveLetter };
