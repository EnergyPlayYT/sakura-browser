// Fernsteuerung sichtbar machen: Sakura sitzt als Vermittler vor dem DevTools-Anschluss von Chromium.
// Programme (z. B. eine KI über „Chrome DevTools MCP“) verbinden sich wie gewohnt mit 127.0.0.1:9222;
// Sakura reicht alles unverändert an Chromiums internen Anschluss weiter und liest nur mit, welche Befehle
// gesendet werden („öffnet …“, „klickt“, „tippt …“, „macht ein Bildschirmfoto“), um sie in der Leiste zu zeigen.
const http = require('http');
const net = require('net');

const short = (s, n = 60) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + ' …' : s; };

/** Verständlicher Text zu einem DevTools-Befehl, oder null (unwichtig / intern) */
function describe(method, p) {
  p = p || {};
  switch (method) {
    case 'Page.navigate': return 'öffnet ' + short(p.url);
    case 'Target.createTarget': return 'öffnet einen neuen Tab' + (p.url && p.url !== 'about:blank' ? ': ' + short(p.url) : '');
    case 'Target.closeTarget': return 'schließt einen Tab';
    case 'Target.activateTarget': case 'Page.bringToFront': return 'wechselt den Tab';
    case 'Page.reload': return 'lädt die Seite neu';
    case 'Page.navigateToHistoryEntry': return 'geht in der Seite zurück oder vor';
    case 'Page.captureScreenshot': return 'macht ein Bildschirmfoto';
    case 'Page.printToPDF': return 'speichert die Seite als PDF';
    case 'Page.handleJavaScriptDialog': return 'beantwortet eine Meldung der Seite';
    case 'Input.dispatchMouseEvent':
      if (p.type === 'mousePressed') return `klickt${p.clickCount > 1 ? ' doppelt' : ''} (bei ${Math.round(p.x)}, ${Math.round(p.y)})`;
      if (p.type === 'mouseWheel') return 'scrollt';
      return null;
    case 'Input.dispatchTouchEvent': return p.type === 'touchStart' ? 'tippt auf den Bildschirm' : null;
    case 'Input.dispatchDragEvent': return p.type === 'drop' ? 'zieht etwas und lässt es los' : null;
    case 'Input.insertText': return 'tippt „' + short(p.text, 40) + '“';
    case 'Input.dispatchKeyEvent':
      if (p.type !== 'keyDown' && p.type !== 'rawKeyDown') return null;
      if (p.text && p.text.length === 1 && p.text >= ' ') return { type: p.text }; // Buchstaben werden gesammelt
      return p.key && p.key.length > 1 ? 'drückt ' + ({ Enter: 'Enter', Tab: 'Tab', Escape: 'Esc', Backspace: 'Rücktaste', ArrowDown: 'Pfeil runter', ArrowUp: 'Pfeil hoch' }[p.key] || p.key) : null;
    case 'Runtime.evaluate': case 'Runtime.callFunctionOn': return 'liest oder bedient die Seite';
    case 'Accessibility.getFullAXTree': case 'DOMSnapshot.captureSnapshot': case 'DOM.getDocument': return 'liest die Seite';
    case 'Network.getResponseBody': return 'liest eine Antwort aus dem Netzwerk';
    case 'Emulation.setDeviceMetricsOverride': return 'stellt eine andere Bildschirmgröße ein';
    case 'Emulation.setGeolocationOverride': return 'stellt einen anderen Standort ein';
    case 'Network.emulateNetworkConditions': return 'drosselt das Internet für einen Test';
    case 'Storage.clearDataForOrigin': case 'Network.clearBrowserCookies': return 'löscht Daten einer Seite';
    case 'Network.getCookies': case 'Network.getAllCookies': case 'Storage.getCookies': return 'liest Cookies';
    case 'Browser.close': return 'will Sakura schließen';
  }
  return null;
}

// Hintergrund-Aktionen: Werkzeuge lesen die Seite ständig – das soll Wichtiges („klickt“, „öffnet“) nicht verdrängen
const LOW = new Set(['liest oder bedient die Seite', 'liest die Seite']);

/** Liest WebSocket-Rahmen (Programm → Chromium) mit, ohne den Datenstrom zu verändern */
class FrameReader {
  constructor(onText) { this.onText = onText; this.buf = Buffer.alloc(0); this.parts = []; this.dead = false; }
  push(chunk) {
    if (this.dead) return;
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    if (this.buf.length > 32 * 1024 * 1024) { this.dead = true; this.buf = Buffer.alloc(0); return; } // riesig: nur noch durchreichen
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0, op = b[0] & 0x0f, masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f, off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; len = b.readUInt32BE(2) * 2 ** 32 + b.readUInt32BE(6); off = 10; }
      const keyAt = off; if (masked) off += 4;
      if (b.length < off + len) return;
      let data = b.subarray(off, off + len);
      if (masked) { const k = b.subarray(keyAt, keyAt + 4); const out = Buffer.allocUnsafe(len); for (let i = 0; i < len; i++) out[i] = data[i] ^ k[i & 3]; data = out; }
      this.buf = b.subarray(off + len);
      if (op === 0x1 || op === 0x0) { // Text oder Fortsetzung
        if (op === 0x1) this.parts = [];
        this.parts.push(data);
        if (fin) { const text = Buffer.concat(this.parts).toString('utf8'); this.parts = []; try { this.onText(text); } catch {} }
      }
    }
  }
}

