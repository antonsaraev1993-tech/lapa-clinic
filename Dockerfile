# Лапа: программа для ветклиники. Образ без внешних npm-зависимостей.
FROM node:24-alpine
RUN apk add --no-cache tzdata && mkdir /data && chown node:node /data
WORKDIR /app
COPY --chown=node:node package.json ./
COPY --chown=node:node server ./server
COPY --chown=node:node public ./public
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 LAPA_DATA_DIR=/data TZ=Europe/Moscow
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/api/status || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
