# perms.2 Backend Beta

Railway deployment:

1. Deploy this `backend` directory as a Node service.
2. Set `ADMIN_TOKEN` to a long random value.
3. Set `MONGODB_URI` to the MongoDB Atlas connection string and optionally `MONGODB_DATABASE=perms2`.
4. Use the Railway service URL as `backendUrl` in the manager plugin.

MongoDB Atlas is used when `MONGODB_URI` is set. Without it, the backend falls back to temporary in-memory storage for local testing.

Admin examples:

```powershell
curl.exe -H "x-admin-token: YOUR_ADMIN_TOKEN" https://YOUR-RAILWAY-URL/api/v1/servers
curl.exe -X POST -H "x-admin-token: YOUR_ADMIN_TOKEN" -H "content-type: application/json" -d '{"type":"PLUGIN_DISABLE","plugin":"SimpleTrade"}' https://YOUR-RAILWAY-URL/api/v1/servers/SERVER_ID/command
```

Only the documented command types are accepted. Arbitrary shell commands and arbitrary filesystem paths are intentionally not supported.
