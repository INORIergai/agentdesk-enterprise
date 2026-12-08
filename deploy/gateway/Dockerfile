# 网关镜像：构建 Admin Web 静态包 + Nginx 反代（构建上下文为仓库根）
FROM node:20-alpine AS build
WORKDIR /repo
# 内网/国内构建默认走镜像源，可用 --build-arg NPM_REGISTRY=https://registry.npmjs.org 覆盖
ARG NPM_REGISTRY=https://registry.npmmirror.com
RUN npm config set registry "$NPM_REGISTRY" && npm i -g pnpm@9.15.9 && pnpm config set registry "$NPM_REGISTRY"
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
COPY packages ./packages
COPY apps/admin-web ./apps/admin-web
RUN pnpm install --frozen-lockfile=false --filter @agentdesk/admin-web... \
 && pnpm --filter @agentdesk/shared-types build \
 && pnpm --filter @agentdesk/admin-web build

FROM nginx:1.27-alpine
COPY infra/nginx/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /repo/apps/admin-web/dist /usr/share/nginx/html/admin
EXPOSE 80
