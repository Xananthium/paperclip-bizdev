# Pursenda — single image that runs both the web app (next start) and the
# worker (tsx). Per-customer branding is entirely env-driven at runtime, so the
# SAME image is every customer's instance. Postgres is a separate compose
# service (not embedded) inside the bundle.
FROM node:24-slim AS base
RUN npm install -g pnpm@11
WORKDIR /app

# ---- deps (cached) ----
FROM base AS deps
# pnpm-workspace.yaml carries the build-script allowlist (esbuild for the tsx
# worker, sharp for Next) — it MUST be present at install time or pnpm 11 blocks
# those builds and hard-fails.
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile=false

# ---- build ----
FROM deps AS build
COPY . .
# The Next build's static-generation workers each take V8's default heap and
# together OOM-abort (SIGABRT) inside the ~8GB Docker VM — cap the heap so
# the sum stays inside the cgroup limit.
ENV NODE_OPTIONS=--max-old-space-size=6144
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

# ---- runtime ----
FROM build AS runtime
ENV NODE_ENV=production
COPY deploy/docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh
EXPOSE 3200
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
# Default command = web (pnpm start binds :3200); the worker service
# overrides with `pnpm worker`.
CMD ["pnpm", "start"]
