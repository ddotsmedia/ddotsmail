# syntax=docker/dockerfile:1
# ONE image for the API, the worker and the gateway: they share a single production dependency tree
# (packages/server), so the host stores one copy instead of three. The service is chosen by the command.
# Build from the repo root: docker build -f deploy/docker/server.Dockerfile -t ddotmail/server .
ARG NODE_IMAGE=node:26-alpine

FROM ${NODE_IMAGE} AS build
RUN npm install -g pnpm@10.28.0 --no-fund --no-audit && npm cache clean --force
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter @ddotmail/server... \
 && pnpm --filter @ddotmail/server... build \
 && pnpm --filter @ddotmail/server deploy --legacy --prod /out \
 && sh deploy/docker/prune.sh /out

FROM ${NODE_IMAGE} AS runtime
ARG GIT_SHA=unknown
ARG VERSION=dev
LABEL project=ddotmail service=server org.opencontainers.image.revision=${GIT_SHA} org.opencontainers.image.version=${VERSION}
ENV DDOTMAIL_REVISION=${GIT_SHA} DDOTMAIL_VERSION=${VERSION}
ENV NODE_ENV=production
WORKDIR /app
# Only the pruned dependency tree: no sources, tests, docs, type declarations or source maps.
COPY --from=build --chown=node:node /out/node_modules ./node_modules
USER node
# Default: the API. Override the command for the worker, the gateway and migrations.
CMD ["node", "node_modules/@ddotmail/api/dist/main.js"]
