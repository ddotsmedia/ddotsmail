# syntax=docker/dockerfile:1
# Build from the repo root: docker build -f apps/gateway/Dockerfile -t ddotmail-gateway .
ARG NODE_IMAGE=node:26-alpine

FROM ${NODE_IMAGE} AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm --filter @ddotmail/gateway... build \
 && pnpm --filter @ddotmail/gateway deploy --legacy --prod /out

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 4502
CMD ["node", "dist/main.js"]
