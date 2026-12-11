// Statik oyun dosyası + kendi PeerJS sinyal sunucusu (aynı Railway servisinde).
const express = require("express");
const http = require("http");
const path = require("path");
const { ExpressPeerServer } = require("peer");

const app = express();
const server = http.createServer(app);

app.use("/peerjs", ExpressPeerServer(server, { path: "/", proxied: true, allow_discovery: false }));
app.get("/health", (req, res) => res.send("ok"));
app.use(express.static(path.join(__dirname), { index: "index.html", dotfiles: "ignore" }));

const port = process.env.PORT || 3000;
server.listen(port, "0.0.0.0", () => console.log("Tabu server listening on " + port));
