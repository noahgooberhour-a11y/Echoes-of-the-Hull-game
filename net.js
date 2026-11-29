// Peer-to-peer crew networking via PeerJS (host relays to everyone). Solo play needs no network.
const PREFIX = 'echoes-of-the-hull-v1-';

export class Net {
  constructor(game) {
    this.game = game; this.isHost = true; this.peer = null; this.conns = []; this.hostConn = null; this.code = null; this.mode = 'solo';
    this.status = ''; this.nextPlayerId = 2;
  }
  get peers() { return this.isHost ? this.conns.filter(c => c.open).length : (this.hostConn && this.hostConn.open ? 1 : 0); }
  available() { return typeof window.Peer === 'function'; }
  reset() {
    try { this.conns.forEach(c => c.close()); if (this.hostConn) this.hostConn.close(); if (this.peer) this.peer.destroy(); } catch (e) { }
    this.peer = null; this.conns = []; this.hostConn = null; this.isHost = true; this.mode = 'solo'; this.code = null; this.nextPlayerId = 2;
  }
  host(onReady) {
    if (!this.available()) { this.status = 'NETWORK MODULE OFFLINE'; return; }
    this.reset();
    const digits = () => Array.from({ length: 4 }, () => 1 + Math.floor(Math.random() * 5)).join('');
    const tryHost = (attempt) => {
      const code = digits();
      this.status = 'OPENING CHANNEL…';
      const peer = new window.Peer(PREFIX + code, { debug: 1 });
      peer.on('open', () => { this.peer = peer; this.code = code; this.mode = 'host'; this.isHost = true; this.status = 'CREW CODE ' + code; onReady && onReady(code); });
      peer.on('error', err => {
        if (err.type === 'unavailable-id' && attempt < 5) { peer.destroy(); tryHost(attempt + 1); return; }
        this.status = 'NET ERROR: ' + err.type; this.game.lobby && this.game.lobby.dirty();
      });
      peer.on('connection', conn => {
        conn.on('open', () => {
          if (this.conns.filter(c => c.open).length >= 2 || this.game.state !== 'lobby') { conn.send({ t: 'full' }); setTimeout(() => conn.close(), 300); return; }
          conn.pid = this.nextPlayerId++;
          this.conns.push(conn);
          conn.send({ t: 'welcome', id: conn.pid });
          this.game.onPeerJoin(conn.pid);
        });
        conn.on('data', d => { this.relay(d, conn); this.game.onNet(d, conn.pid); });
        conn.on('close', () => { this.conns = this.conns.filter(c => c !== conn); this.game.onPeerLeave(conn.pid); });
      });
    };
    tryHost(0);
  }
  join(code, onOk, onFail) {
    if (!this.available()) { this.status = 'NETWORK MODULE OFFLINE'; onFail && onFail(); return; }
    this.reset();
    this.status = 'CONNECTING TO ' + code + '…';
    const peer = new window.Peer({ debug: 1 }); this.peer = peer; this.isHost = false; this.mode = 'client';
    peer.on('open', () => {
      const conn = peer.connect(PREFIX + code, { reliable: true });
      this.hostConn = conn;
      const to = setTimeout(() => { if (!conn.open) { this.status = 'NO CREW AT ' + code; onFail && onFail(); this.reset(); this.game.lobby && this.game.lobby.dirty(); } }, 9000);
      conn.on('open', () => { clearTimeout(to); this.code = code; this.status = 'LINKED TO CREW ' + code; });
      conn.on('data', d => {
        if (d.t === 'welcome') { this.game.localId = d.id; this.game.onJoined(d.id); onOk && onOk(); }
        else if (d.t === 'full') { this.status = 'CREW FULL / IN MISSION'; onFail && onFail(); }
        this.game.onNet(d, 1);
      });
      conn.on('close', () => { this.status = 'LINK LOST'; this.game.onHostLost(); });
    });
    peer.on('error', err => { this.status = 'NET ERROR: ' + err.type; onFail && onFail(); this.game.lobby && this.game.lobby.dirty(); });
  }
  relay(d, from) { if (!this.isHost) return; for (const c of this.conns) if (c !== from && c.open) c.send(d); }
  send(msg) {
    if (this.isHost) { for (const c of this.conns) if (c.open) c.send(msg); }
    else if (this.hostConn && this.hostConn.open) this.hostConn.send(msg);
  }
  event(ev) { if (this.peers > 0) this.send(Object.assign({ t: 'ev', from: this.game.localId }, ev)); }
}
