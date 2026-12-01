# Public agency reads: Nginx step 2

This completes the proxy part of backend commit `96521dd`. Frontend registration
integration remains in steps 3–4. No deployment, database, authentication logic
or CAPTCHA configuration is changed by this commit.

## Routing and read budgets

`docker/nginx.conf.template` gives both public lists a shared, independent
`public_agency_reads` zone (1 MiB, 1 read/second per socket IP, burst 20 without
delay). GET/HEAD have a key; other methods have an empty key and do not consume
the read budget. Network previews retain their separate existing zone/cache.

The matched paths are exactly these, including optional slash redirect aliases:

- `/api/v1/agency/agency-options`: GET and CORS OPTIONS only. Other methods
  return JSON 405 with `Allow: GET, OPTIONS`. Nonempty query strings return JSON
  422 before cache lookup, including when a valid response is already cached.
- `/api/v1/agency/agencies/`: legacy reads retain pages, searches and redirect
  behavior. All methods pass through uncached, including authenticated POST
  creation. Only reads consume the new budget. Existing write timeouts and
  authentication/role checks remain in place.

The locations are tightly anchored: they do not capture agency UUID details,
network previews, `/auth` or `/api/v1/supervision`. Alternating old/new list
URLs, changing pagination/query values or using slash aliases cannot obtain
separate read budgets. Locally rejected invalid queries/methods never reach the
backend or the shared cache.

Nginx limit rejections return JSON 429, `Retry-After: 1`, `Cache-Control:
no-store` and the security headers. An upstream 429 keeps the backend's own
Retry-After value; it is not intercepted and rewritten as an edge rejection.

## Shared cache boundary

The new directory alone has a shared disk cache, capped at 8 MiB with a 1 MiB
key zone and one-hour inactivity/default freshness. The backend's Cache-Control
still governs freshness and can forbid storage. Concurrent cold reads share a
fill (`proxy_cache_lock`); failed responses and redirects are never stored.
Expired entries are refreshed synchronously; errors are not hidden by a stale
success. `X-Elettra-Cache` exposes MISS/HIT/BYPASS for verification.

Shared caching is reserved for anonymous requests without Authorization,
Cookie or Origin. Other requests still work, but bypass cache lookup and
storage. In particular Origin-bearing requests reach the backend so its CORS
allowlist cannot be masked by a previously cached response without CORS
headers. OPTIONS preflights are forwarded and never cached. No new origins are
allowed by Nginx.

Upstream no-store/no-cache, Vary and Set-Cookie protections are respected;
there are no blanket proxy-ignore-header overrides. Only upstream 200 may be
stored, and non-200 directory responses are sent downstream with no-store.
The legacy list never uses shared caching, so search/page responses cannot be
confused. Cookies, credentials and request bodies for authenticated legacy
writes are forwarded intact.

Both dedicated locations overwrite X-Real-IP **and** X-Forwarded-For with the
socket peer rather than appending client-supplied values. Before deployment,
configure the backend's explicit trusted proxy addresses and Uvicorn trust for
the actual topology (see `backend/docs/public-agency-directory.md`). If there is
another proxy in front of this Nginx, configure only that proxy's trusted IP
sources at the edge; do not accept arbitrary forwarding headers or enable
wildcard trust. Direct access to the backend must not bypass the edge.

## Focused validation

```sh
# Linux + Docker. Explicitly obtain the image first, or use a cached Elettra
# nginx image. The test itself never pulls images.
docker pull nginx:alpine
taskset --cpu-list 0-7 npm run test:public-agency-proxy

# Cached-image alternative (example from local development):
ELETTRA_NGINX_TEST_IMAGE=elettra-frontend-local:supervisor-agency-cache-b78b01c \
  taskset --cpu-list 0-7 npm run test:public-agency-proxy
```

The opt-in test renders the actual production template and runs nginx -t plus
real HTTP requests through a temporary Nginx container. Its deterministic
upstream is an ephemeral Node HTTP server, not an application backend. All
ports bind to loopback; the container is read-only except bounded tmpfs cache
and PID directories. It inherits at most eight allowed CPUs. It is removed with
its temporary configuration on completion; no application container, volume or
business data is touched. Run it before/after browser suites, not during their
execution, because Docker lifecycle operations can interrupt browser networking.

It checks invalid requests with cold/warm cache, CORS, error caching,
Set-Cookie/no-store, concurrent fills, HITs, credential/Origin bypass, forged IP
headers, uncached legacy pages, a shared 429 budget and independence of writes,
authentication, private lists and map caching. Existing proxy/redirect unit
regressions also remain applicable. The release workflow runs this proxy gate
before the production bundle/browser smoke tests on its verification runner.

Reference: [Nginx proxy cache directives](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)
and [request rate limiting](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html).
