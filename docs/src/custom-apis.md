# Versioned custom APIs

Requires Node 22.18+ and the repository dependencies. Start the normal Node listener with `ORIGIN_HMAC_SECRET` configured (`npm run node` loads the root `.env`). APIs do not require Electron. `server.json` is optional for API-only use; it enables the existing repository/pipeline components. API state lives under `<state_dir>/apis`, default `.server/apis`.

Write `counter.auto.js` in a persistent directory owned by the listener's user:

```js
const api = new API({ id: 'counter', version: 1 });
api.get('/', () => ({ count: api.store.get('count') || 0 }));
api.post('/', {
    body: { type: 'object', properties: { increment: { type: 'integer', minimum: 1, maximum: 10 } }, required: ['increment'], additionalProperties: false }
}, ({ body }) => api.store.transaction(() => {
    const count = (api.store.get('count') || 0) + body.increment;
    api.store.set('count', count);
    return api.reply({ count }, 201);
}));
```

```sh
node src/main.ts node custom deploy /absolute/path/counter.auto.js
node src/main.ts node custom status
node src/main.ts node custom rollback counter 1
node src/main.ts node custom stop counter 1
```

These commands contact the existing loopback listener on port 8788; `--port` selects another port. They load root `.env` without changing it and HMAC-sign management requests. Deploy runs trusted source with the listener's user/environment. The sample defaults to owner-only access, so anonymous requests receive 404. Custom endpoints use the owner's dedicated API origin: `https://api.{domain}`, or `https://api-staging.jasouza.com` on staging. Website versioned paths redirect there; platform authentication and management remain on the website. Successful JSON has `{ data, meta: { request_id } }`; failures have `{ error: { code, message }, meta }`.

For owner browser calls, obtain a five-minute API delegation from the website using its session and CSRF protection. Keep the returned token in memory, and omit cookies when calling the API origin:

```js
const session = await (await fetch('/api/_/session', { credentials: 'same-origin' })).json();
const { data: access } = await (await fetch('/api/_/apis/access', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-jazu-work': '1', 'x-jazu-csrf': session.csrf },
    body: '{}'
})).json();
const result = await (await fetch(new URL('/api/counter/v1/', access.origin), {
    credentials: 'omit', headers: { 'x-jazu-api-session': access.token }
})).json();
```

The API origin ignores website cookies. Delegation is bound to that origin and the current owner session; logout revokes it. CORS permits the website without credentialed cookies. `jazu serve` prints a separate API port for local HTTP/TLS and forwards it through Tor when enabled, so local origins stay separate without additional LAN DNS.

For service access, `node src/main.ts node custom token` prints a new token and its hash once. Store the plaintext in the calling service and put only the hash plus allowed scopes in the API config. Choose `access: 'token'`, or use tokens to grant scoped operations on a public API. Route `scopes: ['counter:write']` requires those exact token scopes; owners bypass scopes. Tokens do not grant access to an owner-only API. Updating the source and redeploying replaces the active policy; scripts may also remove live `api.config.tokens` entries immediately.

Changing `version` to 2 and deploying keeps v1 available. Versions of an id must be authored in the same directory so they share one store. Starting the listener restores the exact saved source releases, even if authored files changed afterwards. Stopping removes restart intent. Candidate evaluation can perform application side effects, so use deliberate, reversible application migrations; rollback restores code, not database history.

The gateway uses existing `PERSONAL_ORIGIN`, `ORIGIN_HMAC_SECRET` and optional Cloudflare Access credentials. It fetches a safe manifest over signed transport, then sends a signed JSON call with verified owner/subject metadata. Access/token values never enter manifests or public status. The Node server accepts deployment/rollback/stop only from the separate `api-admin` signing context. Deploy the Worker and listener together to enable versioned routes; existing public unversioned API routes have no compatibility alias.

Source map: `shared/api/{types,routes}.ts` defines transport/matching; `server/api/{runtime,store,output}.ts` owns policy/handlers/SQLite; `{child,process,manager}.ts` owns script execution and deployment; `src/server/api/http.ts` owns signed origin ingress; `cloud/gateway.ts` owns edge routing; `src/action/operator/api.ts` owns local commands. Git and Docker ignore `.jazu-api-*.sqlite*` so store/sidecars are not shipped as authored source.

## Live updates and devices

```js
const api = new API({ id: 'sensors', version: 1, access: 'token',
    tokens: [{ hash: 'REPLACE_WITH_YOUR_TOKEN_SHA256', scopes: ['read', 'write', 'logs'] }]
});
api.stream('/events', { scopes: ['read'] }, () => api.pubsub.channel('temperature'));
api.post('/temperature', { scopes: ['write'], body: {
    type: 'object', properties: { c: { type: 'number' } }, required: ['c'], additionalProperties: false
} }, ({ body }) => ({ event_id: api.pubsub.publish('temperature', body) }));
api.socket('/echo', { scopes: ['write'] }, (_, socket) => {
    socket.send({ ready: true });
    socket.onmessage = value => socket.send({ echo: value });
});
api.stream('/logs', { scopes: ['logs'] }, () => api.logs);
api.get('/openapi.json', { scopes: ['read'] }, () => api.openapi());
api.get('/client', { scopes: ['read'] }, () => api.client()); // JSON envelope containing TypeScript text
```

