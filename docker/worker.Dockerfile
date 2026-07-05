FROM node:22-alpine
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@11.9.0 --activate
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/api/package.json packages/api/
COPY packages/worker/package.json packages/worker/
COPY packages/shared/prisma packages/shared/prisma
# sharp and lightningcss (pulled in via @tailwindcss/postcss / @tailwindcss/oxide) ship
# prebuilt native binaries as optionalDependencies (node-vibrant is pure JS/jimp, no native
# binding). pnpm-workspace.yaml's supportedArchitectures (this pnpm version reads it there,
# not package.json's "pnpm" field) keeps the linux-musl variants resolved in the lockfile
# so this frozen install can select and fetch them when run inside this alpine/musl image.
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/worker packages/worker
RUN pnpm --filter @dilaman/shared db:generate \
 && pnpm --filter @dilaman/shared build \
 && pnpm --filter @dilaman/worker build
CMD ["node", "packages/worker/dist/index.js"]
