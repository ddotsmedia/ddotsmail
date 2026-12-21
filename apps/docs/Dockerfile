# syntax=docker/dockerfile:1
# Build from the repo root: docker build -f apps/docs/Dockerfile -t ddotmail-docs .
ARG NODE_IMAGE=node:26-alpine
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.27-alpine

FROM ${NODE_IMAGE} AS build
RUN npm install -g pnpm@10.28.0 --no-fund --no-audit && npm cache clean --force
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter @ddotmail/docs... && pnpm --filter @ddotmail/docs build

FROM ${NGINX_IMAGE} AS runtime
ARG GIT_SHA=unknown
ARG VERSION=dev
LABEL project=ddotmail service=docs org.opencontainers.image.revision=${GIT_SHA} org.opencontainers.image.version=${VERSION}
COPY --from=build /repo/apps/docs/dist /usr/share/nginx/html
EXPOSE 8080