Replace the token hash with an actual generated hash before deployment. `curl -N -H 'Authorization: Bearer YOUR_TOKEN' https://API_HOST/api/sensors/v1/events` receives SSE. Publish JSON to `/temperature` on that API origin using the write-scoped bearer; the next event contains that value. Reconnect with `Last-Event-ID` to replay retained events. Missing history or a restarted release returns 409; reconnect without the old cursor to begin a new stream.

For browser clients, POST `{}` as JSON to the API origin's stream/socket path with the bearer or `X-Jazu-Api-Session` header and `credentials: 'omit'`. The result contains `data.ticket`; treat it as opaque. Open an EventSource at that API origin's `/api/sensors/v1/events?ticket=...` or a WebSocket at `/api/sensors/v1/echo?ticket=...` (use `wss:` on HTTPS). Each ticket can be used once and expires after 30 seconds. Owner tickets stay bound to the current website session without forwarding its cookie. Tickets are credentials: do not put their URLs in analytics or shared logs. WebSocket messages are JSON; replies are `{id,event,data}`. SSE `jazu-error` or WebSocket closure means reconnect after resolving authorization/history/origin availability. Streams expire after 15 minutes, so reconnecting is part of a client implementation.

Channels retain up to 256 events/256 KiB and JSON events are at most 16 KiB. The Node child rechecks each subscriber's current policy and sends matching event batches through one producer socket per release. `Api_Live` fans them out using hibernating sockets; there is no origin polling. Owner sessions are also checked at delivery. Cloudflare plan limits still apply. Browsers outside the website/API origins, upgrades without tickets, and REST endpoints requested as WebSockets are rejected. Explicit `api.log('info', 'message')` writes to `api.logs`; console output and environment variables are never automatically exposed.

For MQTT devices, add declared secrets to `new API({ ..., secrets: ['MQTT_USER', 'MQTT_PASSWORD'] })` and register this during initialization:

```js
const bridge = api.pubsub.mqtt({
    url: 'mqtts://YOUR_BROKER:8883', prefix: 'owner/sensors/',
    topics: ['temperature'], publish: ['commands'],
    username_secret: 'MQTT_USER', password_secret: 'MQTT_PASSWORD'
});
api.post('/commands', { scopes: ['write'] }, async ({ body }) => {
    await bridge.ready;
    await bridge.publish('commands', body);
    return { sent: true };
});
```

The bridge connects only after the release activates. Do not await readiness at script top level: a candidate must finish initialization before it can activate. Exact broker topics under `owner/sensors/temperature` become local `temperature` events; publications go to `owner/sensors/commands`. The broker's ACLs must enforce those prefixes. The bridge uses MQTT 5, TLS except on loopback, QoS 0 and no retained publications. Offline publication fails without a queue. Device retention/recovery is an application decision, not a delivery guarantee.

## Owner Sessions

Choose an API version with its radio control before rolling back or stopping it. Tab reaches the selected version; arrow keys choose another version. The API link opens that version on its isolated API origin. Selection stays on that version after a status refresh, and mutation controls lock selection while a request is pending. An empty supervisor displays “No API versions deployed.”

Changing the Server selector disposes the previous node's API panel and aborts its pending requests. A delayed status response cannot replace the new node's versions. Deployment errors retain the entered source path and previous release. These controls use the same owner/passkey and CSRF checks as the API administration BFF.

On `/server`, open Sessions and use Custom APIs. Enter an absolute `.auto.js` path that exists in the Node listener's filesystem and deploy it. Each version shows its source path and online state, plus rollback (when a previous release exists) and stop. Changes require a current owner session and CSRF. A failed candidate keeps the prior version active; the entered path and loaded list remain available for correction. Browser automation scripts/windows and Node API releases are separate sessions, even when they use similarly named source files.

The fixed BFF is GET `/api/_/apis`, POST `/api/_/apis/deploy` with `{source}`, and POST `/api/_/apis/rollback|stop` with `{id,version}`. It never sends cookies/bearers to the supervisor and cannot execute arbitrary supervisor commands. The node selector targets that node's supervisor; API links use the isolated public origin. API ids have durable node ownership across versions. A conflict identifies the existing holder; an offline holder never causes fallback to another server. Preserve `registry-revision.json` with API state, and stop the final version to release its id.

Verification uses real Node child processes, SQLite/D1, HTTP/TLS listeners, a bundled workerd Worker and synthetic secrets. It covers failed replacement, rollback, node conflicts and offline startup, replay, owner delegation/revocation, origin and cookie boundaries, fanout, scopes, route ordering, schemas and timeouts. See [APISERVER.md](../../APISERVER.md) for policy and transport limits.

## APIs published by automation scripts

Scripts run as `application/auto-javascript` in the personal-server browser agent use the named API interface:

```js
const api = new API('test', { public: true });
api.get('', () => ({ msg: 'Hello World' }));
await new Promise(() => {});
```

While this script is running and the agent is connected, `GET /api/test` returns `{"msg":"Hello World"}`. The root path also accepts a trailing slash. Named APIs default to private; without `public: true`, only the authenticated site owner can call them. Stopping the script removes its published routes. Unknown and inaccessible private APIs both return 404; a known API with an offline agent returns 503. The hub applies its existing public request limits and the gateway filters response headers and sandboxes HTML.

These routes use the browser agent's existing API registry and relay. `/api/{id}/v{n}` retains precedence and continues to use the separate versioned Node API platform above. Deploy the updated website Worker to activate named automation routing; pushing Git branches does not itself replace an already running Worker or server image.
