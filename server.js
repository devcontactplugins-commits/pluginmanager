import http from "node:http";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { MongoClient } from "mongodb";

const port = Number(process.env.PORT || 3000);
const adminToken = process.env.ADMIN_TOKEN || "change-me-before-deploy";
const servers = new Map();
let serverCollection = null;
const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");

const persist = (server) => {
  if (!serverCollection) return;
  void serverCollection.updateOne(
    { _id: server.id },
    { $set: { id: server.id, name: server.name, token: server.token, lastSeen: server.lastSeen, plugins: server.plugins, desired: server.desired || {}, commands: server.commands, events: server.events } },
    { upsert: true }
  );
};

const initializeMongo = async () => {
  if (!process.env.MONGODB_URI) {
    console.warn("MONGODB_URI is not set; using temporary in-memory storage");
    return;
  }
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  serverCollection = client.db(process.env.MONGODB_DATABASE || "perms2").collection("servers");
  for await (const saved of serverCollection.find({})) {
    servers.set(saved.id, { id: saved.id, name: saved.name, token: saved.token, lastSeen: saved.lastSeen, plugins: saved.plugins || [], desired: saved.desired || {}, commands: saved.commands || [], events: saved.events || [] });
  }
  console.log("MongoDB connected");
};

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
};

const readBody = async (req) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  if (!raw) return {};
  return JSON.parse(raw);
};

const sameToken = (a, b) => {
  if (!a || !b) return false;
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};
const authServer = (req, server) => sameToken(req.headers["x-manager-token"], server?.token);
const authAdmin = (req) => sameToken(req.headers["x-admin-token"], adminToken);

const route = (req) => new URL(req.url, `http://${req.headers.host || "localhost"}`);

const staticFile = async (res, file, contentType) => {
  try {
    const data = await readFile(path.join(publicDir, file));
    res.writeHead(200, { "content-type": contentType, "cache-control": "no-store, max-age=0" });
    res.end(data);
    return true;
  } catch { return false; }
};

const serverView = (s) => ({
  id: s.id,
  name: s.name,
  online: Date.now() - s.lastSeen < 30000,
  lastSeen: new Date(s.lastSeen).toISOString(),
  plugins: s.plugins.map(plugin => {
    const name = typeof plugin === "string" ? plugin : plugin.name;
    return { name, enabled: typeof plugin === "string" ? true : plugin.enabled !== false, desired: s.desired?.[name] ?? null };
  })
});

const app = http.createServer(async (req, res) => {
  try {
    const url = route(req);
    if (req.method === "GET" && url.pathname === "/") return staticFile(res, "index.html", "text/html; charset=utf-8");
    if (req.method === "GET" && url.pathname === "/app.js") return staticFile(res, "app.js", "text/javascript; charset=utf-8");
    if (req.method === "GET" && url.pathname === "/styles.css") return staticFile(res, "styles.css", "text/css; charset=utf-8");
    if (req.method === "GET" && url.pathname === "/health") return json(res, 200, { ok: true, service: "perms.2-backend" });

    if (req.method === "POST" && url.pathname === "/api/v1/servers/register") {
      const body = await readBody(req);
      if (!body.id || !body.token) return json(res, 400, { error: "id and token are required" });
      const existing = servers.get(body.id);
      servers.set(body.id, {
        id: body.id,
        name: body.name || body.id,
        token: body.token,
        lastSeen: Date.now(),
        plugins: Array.isArray(body.plugins) ? body.plugins : [],
        desired: existing?.desired || {},
        commands: existing?.commands || [],
        events: existing?.events || []
      });
      for (const [plugin, enabled] of Object.entries(servers.get(body.id).desired)) {
        if (body.plugins.some(item => (typeof item === "string" ? item : item.name) === plugin)) {
          servers.get(body.id).commands.push({ id: crypto.randomUUID(), createdAt: new Date().toISOString(), type: enabled ? "PLUGIN_ENABLE" : "PLUGIN_DISABLE", plugin });
        }
      }
      persist(servers.get(body.id));
      return json(res, 200, { ok: true });
    }

    const serverMatch = url.pathname.match(/^\/api\/v1\/servers\/([^/]+)\/(heartbeat|commands|events)$/);
    if (serverMatch) {
      const [, id, action] = serverMatch;
      const server = servers.get(id);
      if (!server || !authServer(req, server)) return json(res, 401, { error: "unauthorized" });

      if (req.method === "POST" && action === "heartbeat") {
        const body = await readBody(req);
        server.lastSeen = Date.now();
        if (Array.isArray(body.plugins)) server.plugins = body.plugins;
        for (const [plugin, enabled] of Object.entries(server.desired || {})) {
          const current = server.plugins.find(item => (typeof item === "string" ? item : item.name) === plugin);
          if (current && typeof current !== "string" && current.enabled !== enabled && !server.commands.some(command => command.plugin === plugin)) {
            server.commands.push({ id: crypto.randomUUID(), createdAt: new Date().toISOString(), type: enabled ? "PLUGIN_ENABLE" : "PLUGIN_DISABLE", plugin });
          }
        }
        persist(server);
        return json(res, 200, { ok: true });
      }
      if (req.method === "GET" && action === "commands") {
        const result = server.commands.splice(0, 1);
        persist(server);
        return json(res, 200, { commands: result });
      }
      if (req.method === "POST" && action === "events") {
        const body = await readBody(req);
        server.events.push({ at: new Date().toISOString(), ...body });
        server.events = server.events.slice(-200);
        persist(server);
        return json(res, 200, { ok: true });
      }
    }

    const commandMatch = url.pathname.match(/^\/api\/v1\/servers\/([^/]+)\/command$/);
    if (req.method === "POST" && commandMatch) {
      if (!authAdmin(req)) return json(res, 401, { error: "unauthorized" });
      const server = servers.get(commandMatch[1]);
      if (!server) return json(res, 404, { error: "server not registered" });
      const body = await readBody(req);
      const allowed = new Set(["PLUGIN_ENABLE", "PLUGIN_DISABLE", "PLUGIN_RESTART", "CONFIG_READ", "CONFIG_WRITE"]);
      if (!allowed.has(body.type) || !body.plugin) return json(res, 400, { error: "unsupported command" });
      const command = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...body };
      server.desired[body.plugin] = body.type !== "PLUGIN_DISABLE";
      server.commands.push(command);
      persist(server);
      return json(res, 202, { accepted: true, commandId: command.id });
    }

    if (req.method === "GET" && url.pathname === "/api/v1/servers") {
      if (!authAdmin(req)) return json(res, 401, { error: "unauthorized" });
      return json(res, 200, { servers: [...servers.values()].map(serverView) });
    }

    const deleteServerMatch = url.pathname.match(/^\/api\/v1\/servers\/([^/]+)$/);
    if (req.method === "DELETE" && deleteServerMatch) {
      if (!authAdmin(req)) return json(res, 401, { error: "unauthorized" });
      const id = deleteServerMatch[1];
      if (!servers.has(id)) return json(res, 404, { error: "server not registered" });
      servers.delete(id);
      if (serverCollection) void serverCollection.deleteOne({ _id: id });
      return json(res, 200, { ok: true });
    }

    return json(res, 404, { error: "not found" });
  } catch (error) {
    return json(res, 400, { error: error instanceof Error ? error.message : "bad request" });
  }
});

initializeMongo()
  .then(() => app.listen(port, "0.0.0.0", () => console.log(`perms.2 backend listening on ${port}`)))
  .catch((error) => {
    console.error("MongoDB connection failed:", error.message);
    process.exit(1);
  });
