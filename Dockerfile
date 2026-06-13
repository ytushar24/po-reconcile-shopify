FROM node:18-alpine AS builder
WORKDIR /app
COPY package*.json ./
# Install all deps (incl. prisma CLI) so we can generate the client and run
# migrations; the CLI is carried into the runtime image via node_modules.
RUN npm ci
COPY . .
# Generate the Prisma client against the schema so @prisma/client works at runtime.
RUN npx prisma generate

FROM node:18-alpine
WORKDIR /app
COPY --from=builder /app .
RUN mkdir -p uploads
EXPOSE 3000
# Apply pending migrations on boot, then start the server.
CMD ["sh", "-c", "npx prisma migrate deploy && node src/index.js"]
