#!/usr/bin/env node
// Sits between cloudflared and the local ICP gateway on the staging runner.
//
// The local gateway picks the canister from the request's host name. Setting
// cloudflared's httpHostHeader is not enough: cloudflared then sends the public
// name (staging.ployball.fun) as X-Forwarded-Host, and the gateway prefers that
// header, so it answers 400 "domain is not served by this gateway". This proxy
// sets Host to the frontend canister's local name and drops the forwarding
// headers. /api/ calls on the same origin reach the backend the same way.
//
// Usage: staging-proxy.mjs <listen port> <upstream port> <host header>
import http from 'node:http';

const [listenPort, upstreamPort, hostHeader] = process.argv.slice(2);
if (!listenPort || !upstreamPort || !hostHeader) {
  console.error('usage: staging-proxy.mjs <listen port> <upstream port> <host header>');
  process.exit(2);
}

const DROP = new Set(['host', 'forwarded', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-for', 'x-forwarded-port']);

http
  .createServer((req, res) => {
    const headers = { host: hostHeader };
    for (const [k, v] of Object.entries(req.headers)) if (!DROP.has(k)) headers[k] = v;
    const up = http.request(
      { host: '127.0.0.1', port: Number(upstreamPort), method: req.method, path: req.url, headers },
      (upRes) => {
        res.writeHead(upRes.statusCode ?? 502, upRes.headers);
        upRes.pipe(res);
      },
    );
    up.on('error', (err) => {
      console.error(`${req.method} ${req.url}: ${err.message}`);
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
      res.end('local ICP gateway unreachable\n');
    });
    req.pipe(up);
  })
  .listen(Number(listenPort), '127.0.0.1', () => {
    console.log(`staging proxy :${listenPort} -> :${upstreamPort} as ${hostHeader}`);
  });
