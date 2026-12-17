# syntax=docker/dockerfile:1
# Build from the repo root: docker build -f apps/dashboard/Dockerfile -t ddotmail-dashboard .
ARG NODE_IMAGE=node:26-alpine

FROM ${NODE_IMAGE} AS build
RUN npm install -g pnpm@10.28.0 --no-fund --no-audit && npm cache clean --force
WORKDIR /repo
# Rewrites are fixed at build time: point /api/* and /docs/* at the services on the compose network.
ARG API_INTERNAL_URL=http://ddotmail-api:4500
ARG DOCS_INTERNAL_URL=http://ddotmail-docs:8080
ENV NEXT_TELEMETRY_DISABLED=1 API_INTERNAL_URL=${API_INTERNAL_URL} DOCS_INTERNAL_URL=${DOCS_INTERNAL_URL}
COPY . .
RUN pnpm install --frozen-lockfile --filter @ddotmail/dashboard... && pnpm --filter @ddotmail/dashboard... build

FROM ${NODE_IMAGE} AS runtime
ARG GIT_SHA=unknown
ARG VERSION=dev
LABEL project=ddotmail service=dashboard org.opencontainers.image.revision=${GIT_SHA} org.opencontainers.image.version=${VERSION}
# The status page probes the same services at run time, so the addresses are needed here too.
ARG API_INTERNAL_URL=http://ddotmail-api:4500
ARG DOCS_INTERNAL_URL=http://ddotmail-docs:8080
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=4501 HOSTNAME=0.0.0.0 \
    API_INTERNAL_URL=${API_INTERNAL_URL} DOCS_INTERNAL_URL=${DOCS_INTERNAL_URL} \
    DDOTMAIL_REVISION=${GIT_SHA} DDOTMAIL_VERSION=${VERSION}
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/dashboard/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/dashboard/.next/static ./apps/dashboard/.next/static
COPY --from=build --chown=node:node /repo/apps/dashboard/public ./apps/dashboard/public
USER node
EXPOSE 4501
CMD ["node", "apps/dashboard/server.js"]
