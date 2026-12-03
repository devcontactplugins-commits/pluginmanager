package net.fleysmp.perms2;

import org.bukkit.Bukkit;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.plugin.Plugin;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.HashMap;
import java.util.Base64;
import java.util.concurrent.CompletableFuture;
import java.util.UUID;

public final class Perms2Plugin extends JavaPlugin {
    private static final String DEFAULT_PRIVATE_KEY = "MC4CAQAwBQYDK2VwBCIEIGlACzEbRK5fZZZEv/uT2a4fXmUWD4Ok6ebvGbtHjggJ";
    private final HttpClient http = HttpClient.newHttpClient();
    private String backendUrl;
    private String serverId;
    private String serverName;
    private String serverToken;
    private volatile boolean registered;
    private PrivateKey signingKey;
    private Path controlFile;
    private final Map<String, ControlState> controlStates = new HashMap<>();
    private record ControlState(boolean enabled, long issuedAt, String signature) {}

    @Override public void onEnable() {
        saveDefaultConfig();
        initializeSigning();
        backendUrl = getConfig().getString("backend-url", "https://pluginmanager.up.railway.app").replaceAll("/$", "");
        serverId = getConfig().getString("server-id", "");
        serverName = getConfig().getString("server-name", Bukkit.getServer().getName());
        serverToken = getConfig().getString("server-token", "");
        boolean changed = false;
        if (serverId.isBlank() || serverId.equalsIgnoreCase("change-me")) {
            serverId = "server-" + UUID.randomUUID().toString().substring(0, 8);
            getConfig().set("server-id", serverId);
            changed = true;
        }
        if (serverToken.isBlank() || serverToken.equalsIgnoreCase("change-me")) {
            serverToken = UUID.randomUUID().toString().replace("-", "") + UUID.randomUUID().toString().replace("-", "");
            getConfig().set("server-token", serverToken);
            changed = true;
        }
        if (changed) saveConfig();
        if (backendUrl.isBlank() || serverId.isBlank() || serverToken.isBlank()) {
            getLogger().warning("Configure backend-url, server-id and server-token in config.yml");
            return;
        }
        register();
        long ticks = Math.max(20L, getConfig().getLong("poll-seconds", 5) * 20L);
        Bukkit.getScheduler().runTaskTimerAsynchronously(this, this::poll, ticks, ticks);
        getLogger().info("perms.2 enabled");
    }

    private List<String> pluginNames() {
        List<String> result = new ArrayList<>();
        for (Plugin plugin : Bukkit.getPluginManager().getPlugins()) result.add(plugin.getName());
        return result;
    }

    private void register() {
        post("/api/v1/servers/register", "{\"id\":" + quote(serverId) + ",\"name\":" + quote(serverName) + ",\"token\":" + quote(serverToken) + ",\"plugins\":" + pluginStatesJson() + "}")
                .thenAccept(body -> { registered = true; getLogger().info("Backend registration successful for server-id " + serverId); })
                .exceptionally(error -> { registered = false; getLogger().warning("Backend registration failed: " + rootMessage(error)); return null; });
    }

    private void poll() {
        try {
            if (!registered) { register(); return; }
            String commands = request("GET", "/api/v1/servers/" + enc(serverId) + "/commands", null).join();
            // Minimal parser for the beta command envelope. The backend returns one command object at a time in this loop.
            if (commands.contains("PLUGIN_DISABLE")) { String plugin = extract(commands, "plugin"); Bukkit.getScheduler().runTask(this, () -> { disable(plugin); writeControlState(plugin, false); }); }
            else if (commands.contains("PLUGIN_ENABLE")) { String plugin = extract(commands, "plugin"); Bukkit.getScheduler().runTask(this, () -> { enable(plugin); writeControlState(plugin, true); }); }
            else if (commands.contains("PLUGIN_RESTART")) { String plugin = extract(commands, "plugin"); Bukkit.getScheduler().runTask(this, () -> { disable(plugin); enable(plugin); writeControlState(plugin, true); }); }
            post("/api/v1/servers/" + enc(serverId) + "/heartbeat", "{\"plugins\":" + pluginStatesJson() + "}");
        } catch (Exception error) { registered = false; getLogger().warning("Backend poll failed: " + rootMessage(error)); }
    }

    private static String rootMessage(Throwable error) {
        Throwable current = error;
        while (current.getCause() != null) current = current.getCause();
        return current.getMessage() == null ? current.getClass().getSimpleName() : current.getMessage();
    }

