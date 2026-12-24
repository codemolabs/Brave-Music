#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const SHIELDS_DIR = path.resolve(__dirname, '..', 'backend', 'shields');
const LIST_CATALOG_URL = 'https://raw.githubusercontent.com/brave/adblock-resources/master/filter_lists/list_catalog.json';
const BRAVE_RESOURCES_URL = 'https://raw.githubusercontent.com/brave/adblock-resources/master/dist/resources.json';
const MIRROR_PREFIX = 'https://raw.githubusercontent.com/brave/adblock-lists-mirror/refs/heads/lists/lists';

const MIME_BY_EXT = {
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.css': 'text/css',
  '.txt': 'text/plain',
  '.xml': 'text/xml',
  '.mp3': 'audio/mp3',
  '.mp4': 'video/mp4',
  '.gif': 'image/gif',
  '.png': 'image/png',
};

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'brave-music-shields-updater' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.text();
}

async function fetchBuffer(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'brave-music-shields-updater' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const ab = await res.arrayBuffer();
  return Buffer.from(ab);
}

async function fetchJson(url) {
  return JSON.parse(await fetchText(url));
}

function enforceBraveDirectives(title, data) {
  if (title && (title.startsWith('Brave ') || title === 'Experimental ad blocker')) {
    return data;
  }
  return data
    .split(/\r?\n/)
    .filter((line) => !line.includes('+js(brave-'))
    .join('\n');
}

async function fetchCatalogLists(catalogEntries) {
  const parts = [];
  for (const entry of catalogEntries) {
    const sources = Array.isArray(entry.sources) ? entry.sources : [];
    for (const src of sources) {
      if (!src || !src.url) continue;
      if (src.format && src.format !== 'Standard') continue;
      const urlMd5 = crypto.createHash('md5').update(src.url).digest('hex');
      const mirrorUrl = `${MIRROR_PREFIX}/${urlMd5}.txt`;
      let data = '';
      try {
        data = await fetchText(mirrorUrl);
        console.log(`  [mirror] ${src.title || entry.title} (${urlMd5})`);
      } catch {
        data = await fetchText(src.url);
        console.log(`  [origin] ${src.title || entry.title}`);
      }
      parts.push(`! Source: ${src.title || entry.title} (${src.url})`);
      parts.push(enforceBraveDirectives(src.title || entry.title, data));
    }
  }
  return parts.join('\n');
}

function parseRedirectResourcesMap(redirectJsSource) {
  const marker = 'export default new Map([';
  const startIdx = redirectJsSource.indexOf(marker);
  if (startIdx < 0) return [];
  const sub = redirectJsSource.slice(startIdx + marker.length);
  const endMatch = sub.match(/\n\s*\]\s*\)/);
  const body = endMatch ? sub.slice(0, endMatch.index) : sub;

  const entries = [];
  const entryRegex = /\[\s*'([^']+)'\s*,\s*\{([\s\S]*?)\}\s*\]/g;
  for (const match of body.matchAll(entryRegex)) {
    const name = match[1];
    const propsBlock = match[2];
    const aliases = [];
    const singleAlias = propsBlock.match(/alias:\s*'([^']+)'/);
    if (singleAlias) aliases.push(singleAlias[1]);
    const listAlias = propsBlock.match(/alias:\s*\[([\s\S]*?)\]/);
    if (listAlias) {
      for (const a of listAlias[1].matchAll(/'([^']+)'/g)) {
        aliases.push(a[1]);
      }
    }
    entries.push({ name, aliases });
  }
  return entries;
}

