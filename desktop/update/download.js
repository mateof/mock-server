const crypto = require('node:crypto');
const fs = require('node:fs');
const { once } = require('node:events');
const { finished } = require('node:stream/promises');

const STALL_MS = 60000;

async function downloadAsset(fetcher, asset, target, signal, onProgress = () => {}, stallMs = STALL_MS) {
  const stall = new AbortController();
  let timer = setTimeout(() => stall.abort(new Error('The download stalled')), stallMs);
  const combined = AbortSignal.any([signal, stall.signal]);
  const out = fs.createWriteStream(target, { flags: 'wx', mode: 0o600 });
  const closed = finished(out);
  closed.catch(() => undefined);
  try {
    const response = await fetcher(asset.url, { signal: combined });
    if (!response.ok || !response.body) throw new Error(`The download failed (HTTP ${response.status})`);
    const hash = crypto.createHash('sha256');
    let received = 0;
    for await (const chunk of response.body) {
      combined.throwIfAborted();
      clearTimeout(timer);
      timer = setTimeout(() => stall.abort(new Error('The download stalled')), stallMs);
      received += chunk.byteLength;
      if (received > asset.size) throw new Error('The download is larger than announced');
      hash.update(chunk);
      if (!out.write(chunk)) await once(out, 'drain', { signal: combined });
      onProgress(received);
    }
    combined.throwIfAborted();
    out.end();
    await closed;
    if (received !== asset.size) throw new Error('The download is incomplete');
    if (hash.digest('hex') !== asset.sha256) throw new Error('The SHA-256 of the download does not match the release');
  } catch (error) {
    out.destroy();
    fs.rmSync(target, { force: true });
    if (stall.signal.aborted && !signal.aborted) throw stall.signal.reason;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { downloadAsset };
