// Run alongside the local arenas. Only the public game and read-only menu use this port.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const config = require("../server/config");
const routes = new Map(config.servers
    .filter(s => !s.private && !s.hidden && /^localhost:\d+$/.test(s.host))
    .map(s => [s.id, Number(s.host.split(":")[1])]));
const menu = new Set(["/getServers.json", "/getTotalPlayers", "/getSkins.json", "/version"]);
const types = {
    html: "text/html", js: "application/javascript", css: "text/css", json: "application/json",
    xml: "application/xml", md: "text/plain", png: "image/png", svg: "image/svg+xml",
    ico: "image/x-icon", jpg: "image/jpeg", webp: "image/webp", ttf: "font/ttf", woff2: "font/woff2"
};
const cloud = process.argv.includes("--cloud");
const controlPort = cloud ? Number(process.env.CONTROL_PORT || 4400) : 4000;
const validHost = host => cloud
    ? Boolean(host && host === process.env.RENDER_EXTERNAL_HOSTNAME)
    : /^[a-z0-9-]+\.trycloudflare\.com$/.test(host);
const server = http.createServer(async (req, res) => {
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.setHeader("Cache-Control", "no-store");
    const host = req.headers.host;
    if (req.method !== "GET") return res.writeHead(403).end();
    if (cloud && req.url === "/healthz") {
        try {
            const list = await fetch("http://127.0.0.1:" + controlPort + "/getServers.json", {signal: AbortSignal.timeout(2000)}).then(r => r.json());
            return res.writeHead(list.some(s => routes.has(s.id)) ? 200 : 503).end();
        } catch { return res.writeHead(503).end(); }
    }
    if (!validHost(host)) return res.writeHead(403).end();
    try {
        const url = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
        if (menu.has(url)) {
            const response = await fetch("http://127.0.0.1:" + controlPort + url, {signal: AbortSignal.timeout(5000)});
            if (!response.ok) return res.writeHead(502).end();
            res.setHeader("Content-Type", response.headers.get("content-type") || "application/json");
            if (url !== "/getServers.json") return res.end(await response.text());
            const list = (await response.json()).filter(s => routes.has(s.id) && !s.private && !s.hidden && !s.unlisted);
            return res.end(JSON.stringify(list.map(s => ({
                ...s, ip: host + "/play/" + s.id, port: 443, location: "Brras.io"
            }))));
        }
        const file = url === "/" ? "/index.html" : url;
        const ext = path.extname(file).slice(1);
        if (!Object.hasOwn(types, ext) || /[\\:\0]|\.\./.test(file) ||
            !/^\/(client\/|img\/|fonts\/|favicon\/|index\.html$|style\.css$|font\.css$|service-worker\.js$|CHANGELOG\.md$|RULES\.md$)/.test(file))
            return res.writeHead(404).end();
        const data = await fs.promises.readFile(path.join(__dirname, "../public", file));
        res.writeHead(200, {"Content-Type": types[ext]}).end(data);
    } catch {
        res.writeHead(404).end();
    }
});
server.on("upgrade", (req, client, head) => {
    const host = req.headers.host;
    const port = routes.get(/^\/play\/([a-z0-9]+)$/.exec(req.url)?.[1]);
    if (!port || !validHost(host) || req.headers.origin !== "https://" + host ||
        req.headers.upgrade?.toLowerCase() !== "websocket") return client.destroy();
    const ip = req.headers["cf-connecting-ip"];
    const headers = {Connection: "Upgrade", Upgrade: "websocket"};
    if (net.isIP(ip)) headers["cf-connecting-ip"] = ip;
    for (const key of ["sec-websocket-key", "sec-websocket-version", "sec-websocket-extensions"])
        if (req.headers[key]) headers[key] = req.headers[key];
    const upstream = http.request({hostname: "127.0.0.1", port, headers});
    client.on("error", () => client.destroy());
    client.on("close", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
    upstream.on("response", response => { response.destroy(); client.destroy(); });
    upstream.on("upgrade", (response, game, initial) => {
        game.on("error", () => game.destroy());
        game.on("close", () => client.destroy());
        client.on("close", () => game.destroy());
        client.write("HTTP/1.1 101 Switching Protocols\r\n" +
            Object.entries(response.headers).map(([k,v]) => k + ": " + v).join("\r\n") + "\r\n\r\n");
        if (initial.length) client.write(initial);
        if (head.length) game.write(head);
        client.pipe(game).pipe(client);
    });
    upstream.end();
});
async function startCloud() {
    const { Worker } = require("node:worker_threads");
    const { startControl } = require("../control");
    const { randomBytes } = require("node:crypto");
    const key = () => randomBytes(32).toString("hex");
    if (!process.env.RENDER_EXTERNAL_HOSTNAME) throw Error("Missing RENDER_EXTERNAL_HOSTNAME");
    const modes = new Set((process.env.BRRAS_MODES || "la").split(",").map(s => s.trim()));
    for (const id of modes) if (!routes.has(id)) throw Error("Unknown arena " + id);
    routes.clear();
    const node = key();
    await startControl({
        port: controlPort, bind: "127.0.0.1", panelPort: 0, panelKey: key(),
        keys: { node, bot: key() }, dataDir: process.env.CONTROL_DATA_DIR || path.join(__dirname, "../control/data")
    });
    for (const id of modes) {
        const arena = config.servers.find(s => s.id === id);
        const index = routes.size;
        const port = 4500 + index;
        routes.set(id, port);
        const worker = new Worker(require.resolve("../server/serverLoader.js"), {
            env: { ...process.env, CONTROL_NODE_KEY: node, CONTROL_URL: "ws://127.0.0.1:" + controlPort + "/control" },
            workerData: {
                ...arena, index, host: "localhost:" + port,
                webProperties: { id, maxPlayers: arena.player_cap },
                properties: { ...arena.properties, bindAddress: "127.0.0.1", editor: false, allow_server_travel: false }
            }
        });
        worker.on("exit", code => {
            console.error("Arena exited", id, code);
            process.exit(1);
        });
    }
    server.listen(Number(process.env.PORT || 10000), "0.0.0.0");
}
if (cloud) startCloud().catch(err => { console.error(err); process.exit(1); });
else server.listen(8181, "127.0.0.1", () => console.log("Game gateway listening on 127.0.0.1:8181"));
