#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const { buildReleaseNotes } = require('./generate-release-notes');

function requestWithRedirect(method, urlStr, { token = '', headers = {}, body = null, redirectsLeft = 5 } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const reqHeaders = {
      'User-Agent': 'brave-music-release-sync',
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...headers,
    };
    if (token && url.hostname === 'api.github.com') {
      reqHeaders.Authorization = `Bearer ${token}`;
    }

    const req = https.request(url, { method, headers: reqHeaders }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
          const nextUrl = new URL(res.headers.location, url).toString();
          resolve(
            requestWithRedirect('GET', nextUrl, {
              token,
              headers: { Accept: reqHeaders.Accept || '*/*' },
              redirectsLeft: redirectsLeft - 1,
            })
          );
          return;
        }
        resolve({
          status: res.statusCode || 0,
          text: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });

    req.on('error', reject);
    if (body) {
      req.write(body);
    }
    req.end();
  });
}

async function syncReleaseNotes() {
  const token = String(process.env.GH_TOKEN || '').trim();
  const repo = String(process.env.GITHUB_REPO || '').trim();
  if (!token || !repo) {
    throw new Error('GH_TOKEN and GITHUB_REPO environment variables are required');
  }

  const pkgVer = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8')).version;
  const rawTag = String(process.env.INPUT_TAG || `v${pkgVer}`).trim();
  if (!/^v\d+\.\d+\.\d+(-[a-z0-9.]+)?$/i.test(rawTag)) {
    throw new Error(`Invalid release tag format: ${rawTag}`);
  }

  const tagApiUrl = `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(rawTag)}`;
  const relRes = await requestWithRedirect('GET', tagApiUrl, { token });
  if (relRes.status === 404) {
    console.log(`No published GitHub release exists for ${rawTag}; skipping sync.`);
    return;
  }
  if (relRes.status < 200 || relRes.status >= 300) {
    throw new Error(`Failed to fetch release ${rawTag}: HTTP ${relRes.status} ${relRes.text}`);
  }

  const release = JSON.parse(relRes.text);
  let checksumsPath = '';
  const sumsAsset = (release.assets || []).find((asset) => asset.name === 'SHA256SUMS.txt');
  if (sumsAsset && sumsAsset.browser_download_url) {
    const dl = await requestWithRedirect('GET', sumsAsset.browser_download_url, {
      token,
      headers: { Accept: 'application/octet-stream' },
    });
    if (dl.status >= 200 && dl.status < 300 && dl.text.trim()) {
      checksumsPath = path.join(process.env.RUNNER_TEMP || '/tmp', `SHA256SUMS-${rawTag}.txt`);
      fs.writeFileSync(checksumsPath, dl.text, 'utf8');
    }
  }

  const newBody = buildReleaseNotes({ version: rawTag, checksumsPath });
  if (String(release.body || '').trim() === newBody.trim()) {
    console.log(`GitHub release notes for ${rawTag} are already up to date.`);
    return;
  }

  const patchRes = await requestWithRedirect(
    'PATCH',
    `https://api.github.com/repos/${repo}/releases/${release.id}`,
    {
      token,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: newBody }),
    }
  );
  if (patchRes.status < 200 || patchRes.status >= 300) {
    throw new Error(`Failed to update release ${rawTag}: HTTP ${patchRes.status} ${patchRes.text}`);
  }

  console.log(`Updated GitHub release notes for ${rawTag} cleanly.`);
}

if (require.main === module) {
  syncReleaseNotes().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = {
  requestWithRedirect,
  syncReleaseNotes,
};
