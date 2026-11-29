FROM node:22-alpine AS builder
WORKDIR /workspace

RUN corepack enable && corepack prepare pnpm@10 --activate

COPY apps/desktop/package.json apps/desktop/pnpm-lock.yaml ./apps/desktop/
RUN pnpm --dir apps/desktop install --frozen-lockfile

COPY apps/desktop ./apps/desktop
RUN pnpm --dir apps/desktop run build

FROM nginx:1.27-alpine AS runtime
LABEL org.opencontainers.image.title="LemonFTP Web Preview" \
      org.opencontainers.image.description="Browser preview sandbox for the LemonFTP desktop workstation UI" \
      org.opencontainers.image.source="https://github.com/arjunaayasa/lemonftp" \
      org.opencontainers.image.licenses="MPL-2.0"

COPY --from=builder /workspace/apps/desktop/dist /usr/share/nginx/html
RUN printf 'server {\n  listen 8080;\n  server_name _;\n  root /usr/share/nginx/html;\n  index index.html;\n  location / {\n    try_files $uri $uri/ /index.html;\n  }\n}\n' > /etc/nginx/conf.d/default.conf

EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
