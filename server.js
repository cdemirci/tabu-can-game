// Tabu: statik dosyalar + sunucu taraflı oyun (WebSocket). Oyun durumu sunucuda tutulur.
const express = require("express");
const http = require("http");
const path = require("path");
const { WebSocketServer } = require("ws");
const WORDS = require("./public/words.js");

const app = express();
const server = http.createServer(app);
app.get("/health", (req, res) => res.send("ok"));
app.use(express.static(path.join(__dirname, "public")));

const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 4096 });
const rooms = new Map();
const LETTERS = "ABCDEFGHJKLMNPRSTUVYZ";
const EMPTY_ROOM_TTL = 20 * 60 * 1000;

function idx(n) {
  const a = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function newCode() {
  let c;
  do {
    c = "";
    for (let i = 0; i < 4; i++) c += LETTERS[Math.floor(Math.random() * LETTERS.length)];
  } while (rooms.has(c));
  return c;
}
function newRoom(code, host) {
  return {
    code,
    P: {},
    socks: new Map(),
    order: idx(WORDS.length),
    endAt: 0,
    touch: Date.now(),
    G: { host, phase: "lobby", turn: 0, turns: 6, time: 60, sc: [0, 0], i: 0, r: { ok: 0, no: 0, pass: 0 }, left: 3, t0: 0, off: [0, 0], ext: 0, plus: 0 },
  };
}
const tm = (R, t) => Object.keys(R.P).filter((k) => R.P[k].team === t).sort();
function narOf(R) {
  const G = R.G, cur = G.turn % 2, nl = tm(R, cur);
  return nl[(Math.floor(G.turn / 2) + (G.off[cur] || 0)) % Math.max(nl.length, 1)];
}
function nextCard(R) {
  R.G.i++;
  if (R.G.i >= R.order.length) {
    const last = R.order[R.order.length - 1], o = idx(WORDS.length);
    if (o[0] === last) {
      const j = 1 + Math.floor(Math.random() * (o.length - 1));
      [o[0], o[j]] = [o[j], o[0]];
    }
    R.order = o;
    R.G.i = 0;
  }
}
function view(R, uid) {
  const G = R.G;
  const v = {
    t: "s", code: R.code,
    G: { host: G.host, phase: G.phase, turn: G.turn, turns: G.turns, time: G.time, sc: G.sc, r: G.r, left: G.left, ext: G.ext, plus: G.plus, off: G.off, t0: G.t0 },
    P: R.P,
    rem: G.phase === "play" ? Math.max(0, R.endAt - Date.now()) : 0,
  };
  if (G.phase === "play" && R.P[uid] && (uid === narOf(R) || R.P[uid].team !== G.turn % 2)) {
    v.w = R.order[G.i % R.order.length]; // kartı yalnızca anlatıcı ve karşı takım alır
  }
  return v;
}
function send(ws, m) {
  if (ws.readyState === 1) ws.send(JSON.stringify(m));
}
function bc(R) {
  R.touch = Date.now();
  R.socks.forEach((ws, uid) => send(ws, view(R, uid)));
}

function enter(ws, m) {
  const uid = typeof m.uid === "string" && /^[a-z0-9]{4,24}$/.test(m.uid) ? m.uid : null;
  const name = String(m.name || "").trim().slice(0, 14);
  if (!uid || !name) return send(ws, { t: "err", e: "name" });
  let R;
  if (m.t === "create") {
    const code = newCode();
    R = newRoom(code, uid);
    rooms.set(code, R);
  } else {
    R = rooms.get(String(m.code || "").toUpperCase().slice(0, 4));
    if (!R) return send(ws, { t: "err", e: "noroom" });
    if (m.re && !R.P[uid]) return send(ws, { t: "err", e: "kicked" });
  }
  if (!R.P[uid]) {
    const c = [0, 0];
    Object.keys(R.P).forEach((k) => c[R.P[k].team]++);
    R.P[uid] = { name, team: c[0] <= c[1] ? 0 : 1, on: true };
  } else {
    R.P[uid].name = name;
    R.P[uid].on = true;
  }
  const old = R.socks.get(uid);
  if (old && old !== ws) {
    old.room = null;
    send(old, { t: "replaced" });
    old.close();
  }
  R.socks.set(uid, ws);
  ws.room = R;
  ws.uid = uid;
  bc(R);
}

function detach(ws) {
  const R = ws.room;
  if (!R) return;
  ws.room = null;
  if (R.socks.get(ws.uid) === ws) {
    R.socks.delete(ws.uid);
    if (R.P[ws.uid]) R.P[ws.uid].on = false;
    bc(R);
  }
}

function removePlayer(R, uid) {
  delete R.P[uid];
  R.socks.delete(uid);
  if (R.G.host === uid) {
    const keys = Object.keys(R.P);
    const next = keys.find((k) => R.P[k].on) || keys[0];
    if (!next) return rooms.delete(R.code);
    R.G.host = next;
  }
  bc(R);
}

function handle(R, uid, m, ws) {
  const G = R.G, P = R.P;
  if (!P[uid]) return;
  R.touch = Date.now();
  const cur = G.turn % 2, nar = narOf(R), isHost = G.host === uid;
  switch (m.t) {
    case "ping": return send(ws, { t: "p" });
    case "team":
      if (G.phase === "lobby" && (m.team === 0 || m.team === 1)) P[uid].team = m.team;
      break;
    case "cfg":
      if (!isHost || G.phase !== "lobby") return;
      if (Number.isInteger(m.turns) && m.turns >= 2 && m.turns <= 20 && m.turns % 2 === 0) G.turns = m.turns;
      if (Number.isInteger(m.time) && m.time >= 15 && m.time <= 300) G.time = m.time;
      break;
    case "start":
      if (!isHost || G.phase !== "lobby" || !tm(R, 0).length || !tm(R, 1).length) return;
      Object.assign(G, { phase: "ready", turn: 0, sc: [0, 0], off: [0, 0] });
      break;
    case "go":
      if (G.phase !== "ready" || uid !== nar) return;
      Object.assign(G, { phase: "play", t0: Date.now(), r: { ok: 0, no: 0, pass: 0 }, left: 3, ext: 0, plus: 2 });
      R.endAt = G.t0 + G.time * 1000;
      break;
    case "act":
      if (G.phase !== "play" || uid !== nar) return;
      if (m.k === "ok") { G.r.ok++; G.sc[cur]++; }
      else if (m.k === "no") { G.r.no++; G.sc[cur]--; }
      else if (m.k === "pass" && G.left > 0) { G.r.pass++; G.left--; }
      else return;
      nextCard(R);
      break;
    case "plus":
      if (G.phase !== "play" || G.plus <= 0 || P[uid].team === cur) return;
      G.ext += 5; G.plus--; R.endAt += 5000;
      break;
    case "skip":
      if (G.phase !== "ready" || uid !== nar || tm(R, cur).length < 2) return;
      G.off[cur]++;
      break;
    case "skipturn":
      if (!isHost || G.phase !== "ready" || (nar && P[nar].on)) return;
      G.r = { ok: 0, no: 0, pass: 0 };
      G.phase = "summary";
      break;
    case "next":
      if (G.phase !== "summary" || !(isHost || uid === nar)) return;
      if (G.turn + 1 >= G.turns) G.phase = "final";
      else { G.phase = "ready"; G.turn++; }
      break;
    case "again":
      if (!isHost || G.phase !== "final") return;
      Object.assign(G, { phase: "lobby", sc: [0, 0], turn: 0, off: [0, 0] });
      break;
    case "kick": {
      if (!isHost || m.k === uid || !P[m.k]) return;
      const t = R.socks.get(m.k);
      if (t) { t.room = null; send(t, { t: "kicked" }); setTimeout(() => t.close(), 300); }
      removePlayer(R, m.k);
      return;
    }
    case "leave":
      ws.room = null;
      removePlayer(R, uid);
      return;
    default:
      return;
  }
  bc(R);
}

wss.on("connection", (ws) => {
  ws.alive = true;
  ws.room = null;
  ws.on("pong", () => (ws.alive = true));
  ws.on("message", (data) => {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== "object") return;
    if (!ws.room) {
      if (m.t === "create" || m.t === "join") enter(ws, m);
      return;
    }
    handle(ws.room, ws.uid, m, ws);
  });
  ws.on("close", () => detach(ws));
  ws.on("error", () => {});
});

// Süre dolunca turu sunucu bitirir.
setInterval(() => {
  const now = Date.now();
  rooms.forEach((R) => {
    if (R.G.phase === "play" && now >= R.endAt) {
      R.G.phase = "summary";
      nextCard(R);
      bc(R);
    }
  });
}, 250);

// Bağlantı canlılık kontrolü ve boş oda temizliği.
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.alive) return ws.terminate();
    ws.alive = false;
    ws.ping();
    send(ws, { t: "p" });
  });
  const now = Date.now();
  rooms.forEach((R, code) => {
    if (!R.socks.size && now - R.touch > EMPTY_ROOM_TTL) rooms.delete(code);
  });
}, 15000);

const port = process.env.PORT || 3000;
server.listen(port, "0.0.0.0", () => console.log("Tabu server listening on " + port));
