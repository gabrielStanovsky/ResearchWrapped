FROM node:24-slim

WORKDIR /app

# Copy application source (zero external npm packages required)
COPY package.json tsconfig.json ./
COPY src ./src

# Persistent storage directory (mount your host's persistent volume at /data)
RUN mkdir -p /data

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    SQLITE_DB_PATH=/data/research-wrapped.sqlite

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
