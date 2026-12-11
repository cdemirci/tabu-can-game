// Statik oyun dosyası + kendi PeerJS sinyal sunucusu (aynı Railway servisinde).
const express = require("express");
const http = require("http");
const path = require("path");
const { ExpressPeerServer } = require("peer");

const app = express();
const server = http.createServer(app);

app.use("/peerjs", ExpressPeerServer(server, { path: "/", proxied: true, allow_discovery: false }));
// WebRTC için ICE sunucuları. Farklı ağlardaki oyuncular için TURN gerekir:
// Railway'de TURN_URLS (virgülle ayrılmış), TURN_USERNAME, TURN_CREDENTIAL tanımlayın.
app.get("/ice", (req, res) => {
  const iceServers = [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302", "stun:global.stun.twilio.com:3478"] },
  ];
  if (process.env.TURN_URLS) {
    iceServers.push({
      urls: process.env.TURN_URLS.split(",").map((s) => s.trim()).filter(Boolean),
      username: process.env.TURN_USERNAME || "",
      credential: process.env.TURN_CREDENTIAL || "",
    });
  }
  res.set("Cache-Control", "no-store").json({ iceServers });
});
app.get("/health", (req, res) => res.send("ok"));
app.use(express.static(path.join(__dirname), { index: "index.html", dotfiles: "ignore" }));

const port = process.env.PORT || 3000;
server.listen(port, "0.0.0.0", () => console.log("Tabu server listening on " + port));
