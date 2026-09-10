'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const FFMPEG_BASE_ARGS = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file,http,https,tcp,tls,crypto', '-flush_packets', '1'];
const TRACK_RE = /^\/tidal\/([A-Za-z0-9-]+)\.flac$/;

class TrackProxy {
  constructor({ port = 7780, host = '127.0.0.1', cache, resolve, spawn = require('child_process').spawn, fsp = fs.promises, tmpDir = '/tmp/tidal', ffmpegPath = 'ffmpeg', logger = console }) {
    this.port = port;
    this.host = host;
    this.cache = cache;
    this.resolve = resolve;
    this.spawn = spawn;
    this.fsp = fsp;
    this.tmpDir = tmpDir;
    this.ffmpegPath = ffmpegPath;
    this.logger = logger;
    this.server = null;
    this.fill = null; // { id, child }
  }

  urlFor(id) {
    return 'http://' + this.host + ':' + this.port + '/tidal/' + id + '.flac';
  }

  isFilling(id) {
    return Boolean(this.fill && this.fill.id === String(id));
  }

  async start() {
    await this.fsp.mkdir(this.tmpDir, { recursive: true });
    this.server = http.createServer((req, res) => {
      this._handle(req, res).catch((err) => {
        this.logger.error('Tidal proxy error: ' + (err && err.message));
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
    });
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, this.host, () => {
        this.port = this.server.address().port;
        resolve();
      });
    });
    this.logger.info('Tidal proxy listening on ' + this.host + ':' + this.port);
  }

  async stop() {
    this.killFill();
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    if (server.closeAllConnections) server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }

  killFill() {
    if (!this.fill) return;
    const { child } = this.fill;
    this.fill = null;
    child.kill('SIGKILL');
  }

  async _handle(req, res) {
    const m = TRACK_RE.exec((req.url || '').split('?')[0]);
    if (!m || req.method !== 'GET') {
      res.writeHead(404);
      res.end();
      return;
    }
    const id = m[1];
    if (this.cache.isComplete(id)) return this._serveFile(id, req, res);
    return this._serveStream(id, req, res);
  }

  async _serveFile(id, req, res) {
    const file = this.cache.filePath(id);
    const st = await this.fsp.stat(file);
    await this.cache.touch(id);
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    let start = 0;
    let end = st.size - 1;
    const partial = Boolean(range && (range[1] || range[2]));
    if (partial) {
      if (range[1]) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(Number(range[2]), st.size - 1);
      } else {
        start = Math.max(st.size - Number(range[2]), 0);
      }
      if (start > end || start >= st.size) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + st.size });
        res.end();
        return;
      }
    }
    const headers = { 'Content-Type': 'audio/flac', 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1) };
    if (partial) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + st.size;
    res.writeHead(partial ? 206 : 200, headers);
    const stream = fs.createReadStream(file, { start, end });
    stream.pipe(res);
    req.on('close', () => stream.destroy());
  }

  async _serveStream(id, req, res) {
    let resolved;
    try {
      resolved = await this.resolve(id);
    } catch (err) {
      this.logger.warn('Tidal proxy cannot resolve track ' + id + ': ' + (err && err.message));
      res.writeHead(404);
      res.end();
      return;
    }
    const playlist = path.join(this.tmpDir, id + '.m3u8');
    await this.fsp.writeFile(playlist, resolved.hls);

    const fillHere = !this.isFilling(id);
    if (fillHere) {
      this.killFill();
      await this.cache.discard(id);
    }
    const args = [...FFMPEG_BASE_ARGS, '-i', playlist, '-map', '0:a', '-c:a', 'copy', '-f', 'flac', 'pipe:1'];
    if (fillHere) args.push('-map', '0:a', '-c:a', 'copy', '-f', 'flac', '-y', this.cache.partPath(id));

    const child = this.spawn(this.ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    if (fillHere) this.fill = { id, child };
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; if (stderr.length > 4000) stderr = stderr.slice(-4000); });
    child.on('error', (err) => this.logger.error('Tidal proxy ffmpeg error: ' + err.message));

    res.writeHead(200, { 'Content-Type': 'audio/flac', 'Transfer-Encoding': 'chunked' });
    child.stdout.pipe(res);

    req.on('close', () => {
      if (res.writableEnded) return;
      if (fillHere) {
        // keep filling the cache; drain stdout so ffmpeg does not block on the pipe
        child.stdout.unpipe(res);
        child.stdout.resume();
      } else {
        child.kill('SIGKILL');
      }
    });

    child.on('close', async (code) => {
      const wasFill = fillHere && this.fill && this.fill.child === child;
      if (wasFill) this.fill = null;
      if (!res.writableEnded) res.end();
      if (!fillHere) return;
      if (code === 0) {
        try {
          await this.cache.commit(id);
          this.logger.info('Tidal cache stored track ' + id);
        } catch (err) {
          this.logger.error('Tidal cache commit failed for ' + id + ': ' + err.message);
        }
      } else {
        if (code !== null) this.logger.warn('Tidal ffmpeg exited ' + code + ' for ' + id + ': ' + stderr.trim());
        await this.cache.discard(id).catch(() => {});
      }
    });
  }
}

module.exports = { TrackProxy, FFMPEG_BASE_ARGS };
