FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY angular.json .postcssrc.json ./
COPY api api
COPY web web
COPY preview/src/landing.html preview/src/landing.css ./preview/src/
COPY scripts/build-landing.mjs ./scripts/
RUN npm run build
FROM node:24-trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client-17 gpg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --from=build /app/dist dist
COPY sql sql
USER node
EXPOSE 8080
HEALTHCHECK --interval=20s --timeout=6s --start-period=45s CMD ["node","-e","fetch('http://127.0.0.1:8080/api/health').then(x=>process.exit(x.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","dist/api/main.js"]
