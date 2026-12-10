const REPO = 'mateof/mock-server';
const MAX_ASSET_BYTES = 1024 * 1024 * 1024;
const SUMS_ASSET = 'SHA256SUMS';

const latestUrl = () => `https://api.github.com/repos/${REPO}/releases/latest`;

function parseVersion(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text || '').trim());
  return match ? match.slice(1).map(Number) : null;
}

function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] - y[i];
  }
  return 0;
}

function assetName(version, platform, arch) {
  if (platform === 'darwin') return `Mock-Server-${version}-mac-${arch === 'x64' ? 'x64' : 'arm64'}.dmg`;
  if (platform === 'win32') return `Mock-Server-${version}-win-x64.exe`;
  if (platform === 'linux') return `Mock-Server-${version}-linux-${arch === 'x64' ? 'x86_64' : 'arm64'}.AppImage`;
  return null;
}

function downloadUrl(version, name) {
  return `https://github.com/${REPO}/releases/download/v${version}/${name}`;
}

function parseSums(text) {
  const sums = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim());
    if (match) sums.set(match[2].trim(), match[1].toLowerCase());
  }
  return sums;
}

function describeRelease(release) {
  const version = release && typeof release.tag_name === 'string' ? release.tag_name.replace(/^v/, '') : null;
  if (!version || !parseVersion(version)) throw new Error('The latest release has no version tag');
  return { version, notes: release.body || '', url: release.html_url || `https://github.com/${REPO}/releases/tag/v${version}` };
}

function selectAsset(release, { platform, arch, sums = null }) {
  const { version } = describeRelease(release);
  if (release.draft || release.prerelease) throw new Error(`The release v${version} is not published`);
  const name = assetName(version, platform, arch);
  if (!name) throw new Error(`There are no desktop builds for ${platform}`);
  const asset = (release.assets || []).find((a) => a && a.name === name);
  if (!asset) throw new Error(`The release v${version} has no ${name}`);
  const url = downloadUrl(version, name);
  if (asset.browser_download_url !== url) throw new Error('Unexpected download address');
  const size = asset.size;
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_ASSET_BYTES) throw new Error('Unexpected file size');
  const fromDigest = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest || '');
  const sha256 = fromDigest ? fromDigest[1].toLowerCase() : sums && sums.get(name);
  if (!sha256) throw new Error('The release does not publish the SHA-256 of the file, so it cannot be checked');
  return { version, name, url, size, sha256 };
}

function sumsAsset(release) {
  const asset = (release.assets || []).find((a) => a && a.name === SUMS_ASSET);
  if (!asset) return null;
  const { version } = describeRelease(release);
  const url = downloadUrl(version, SUMS_ASSET);
  return asset.browser_download_url === url ? url : null;
}

module.exports = { REPO, assetName, compareVersions, describeRelease, latestUrl, parseSums, parseVersion, selectAsset, sumsAsset };
