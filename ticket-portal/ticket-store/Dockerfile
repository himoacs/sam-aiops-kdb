# Build context is ticket-portal/ (see docker-compose.yaml) so the shared
# topic + reducer modules can be copied in next to the service.
FROM node:22-alpine
WORKDIR /app/ticket-store
COPY ticket-store/package.json ticket-store/package-lock.json ./
RUN npm ci --omit=dev
COPY shared /app/shared
COPY ticket-store/index.js ./
COPY ticket-store/lib ./lib
ENV DATA_FILE=/data/tickets.json
VOLUME /data
CMD ["node", "index.js"]
