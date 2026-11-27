FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM dependencies AS web-local
COPY . .
CMD ["npm", "run", "dev"]

FROM dependencies AS api-build
COPY shared shared
COPY api api
COPY engine/contract engine/contract
RUN ./node_modules/.bin/esbuild api/server.ts --bundle --packages=external --platform=node --format=esm --outfile=dist-api/server.mjs \
 && npm prune --omit=dev

FROM node:22-bookworm-slim AS api
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=api-build --chown=node:node /app/node_modules node_modules
COPY --from=api-build --chown=node:node /app/dist-api dist-api
USER node
CMD ["node", "dist-api/server.mjs"]
