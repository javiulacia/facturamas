# syntax=docker/dockerfile:1
FROM node:24-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY index.html tsconfig*.json vite.config.ts postcss.config.js tailwind.config.js ./
COPY public/ ./public/
COPY src/ ./src/
ARG VITE_API_URL=http://127.0.0.1:3000/api
ARG VITE_APP_VERSION
RUN VITE_API_BASE_URL="$VITE_API_URL" npm run build

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY --from=builder /app/dist/ /usr/share/nginx/html/
COPY <<'NGINX' /etc/nginx/conf.d/default.conf
server {
    listen 5173;
    root /usr/share/nginx/html;
    index index.html;
    server_tokens off;
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy no-referrer always;
    location /assets/ {
        try_files $uri =404;
        expires 1y;
    }
    location / {
        try_files $uri $uri/ /index.html;
    }
}
NGINX

EXPOSE 5173
