'use strict';

const { formatBytes } = require('./format');

function driveAdvice({ media, hiberfilBytes, pagefileBytes } = {}) {
  const kind = media === 'ssd' || media === 'hdd' ? media : 'unknown';
  const optimize = kind === 'ssd'
    ? 'This drive is an SSD. Windows Optimize Drives should TRIM it, not defragment it. I only open Windows’ own tool after you say so.'
    : kind === 'hdd'
      ? 'This drive is a hard disk. Windows Optimize Drives can defragment it. I only open Windows’ own tool after you say so.'
      : 'I could not tell whether this drive is an SSD or a hard disk. Windows Optimize Drives knows the difference: TRIM for an SSD, defrag only for a hard disk. I only open it after you say so.';
  const hiber = Number(hiberfilBytes) > 0
    ? `hiberfil.sys is about ${formatBytes(hiberfilBytes)}. It powers Fast Startup and hibernate. I will not delete it. Windows can remove it if you turn hibernate off.`
    : 'hiberfil.sys powers Fast Startup and hibernate. I will not delete it. If it is large, Windows can remove it when hibernate is turned off.';
  const page = Number(pagefileBytes) > 0
    ? `pagefile.sys is about ${formatBytes(pagefileBytes)}. It is Windows virtual memory. Leave it alone.`
    : 'pagefile.sys is Windows virtual memory. Leave it alone. Changing it belongs in Windows settings, not in a cleaner.';
  return {
    media: kind,
    optimize,
    storageSense: 'Storage Sense is Windows’ own cleaner for temporary files. I only open its settings after you say so.',
    hiberfil: hiber,
    pagefile: page,
    hiberfilBytes: Number(hiberfilBytes) > 0 ? hiberfilBytes : 0,
    pagefileBytes: Number(pagefileBytes) > 0 ? pagefileBytes : 0,
  };
}

module.exports = { driveAdvice };