class RemoteWatch {
  /** onAction({ text, at }) bei jeder sichtbaren Aktion; onClients(n) wenn sich Programme verbinden/trennen */
  constructor({ publicPort, internalPort, host = '127.0.0.1', onAction, onClients }) {
    Object.assign(this, { publicPort, internalPort, host, onAction, onClients });
    this.clients = 0; this.log = []; this.typing = null;
  }
  /** Ein Befehl (JSON-Text) wurde gesendet */
  handle(text) {
    let m; try { m = JSON.parse(text); } catch { return; }
    if (!m || typeof m.method !== 'string') return;
    const d = describe(m.method, m.params);
    if (!d) return;
    const now = Date.now();
    if (typeof d === 'object') { // einzelne Tasten → „tippt „Hallo““
      if (this.typing && now - this.typing.at < 2500) { this.typing.buf = (this.typing.buf + d.type).slice(-40); this.typing.at = now; return this.emit('tippt „' + this.typing.buf + '“', true); }
      this.typing = { buf: d.type, at: now };
      return this.emit('tippt „' + d.type + '“');
    }
    this.typing = null;
    const low = LOW.has(d);
    const last = this.log[this.log.length - 1];
    // gleiche Aktion gleich wieder, oder Lesen nach Lesen: nicht doppelt aufschreiben
    if (last && now - last.at < 4000 && (last.text === d || (low && last.low))) { last.at = now; last.n = (last.n || 1) + 1; return; }
    this.emit(d, false, low);
  }
  emit(text, replaceLast = false, low = false) {
    const e = { text, at: Date.now(), ...(low ? { low: true } : {}) };
    if (replaceLast && this.log.length) this.log[this.log.length - 1] = e; else this.log.push(e);
    if (this.log.length > 60) this.log.shift();
    if (this.onAction) this.onAction(e);
  }
  /** Antworten unter /json… nennen den internen Anschluss – auf den öffentlichen umschreiben */
  rewrite(body) {
    return body.replace(new RegExp(`(127\\.0\\.0\\.1|localhost|\\[::1\\]):${this.internalPort}\\b`, 'g'), `$1:${this.publicPort}`);
  }
  start() {
    const server = http.createServer((req, res) => {
      const up = http.request({ host: this.host, port: this.internalPort, method: req.method, path: req.url, headers: req.headers }, r => {
        if (!/^\/json/.test(req.url || '')) { res.writeHead(r.statusCode, r.headers); r.pipe(res); return; }
        const parts = []; r.on('data', c => parts.push(c));
        r.on('end', () => {
          const body = Buffer.from(this.rewrite(Buffer.concat(parts).toString('utf8')), 'utf8');
          const h = { ...r.headers, 'content-length': String(body.length) };
          res.writeHead(r.statusCode, h); res.end(body);
        });
      });
      up.on('error', () => { try { res.writeHead(502); res.end(); } catch {} });
      req.pipe(up);
    });
    server.on('upgrade', (req, sock, head) => {
      const up = net.connect(this.internalPort, this.host);
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(req.rawHeaders[i] + ': ' + req.rawHeaders[i + 1]);
      const reader = new FrameReader(t => this.handle(t));
      let counted = false;
      const done = () => { up.destroy(); sock.destroy(); if (counted) { counted = false; this.clients = Math.max(0, this.clients - 1); this.emit('Programm getrennt'); this.onClients && this.onClients(this.clients); } };
      // Anfrage zuerst (wird bis zum Verbindungsaufbau gepuffert), danach alles Weitere in derselben Reihenfolge
      up.write(lines.join('\r\n') + '\r\n\r\n');
      if (head && head.length) { up.write(head); reader.push(head); }
      up.on('connect', () => {
        counted = true; this.clients++; this.emit('Programm verbunden'); this.onClients && this.onClients(this.clients);
      });
      up.pipe(sock);
      sock.on('data', d => { up.write(d); reader.push(d); });
      up.on('error', done); sock.on('error', done); up.on('close', done); sock.on('close', done);
    });
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.publicPort, this.host, () => { this.server = server; resolve(this); });
    });
  }
  stop() { try { this.server && this.server.close(); } catch {} }
}

module.exports = { RemoteWatch, FrameReader, describe };
