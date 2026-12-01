FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev

COPY server.js ./server.js
COPY src ./src
COPY public ./public

ENV NODE_ENV=production
EXPOSE 8080
EXPOSE 41235/udp

CMD ["node", "server.js"]
