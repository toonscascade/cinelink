# Build from the repository root: docker build -f apps/backend/Dockerfile .
FROM node:24-alpine

ENV NODE_ENV=production
WORKDIR /app

# Install only what the backend and its shared protocol package need.
COPY package.json package-lock.json ./
COPY apps/backend/package.json apps/backend/package.json
COPY apps/app/package.json apps/app/package.json
COPY packages/protocol/package.json packages/protocol/package.json
RUN npm ci --omit=dev --workspace @cinelink/backend --workspace @cinelink/protocol

COPY packages/protocol packages/protocol
COPY apps/backend apps/backend

ENV PORT=8787
EXPOSE 8787
USER node

CMD ["npm", "start", "-w", "@cinelink/backend"]
