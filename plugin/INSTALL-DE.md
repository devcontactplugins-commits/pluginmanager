# Installation auf deinem Minecraft-Server

1. Kopiere `perms-2-0.1.0-beta.1.jar` in den Serverordner `plugins`.
2. Starte den Server einmal neu.
3. Öffne `plugins/perms.2/config.yml`.
4. Trage ein:

```yaml
backend-url: "https://pluginmanager.up.railway.app"
server-id: "fleysmp-main"
server-name: "Fleysmp Hauptserver"
server-token: "HIER_EIN_LANGES_EIGENES_TOKEN_EINTRAGEN"
poll-seconds: 5
```

5. Starte den Server neu.
6. Öffne die Railway-Weboberfläche und trage dort dein Railway-`ADMIN_TOKEN` ein.

Der `server-token` ist ein eigenes Geheimnis für diesen Minecraft-Server. Er muss nicht mit dem `ADMIN_TOKEN` identisch sein und darf nicht öffentlich geteilt werden.

Nach dem Start sollte `perms.2` im Serverlog erscheinen und der Server nach wenigen Sekunden in der Weboberfläche auftauchen.

Für einen zweiten Server verwendest du dieselbe JAR, aber eine eigene `config.yml`:

```yaml
backend-url: "https://pluginmanager.up.railway.app"
server-id: "exaroton-test"
server-name: "Exaroton Testserver"
server-token: "EIN_ANDERES_LANGES_TOKEN"
poll-seconds: 5
```

Die Domain `tomtom_.exaroton.me` muss nicht eingetragen werden. Die Verbindung läuft vom Plugin aus nach außen zu Railway. Beide Server erscheinen danach in derselben Oberfläche.

Die Beta steuert Plugins einzeln. Der Minecraft-Server selbst wird dabei nicht heruntergefahren.
