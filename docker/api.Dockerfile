FROM node:22-alpine
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@11.9.0 --activate
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/api/package.json packages/api/
COPY packages/worker/package.json packages/worker/
COPY packages/shared/prisma packages/shared/prisma
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/api packages/api
RUN pnpm --filter @dilaman/shared db:generate \
 && pnpm --filter @dilaman/shared build \
 && pnpm --filter @dilaman/api build
CMD ["sh", "-c", "pnpm --filter @dilaman/shared db:deploy && node packages/api/dist/index.js"]
