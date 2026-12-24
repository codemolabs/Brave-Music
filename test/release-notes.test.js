'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  buildReleaseNotes,
  extractChangelogEntry,
  extractReleaseDocEntry,
  parseChecksums,
} = require('../scripts/generate-release-notes');

const REPO_ROOT = path.resolve(__dirname, '..');

test('extractChangelogEntry extracts current v1.0.39-r bullets from CHANGELOG.md', () => {
  const changelog = fs.readFileSync(path.join(REPO_ROOT, 'CHANGELOG.md'), 'utf8');
  const section = extractChangelogEntry(changelog, 'v1.0.39-r');
  assert.ok(section, 'expected v1.0.39-r section');
  assert.match(section, /#### Security/);
  assert.match(section, /- \*\*Removed Bundled `musikcubed` Network Exposure/);
  assert.doesNotMatch(section, /1\.0\.38-r/);
});

test('extractChangelogEntry keeps multi-section bullets without leaking adjacent versions', () => {
  const changelog = fs.readFileSync(path.join(REPO_ROOT, 'CHANGELOG.md'), 'utf8');
  const section = extractChangelogEntry(changelog, 'v1.0.19-r9');
  assert.ok(section, 'expected v1.0.19-r9 to match 1.0.19-r entry');
  assert.match(section, /#### Added/);
  assert.match(section, /#### Fixed/);
  assert.doesNotMatch(section, /1\.0\.18/);
});

test('extractReleaseDocEntry falls back to docs/RELEASE.md bullets cleanly', () => {
  const releaseDoc = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'RELEASE.md'), 'utf8');
  const entry = extractReleaseDocEntry(releaseDoc, 'v1.0.38-r');
  assert.ok(entry, 'expected v1.0.38-r entry from RELEASE.md');
  assert.match(entry, /- \*\*Ubuntu Snap Standalone Browser Authentication/);
  assert.doesNotMatch(entry, /Release Tag/);
  assert.doesNotMatch(entry, /SHA-256:/);
});

test('buildReleaseNotes includes Changelogs bullets, checksums, and installation steps', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-rel-notes-'));
  try {
    const sumsPath = path.join(tmpDir, 'SHA256SUMS.txt');
    const fakeDebSha = 'a'.repeat(64);
    const fakeSnapSha = 'b'.repeat(64);
    fs.writeFileSync(
      sumsPath,
      `${fakeDebSha}  brave-music_1.0.39-r_amd64.deb\n${fakeSnapSha}  brave-music_1.0.39-r_amd64.snap\n`,
      'utf8'
    );

    const parsed = parseChecksums(fs.readFileSync(sumsPath, 'utf8'));
    assert.equal(parsed.length, 2);

    const notes = buildReleaseNotes({
      version: 'v1.0.39-r',
      checksumsPath: sumsPath,
    });
    assert.match(notes, /^## Brave Music v1\.0\.39-r/m);
    assert.match(notes, /^### Changelogs$/m);
    assert.match(notes, /^- \*\*Removed Bundled `musikcubed` Network Exposure/m);
    assert.match(notes, /^### Package Checksums \(SHA-256\)$/m);
    assert.match(notes, new RegExp(fakeDebSha));
    assert.match(notes, /sudo apt install \.\/brave-music_1\.0\.39-r_amd64\.deb/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildReleaseNotes falls back cleanly when a future version is not yet in CHANGELOG or RELEASE doc', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-rel-empty-'));
  try {
    const emptyChangelog = path.join(tmpDir, 'CHANGELOG.md');
    const emptyReleaseDoc = path.join(tmpDir, 'RELEASE.md');
    fs.writeFileSync(emptyChangelog, '# Changelog\n', 'utf8');
    fs.writeFileSync(emptyReleaseDoc, '# Release Notes\n', 'utf8');

    const notes = buildReleaseNotes({
      version: 'v9.9.9-r',
      changelogPath: emptyChangelog,
      releaseDocPath: emptyReleaseDoc,
      cwd: tmpDir,
    });
    assert.match(notes, /^### Changelogs$/m);
    assert.match(notes, /^- Maintenance, security, and packaging updates for v9\.9\.9-r\.$/m);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
