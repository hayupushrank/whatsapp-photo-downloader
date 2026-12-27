# ==============================================================================
# Stage 1: Build React + TypeScript + MUI + TanStack Table frontend
# ==============================================================================
FROM node:22-bookworm-slim AS client-builder

WORKDIR /app/client
COPY client/package.json client/package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY client/ ./
RUN npm run build

# ==============================================================================
# Stage 2: Production runtime (Node 22+ built-in node:sqlite + Playwright Chromium + Offline OCR)
# Supports linux/amd64 and linux/arm64 (Windows, macOS Intel/Apple Silicon, Linux/NAS)
# ==============================================================================
FROM node:22-bookworm-slim AS runtime

WORKDIR /app

# Install timezone data & CA certificates cleanly
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/*

# Install production backend dependencies
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi

# Install Playwright Chromium + required OS shared libraries for amd64 & arm64
RUN npx playwright install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/*

# Pre-bake English OCR traineddata into /opt/tessdata so photo validation works offline
RUN mkdir -p /opt/tessdata \
    && node -e "const { createWorker } = require('tesseract.js'); (async () => { const w = await createWorker('eng', 1, { cachePath: '/opt/tessdata', logger: () => {} }); await w.terminate(); })().catch((e) => { console.error(e); process.exit(1); });"

# Copy backend application, pre-trained SOP seed vectors, official SOP reference samples & frontend bundle
COPY server.js ./
COPY src/ ./src/
COPY seed/ ./seed/
COPY samples/ ./samples/
COPY --from=client-builder /app/client/dist ./client/dist

# Ensure mountable runtime directories exist
RUN mkdir -p /app/data /app/wa_profile /app/output_batches

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    IN_DOCKER=true \
    HEADLESS=true \
    WA_DATA_DIR=/app/data \
    WA_PROFILE_DIR=/app/wa_profile \
    WA_OUTPUT_DIR=/app/output_batches \
    WA_TESSDATA_DIR=/opt/tessdata \
    TZ=Asia/Jakarta

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
