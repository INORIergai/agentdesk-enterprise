# 控制面镜像：Node 20 + Fastify，构建上下文为仓库根
# 说明：单阶段构建，保留完整 workspace 依赖，确保 pnpm 符号链接在镜像内有效。
FROM node:20-alpine

WORKDIR /repo
# 内网/国内构建默认走镜像源，可用 --build-arg NPM_REGISTRY=https://registry.npmjs.org 覆盖
ARG NPM_REGISTRY=https://registry.npmmirror.com
RUN npm config set registry "$NPM_REGISTRY" && npm i -g pnpm@9.15.9 && pnpm config set registry "$NPM_REGISTRY"

# 仅复制构建所需的最小 workspace 子集
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
COPY packages ./packages
COPY apps/control-plane ./apps/control-plane
# 运行时（seed/manifest 校验/建表）会在启动时读取 specs/ 与 db/，必须随镜像带入
COPY specs ./specs
COPY db ./db

# 安装依赖（仅控制面及其 workspace 依赖）并编译
RUN pnpm install --frozen-lockfile=false --filter @agentdesk/control-plane... \
 && pnpm --filter @agentdesk/shared-types build \
 && pnpm --filter @agentdesk/control-plane build

ENV NODE_ENV=production
WORKDIR /repo/apps/control-plane

EXPOSE 3001
CMD ["node", "dist/index.js"]
