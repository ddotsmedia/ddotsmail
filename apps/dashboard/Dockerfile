# syntax=docker/dockerfile:1
# Build from the repo root: docker build -f apps/dashboard/Dockerfile -t ddotmail-dashboard .
ARG NODE_IMAGE=node:26-alpine

FROM ${NODE_IMAGE} AS build
RUN npm install -g pnpm@10.28.0 --no-fund --no-audit && npm cache clean --force
WORKDIR /repo
# Rewrites are fixed at build time: point /api/* at the API service on the compose network.
ARG API_INTERNAL_URL=http://api:4500
ENV NEXT_TELEMETRY_DISABLED=1 API_INTERNAL_URL=${API_INTERNAL_URL}
COPY . .
RUN pnpm install --frozen-lockfile --filter @ddotmail/dashboard... && pnpm --filter @ddotmail/dashboard... build

FROM ${NODE_IMAGE} AS runtime
ARG GIT_SHA=unknown
ARG VERSION=dev
LABEL project=ddotmail service=dashboard org.opencontainers.image.revision=${GIT_SHA} org.opencontainers.image.version=${VERSION}
ENV DDOTMAIL_REVISION=${GIT_SHA} DDOTMAIL_VERSION=${VERSION}
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=4501 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/dashboard/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/dashboard/.next/static ./apps/dashboard/.next/static
USER node
EXPOSE 4501
CMD ["node", "apps/dashboard/server.js"]
