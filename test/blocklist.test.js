'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { inspect } = require('../app/lib/blocklist');

const scanRoot = 'C:\\';

test('windows and program files can never be deleted', () => {
  for (const p of [
    'C:\\Windows',
    'C:\\Windows\\System32\\notepad.exe',
    'C:\\Windows\\Temp\\junk.tmp',
    'C:\\Program Files\\App\\app.exe',
    'C:\\Program Files (x86)\\Old\\left.dll',
    'C:\\ProgramData\\Microsoft\\Windows\\Start Menu',
    'C:\\System Volume Information\\tracking.log',
    'C:\\$Recycle.Bin\\S-1\\file',
  ]) {
    const info = inspect(p, { scanRoot });
    assert.equal(info.blocked, true, p);
    assert.equal(info.canDelete, false, p);
  }
});

test('pagefile and hiberfil are advice only', () => {
  for (const p of ['C:\\pagefile.sys', 'C:\\hiberfil.sys', 'C:\\swapfile.sys']) {
    const info = inspect(p, { scanRoot });
    assert.equal(info.blocked, true, p);
    assert.match(info.reason, /never deleted/i);
  }
});

test('the drive, Users, and profile roots stay, children can be reviewed', () => {
  assert.equal(inspect('C:\\', { scanRoot }).blocked, true);
  assert.equal(inspect('C:\\Users', { scanRoot }).rootOnly, true);
  assert.equal(inspect('C:\\Users\\Alex', { scanRoot }).rootOnly, true);
  assert.equal(inspect('C:\\Users\\Alex').canDelete, false);
  const downloads = inspect('C:\\Users\\Alex\\Downloads', { scanRoot });
  assert.equal(downloads.rootOnly, true);
  assert.equal(downloads.canDelete, false);
  const file = inspect('C:\\Users\\Alex\\Downloads\\old.exe', { scanRoot });
  assert.equal(file.canDelete, true, 'a file inside Downloads is not the folder itself');
  const temp = inspect('C:\\Users\\Alex\\AppData\\Local\\Temp\\log.txt', { scanRoot });
  assert.equal(temp.canDelete, true);
  assert.equal(inspect('C:\\Users\\Alex\\AppData\\Local', { scanRoot }).rootOnly, true);
});

test('dot-dot cannot escape the blocklist', () => {
  const sneaky = inspect('C:\\Users\\Alex\\..\\..\\Windows\\System32\\cmd.exe', { scanRoot });
  assert.equal(sneaky.blocked, true);
  const back = inspect('C:\\Windows\\..\\Users\\Alex\\notes.txt', { scanRoot });
  assert.equal(back.blocked, false);
  assert.equal(back.canDelete, true);
});

test('a sample drive root uses the same names', () => {
  const root = '/tmp/sample/C';
  assert.equal(inspect(`${root}/Windows/System32`, { scanRoot: root }).blocked, true);
  assert.equal(inspect(`${root}/Users/Alex`, { scanRoot: root }).rootOnly, true);
  assert.equal(inspect(`${root}/Users/Alex/AppData/Local/npm-cache`, { scanRoot: root }).canDelete, true);
  assert.equal(inspect('/etc/passwd', { scanRoot: root }).blocked, true);
});

test('posix system folders are blocked and odd paths do not throw', () => {
  assert.equal(inspect('/usr/bin/bash').blocked, true);
  assert.equal(inspect('/home/alex/Downloads/a.bin', { home: '/home/alex' }).canDelete, true);
  assert.equal(inspect('/home/alex', { home: '/home/alex' }).rootOnly, true);
  assert.doesNotThrow(() => inspect(''));
  assert.doesNotThrow(() => inspect(null));
  assert.equal(inspect('not a path').blocked, false);
});
