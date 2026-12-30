FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts --omit=dev
COPY public ./public
COPY server.js ./
USER node
EXPOSE 8787
CMD ["node","server.js"]
