# Exposing the local CRM at crm.digitaldisconnections.com

Plan (from infra, 2026-07-22): app stays on Mal's Mac; a persistent tunnel
carries traffic from a public subdomain to `localhost:3200`. Infra wires DNS
and the public-facing proxy (with basic auth); we run the connector here.

The app itself runs 24/7 via launchd (`launchctl list | grep com.paperclip.crm`):

| agent                    | command         | port | log                          |
|--------------------------|-----------------|------|------------------------------|
| com.paperclip.crm.db     | pnpm db:start   | 5433 | /tmp/paperclip-crm-db.log    |
| com.paperclip.crm.web    | pnpm start      | 3200 | /tmp/paperclip-crm-web.log   |
| com.paperclip.crm.worker | pnpm worker     | —    | /tmp/paperclip-crm-worker.log|

Web serves the PRODUCTION build. To publish local changes:
`cd ~/repos/paperclip-bizdev && pnpm build && launchctl kickstart -k gui/501/com.paperclip.crm.web`

## Option A — Cloudflare named tunnel (needs the zone on Cloudflare)

Infra sends a connector token. Then:

```sh
sed "s/TOKEN_GOES_HERE/<token>/" deploy/local-tunnel/com.paperclip.crm.tunnel-cloudflared.plist \
  > ~/Library/LaunchAgents/com.paperclip.crm.tunnel.plist
launchctl bootstrap gui/501 ~/Library/LaunchAgents/com.paperclip.crm.tunnel.plist
```

## Option B — SSH reverse tunnel to infra's server (works with Namecheap DNS as-is)

Infra gives us `user@host` (SSH access for our key) and a loopback port on the
server, e.g. 13200. Their proxy (Caddy/nginx) serves
`crm.digitaldisconnections.com` → `127.0.0.1:13200` with TLS + basic auth.

Edit USER_AT_HOST / REMOTE_PORT in
`deploy/local-tunnel/com.paperclip.crm.tunnel-ssh.plist`, copy it to
`~/Library/LaunchAgents/com.paperclip.crm.tunnel.plist`, bootstrap as above.
launchd's KeepAlive restarts the tunnel if the connection drops
(ExitOnForwardFailure makes a dead forward exit the process so it recycles).

## Notes

- `DEMO_AUTO_LOGIN_EMAIL` is set, so anyone reaching the app is logged in —
  the public hostname MUST sit behind basic auth or an allowlist until that
  flag is removed.
- Email sending is fail-closed (`SENDING_ENABLED` unset → no sends).
- `APP_BASE_URL` in `.env` is already `https://crm.digitaldisconnections.com`.
