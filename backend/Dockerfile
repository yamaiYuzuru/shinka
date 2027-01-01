FROM node:24-bookworm-slim AS build
WORKDIR /srv
COPY package*.json ./
RUN --mount=type=secret,id=ca if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; npm ci --no-audit
COPY src src
COPY tsconfig.json .
RUN npm run build && npm prune --omit=dev
FROM node:24-bookworm-slim
WORKDIR /srv
COPY --from=build --chown=node:node /srv/dist dist
COPY --from=build --chown=node:node /srv/node_modules node_modules
COPY --chown=node:node package.json .
USER node
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 CMD ["node","dist/healthcheck.js"]
CMD ["node","dist/app.js"]
