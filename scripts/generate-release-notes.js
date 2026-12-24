#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..');

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeTagAndVersion(inputVersion) {
  const cleaned = String(inputVersion || '').trim();
  const baseVersion = cleaned.replace(/^refs\/tags\//i, '').replace(/^v/i, '');
  if (!baseVersion) {
    throw new Error('A version or tag argument (e.g. v1.0.39-r) is required');
  }
  return {
    version: baseVersion,
    tagName: `v${baseVersion}`,
  };
}

function stripHorizontalRuleEnd(lines) {
  const out = [...lines];
  while (out.length > 0 && (out[out.length - 1].trim() === '' || /^---+$/.test(out[out.length - 1].trim()))) {
    out.pop();
  }
  while (out.length > 0 && out[0].trim() === '') {
    out.shift();
  }
  return out;
}

function formatChangelogLines(lines) {
  const out = [];
  for (const rawLine of stripHorizontalRuleEnd(lines)) {
    const trimmed = rawLine.trim();
    if (/^###\s+/.test(trimmed)) {
      out.push(`#### ${trimmed.replace(/^###\s+/, '')}`);
    } else {
      out.push(rawLine);
    }
  }
  return out.join('\n').trim();
}

function findSectionLines(content, headingRegex) {
  const lines = String(content || '').split(/\r?\n/);
  const captured = [];
  let inSection = false;
  for (const line of lines) {
    if (!inSection) {
      if (headingRegex.test(line)) {
        inSection = true;
      }
      continue;
    }
    if (/^##\s+/.test(line) || /^---+$/.test(line.trim())) {
      break;
    }
    captured.push(line);
  }
  return inSection ? captured : null;
}

function extractChangelogEntry(changelogContent, inputVersion) {
  const { version } = normalizeTagAndVersion(inputVersion);
  const candidates = [version];
  const revMatch = version.match(/^(\d+\.\d+\.\d+-r)\d+$/i);
  if (revMatch) {
    candidates.push(revMatch[1]);
  }

  for (const candidate of candidates) {
    const re = new RegExp(`^##\\s+\\[?v?${escapeRegex(candidate)}\\]?(?:\\s|$|[-–—])`, 'i');
    const captured = findSectionLines(changelogContent, re);
    if (captured) {
      const formatted = formatChangelogLines(captured);
      if (/^\s*[-*]\s+/m.test(formatted)) {
        return formatted;
      }
    }
  }
  return null;
}

function extractReleaseDocEntry(releaseDocContent, inputVersion) {
  const { version } = normalizeTagAndVersion(inputVersion);
  const lines = String(releaseDocContent || '').split(/\r?\n/);
  const headingRe = new RegExp(`^###\\s+Release\\s+v?${escapeRegex(version)}(?:\\s|$|\\()`, 'i');

  const captured = [];
  let inSection = false;
  for (const line of lines) {
    if (!inSection) {
      if (headingRe.test(line)) {
        inSection = true;
      }
      continue;
    }
    if (/^###\s+Release\s+/i.test(line) || /^---+$/.test(line.trim())) {
      break;
    }
    captured.push(line);
  }

  if (!inSection) {
    return null;
  }

  const filtered = [];
  let skipIndentedBlock = false;
  for (const line of stripHorizontalRuleEnd(captured)) {
    if (/^-\s+\*\*(Release Tag|Official Linux Packages & Checksums)/i.test(line.trim())) {
      skipIndentedBlock = true;
      continue;
    }
    if (skipIndentedBlock) {
      if (/^\s+-\s+/.test(line) || line.trim() === '') {
        continue;
      }
      skipIndentedBlock = false;
    }
    filtered.push(line);
  }

  const formatted = filtered.join('\n').trim();
  return /^\s*[-*]\s+/m.test(formatted) ? formatted : null;
}

function extractGitLogBullets(cwd = REPO_ROOT, currentTag = '') {
  try {
    const tagsRaw = execFileSync('git', ['tag', '--sort=-v:refname', '--list', 'v*'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const tags = tagsRaw ? tagsRaw.split(/\r?\n/).filter(Boolean) : [];
    const prevTag = tags.find((tag) => tag.toLowerCase() !== String(currentTag).toLowerCase());
    const range = prevTag ? `${prevTag}..HEAD` : 'HEAD~15..HEAD';

    let logRaw = '';
    try {
      logRaw = execFileSync('git', ['log', range, '--no-merges', '--pretty=format:%s'], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      logRaw = execFileSync('git', ['log', '-n', '10', '--no-merges', '--pretty=format:%s'], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    }

    const subjects = logRaw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 25);

    if (subjects.length > 0) {
      return subjects.map((subject) => `- ${subject}`).join('\n');
    }
  } catch {
    // Ignore git lookup errors outside a git repository
  }
  return null;
}

function parseChecksums(checksumsContent) {
  const entries = [];
  for (const rawLine of String(checksumsContent || '').split(/\r?\n/)) {
    const match = rawLine.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (!match) continue;
    entries.push({
      sha256: match[1].toLowerCase(),
      file: path.basename(match[2].trim()),
    });
  }
  return entries;
}

function buildReleaseNotes({
  version,
  changelogPath = path.join(REPO_ROOT, 'CHANGELOG.md'),
  releaseDocPath = path.join(REPO_ROOT, 'docs', 'RELEASE.md'),
  checksumsPath = '',
  cwd = REPO_ROOT,
} = {}) {
  const pkgPath = path.join(cwd, 'package.json');
  const fallbackVersion = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version : '';
  const { version: bareVersion, tagName } = normalizeTagAndVersion(version || process.env.GITHUB_REF_NAME || fallbackVersion);

  let changelogBullets = null;
  if (changelogPath && fs.existsSync(changelogPath)) {
    changelogBullets = extractChangelogEntry(fs.readFileSync(changelogPath, 'utf8'), bareVersion);
  }
  if (!changelogBullets && releaseDocPath && fs.existsSync(releaseDocPath)) {
    changelogBullets = extractReleaseDocEntry(fs.readFileSync(releaseDocPath, 'utf8'), bareVersion);
  }
  if (!changelogBullets) {
    changelogBullets = extractGitLogBullets(cwd, tagName);
  }
  if (!changelogBullets) {
    changelogBullets = `- Maintenance, security, and packaging updates for ${tagName}.`;
  }

  let checksumSection = '';
  if (checksumsPath && fs.existsSync(checksumsPath)) {
    const parsed = parseChecksums(fs.readFileSync(checksumsPath, 'utf8'));
    if (parsed.length > 0) {
      checksumSection = `\n### Package Checksums (SHA-256)\n${parsed
        .map((entry) => `- \`${entry.file}\`: \`${entry.sha256}\``)
        .join('\n')}\n`;
    }
  }

  return [
    `## Brave Music ${tagName}`,
    '',
    'Official Linux (`amd64`) release built with CastLabs Electron (`45.5.0+wvcus` + Widevine CDM) and Rust core library (`crates/brave-music-core`).',
    '',
    '### Changelogs',
    '',
    changelogBullets,
    checksumSection ? checksumSection.trimEnd() : null,
    '',
    '### Installation',
    '- **Debian / Ubuntu (`.deb`)**:',
    '  ```bash',
    `  sudo apt install ./brave-music_${bareVersion}_amd64.deb`,
    '  ```',
    '- **Ubuntu Snap Store**:',
    '  ```bash',
    '  sudo snap install brave-music',
    '  ```',
    '- **Standalone Snap (`.snap`)**:',
    '  ```bash',
    `  sudo snap install --dangerous ./brave-music_${bareVersion}_amd64.snap`,
    '  ```',
    '',
  ]
    .filter((line) => line !== null)
    .join('\n');
}

function parseArgs(argv) {
  const opts = {
    version: '',
    changelogPath: path.join(REPO_ROOT, 'CHANGELOG.md'),
    releaseDocPath: path.join(REPO_ROOT, 'docs', 'RELEASE.md'),
    checksumsPath: '',
    outPath: '',
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--changelog' && argv[i + 1]) {
      opts.changelogPath = path.resolve(argv[++i]);
    } else if (arg === '--release-doc' && argv[i + 1]) {
      opts.releaseDocPath = path.resolve(argv[++i]);
    } else if (arg === '--checksums' && argv[i + 1]) {
      opts.checksumsPath = path.resolve(argv[++i]);
    } else if (arg === '--out' && argv[i + 1]) {
      opts.outPath = path.resolve(argv[++i]);
    } else if (!arg.startsWith('-') && !opts.version) {
      opts.version = arg;
    }
  }
  return opts;
}

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  const markdown = buildReleaseNotes(opts);
  if (opts.outPath) {
    fs.writeFileSync(opts.outPath, markdown, 'utf8');
  } else {
    process.stdout.write(markdown);
  }
}

module.exports = {
  buildReleaseNotes,
  extractChangelogEntry,
  extractReleaseDocEntry,
  extractGitLogBullets,
  normalizeTagAndVersion,
  parseChecksums,
};
