# ---------- BUILD STAGE ----------
FROM node:20-alpine AS build
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# ---------- SERVE STAGE ----------
FROM nginx:1.29-alpine

# Replace nginx config (SPA-safe)
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Copy ONLY built files
COPY --from=build /app/dist /usr/share/nginx/html

# Cloud Run port
EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