async function assembleAllResources() {
  const braveResources = await fetchJson(BRAVE_RESOURCES_URL);
  console.log(`Fetched brave/adblock-resources: ${braveResources.length} entries`);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-ubo-res-'));
  try {
    const jsDir = path.join(tmpRoot, 'src', 'js');
    const resDir = path.join(jsDir, 'resources');
    fs.mkdirSync(resDir, { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'package.json'), JSON.stringify({ type: 'module' }));

    // Fetch required parent modules for scriptlets.js
    for (const parentFile of ['urlskip.js', 'arglist-parser.js', 'jsonpath.js', 'redirect-resources.js']) {
      const code = await fetchText(`https://raw.githubusercontent.com/gorhill/uBlock/master/src/js/${parentFile}`);
      fs.writeFileSync(path.join(jsDir, parentFile), code, 'utf8');
    }

    // Fetch all src/js/resources/*.js files
    const resourceFilesMeta = await fetchJson('https://api.github.com/repos/gorhill/uBlock/contents/src/js/resources');
    await Promise.all(
      resourceFilesMeta
        .filter((f) => f.type === 'file' && f.download_url)
        .map(async (f) => {
          const code = await fetchText(f.download_url);
          fs.writeFileSync(path.join(resDir, f.name), code, 'utf8');
        })
    );

    const scriptletsMod = await import(pathToFileURL(path.join(resDir, 'scriptlets.js')).href);
    const builtinScriptlets = scriptletsMod.builtinScriptlets || [];
    console.log(`Loaded uBlock builtinScriptlets: ${builtinScriptlets.length} entries`);

    const uboScriptlets = builtinScriptlets.map((s) => ({
      name: s.name,
      aliases: Array.isArray(s.aliases) ? s.aliases : [],
      kind: { mime: 'application/javascript' },
      content: Buffer.from(s.fn.toString(), 'utf8').toString('base64'),
      dependencies: Array.isArray(s.dependencies) ? s.dependencies : [],
    }));

    // Assemble web_accessible_resources from uBlockOrigin
    const redirectJsSource = fs.readFileSync(path.join(jsDir, 'redirect-resources.js'), 'utf8');
    const redirectEntries = parseRedirectResourcesMap(redirectJsSource);
    const warMeta = await fetchJson('https://api.github.com/repos/gorhill/uBlock/contents/src/web_accessible_resources');
    const warUrlByName = new Map(warMeta.map((f) => [f.name, f.download_url]));

    const webAccessibleResources = [];
    for (const entry of redirectEntries) {
      const url = warUrlByName.get(entry.name);
      if (!url) continue;
      const ext = path.extname(entry.name).toLowerCase();
      const mime = MIME_BY_EXT[ext] || 'application/octet-stream';
      const rawBuf = await fetchBuffer(url);
      const normalized = (mime.startsWith('text/') || mime === 'application/javascript')
        ? Buffer.from(rawBuf.toString('utf8').replace(/\r/g, ''), 'utf8')
        : rawBuf;
      webAccessibleResources.push({
        name: entry.name,
        aliases: entry.aliases,
        kind: { mime },
        content: normalized.toString('base64'),
        dependencies: [],
      });
    }
    console.log(`Loaded uBlock web_accessible_resources: ${webAccessibleResources.length} entries`);

    // Merge uniquely by resource name (prefer Brave resources if duplicated, otherwise uBO)
    const mergedMap = new Map();
    for (const item of [...webAccessibleResources, ...uboScriptlets, ...braveResources]) {
      if (item && item.name && item.name !== 'google-ima-dai.js') {
        mergedMap.set(item.name, item);
      }
    }
    return Array.from(mergedMap.values());
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

async function main() {
  fs.mkdirSync(SHIELDS_DIR, { recursive: true });
  console.log('Fetching Brave Adblock list catalog...');
  const catalog = await fetchJson(LIST_CATALOG_URL);

  const standardIds = new Set([
    'iodkpdagapdfkphljnddpjlldadblomo', // Brave Default Adblock Filters
    'kihnoaefogbkmblfimmibknnmkllbhlf', // Brave Default Privacy Filters
  ]);
  const aggressiveIds = new Set([
    'adcocjohghhfpidemphmcmlmhnfgikei', // Brave First Party Adblock Filters
  ]);

  const standardEntries = catalog.filter(
    (e) => standardIds.has(e?.list_text_component?.component_id) || e?.uuid === 'default'
  );
  const aggressiveEntries = catalog.filter(
    (e) => aggressiveIds.has(e?.list_text_component?.component_id)
  );

  console.log(`Fetching standard Brave lists (${standardEntries.length} components)...`);
  const standardText = await fetchCatalogLists(standardEntries);
  fs.writeFileSync(
    path.join(SHIELDS_DIR, 'brave-filters-standard.txt.gz'),
    zlib.gzipSync(Buffer.from(standardText, 'utf8'), { level: 9 })
  );

  console.log(`Fetching aggressive first-party Brave lists (${aggressiveEntries.length} components)...`);
  const aggressiveText = await fetchCatalogLists(aggressiveEntries);
  fs.writeFileSync(
    path.join(SHIELDS_DIR, 'brave-filters-aggressive.txt.gz'),
    zlib.gzipSync(Buffer.from(aggressiveText, 'utf8'), { level: 9 })
  );

  console.log('Assembling Brave + uBlock Origin scriptlet & redirect resources...');
  const allResources = await assembleAllResources();
  fs.writeFileSync(
    path.join(SHIELDS_DIR, 'brave-resources.json.gz'),
    zlib.gzipSync(Buffer.from(JSON.stringify(allResources), 'utf8'), { level: 9 })
  );

  // Update SHA256 checksums
  const filesToHash = [
    'brave-filters-standard.txt.gz',
    'brave-filters-aggressive.txt.gz',
    'brave-resources.json.gz',
    'brave-music-shields.txt',
  ];
  const sums = filesToHash.map((file) => {
    const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(SHIELDS_DIR, file))).digest('hex');
    return `${hash}  ${file}`;
  });
  fs.writeFileSync(path.join(SHIELDS_DIR, 'CHECKSUMS.sha256'), sums.join('\n') + '\n', 'utf8');
  console.log('Updated backend/shields bundles and CHECKSUMS.sha256 cleanly.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