    private void disable(String name) { if (name == null || name.equals(getName())) return; Plugin p = Bukkit.getPluginManager().getPlugin(name); if (p != null && p.isEnabled()) Bukkit.getPluginManager().disablePlugin(p); }
    private void enable(String name) { if (name == null || name.equals(getName())) return; Plugin p = Bukkit.getPluginManager().getPlugin(name); if (p != null && !p.isEnabled()) Bukkit.getPluginManager().enablePlugin(p); }

    private void initializeSigning() {
        try {
            String encoded = getConfig().getString("signing.private-key", "");
            if (encoded == null || encoded.isBlank()) { encoded = DEFAULT_PRIVATE_KEY; getConfig().set("signing.private-key", encoded); saveConfig(); }
            signingKey = KeyFactory.getInstance("Ed25519").generatePrivate(new PKCS8EncodedKeySpec(Base64.getDecoder().decode(encoded)));
            controlFile = Path.of(getServer().getWorldContainer().toPath().toString(), getConfig().getString("signing.control-file", "perms.2/control.state"));
            Files.createDirectories(controlFile.getParent());
            if (Files.exists(controlFile)) for (String line : Files.readAllLines(controlFile, StandardCharsets.UTF_8)) {
                String[] parts = line.split("\\|", 4);
                if (parts.length == 4) controlStates.put(parts[0], new ControlState(Boolean.parseBoolean(parts[1]), Long.parseLong(parts[2]), parts[3]));
            }
        } catch (Exception error) { getLogger().warning("Signierte Plugin-Steuerung konnte nicht initialisiert werden: " + error.getMessage()); }
    }

    private void writeControlState(String plugin, boolean enabled) {
        if (plugin == null || signingKey == null || controlFile == null) return;
        try {
            long issuedAt = System.currentTimeMillis();
            String payload = plugin + "|" + enabled + "|" + issuedAt;
            Signature signature = Signature.getInstance("Ed25519");
            signature.initSign(signingKey);
            signature.update(payload.getBytes(StandardCharsets.UTF_8));
            controlStates.put(plugin, new ControlState(enabled, issuedAt, Base64.getEncoder().encodeToString(signature.sign())));
            List<String> lines = controlStates.entrySet().stream().sorted(Map.Entry.comparingByKey()).map(entry -> entry.getKey() + "|" + entry.getValue().enabled() + "|" + entry.getValue().issuedAt() + "|" + entry.getValue().signature()).toList();
            Files.write(controlFile, lines, StandardCharsets.UTF_8, StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING);
        } catch (Exception error) { getLogger().warning("Signierte Plugin-Steuerung konnte nicht gespeichert werden: " + error.getMessage()); }
    }

    private String pluginStatesJson() {
        StringBuilder json = new StringBuilder("[");
        boolean first = true;
        for (Plugin plugin : Bukkit.getPluginManager().getPlugins()) {
            if (!first) json.append(',');
            first = false;
            json.append("{\"name\":").append(quote(plugin.getName())).append(",\"enabled\":").append(plugin.isEnabled()).append('}');
        }
        return json.append(']').toString();
    }

    private CompletableFuture<String> post(String path, String body) { return request("POST", path, body); }
    private CompletableFuture<String> request(String method, String path, String body) {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(backendUrl + path)).header("x-manager-token", serverToken);
        if ("POST".equals(method)) b.header("content-type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body == null ? "{}" : body)); else b.GET();
        return http.sendAsync(b.build(), HttpResponse.BodyHandlers.ofString()).thenApply(response -> {
            if (response.statusCode() < 200 || response.statusCode() >= 300) throw new IllegalStateException("HTTP " + response.statusCode() + " from backend: " + response.body());
            return response.body();
        });
    }

    private static String quote(String s) { return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\""; }
    private static String toJson(List<String> values) { return values.stream().map(Perms2Plugin::quote).reduce("[", (a, b) -> a.equals("[") ? a + b : a + "," + b) + "]"; }
    private static String extract(String json, String key) { String marker = quote(key) + ":\""; int start = json.indexOf(marker); if (start < 0) return null; start += marker.length(); int end = json.indexOf('"', start); return end < 0 ? null : json.substring(start, end); }
    private static String enc(String value) { return value.replace(" ", "%20"); }

    @Override public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        if (args.length == 1 && args[0].equalsIgnoreCase("status")) { sender.sendMessage("perms.2 aktiv; Backend: " + backendUrl); return true; }
        sender.sendMessage("/perms2 status"); return true;
    }
}
