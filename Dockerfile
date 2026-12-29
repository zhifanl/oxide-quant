# Stage 1: Build optimized Rust native server binary (LTO + locked dependencies)
FROM rust:1.85-slim-bookworm AS builder
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY web ./web
RUN cargo build -p oxide-server --release --locked

# Stage 2: Minimal hardened Debian runtime (~28MB)
FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --create-home oxide
WORKDIR /app
COPY --from=builder /app/target/release/oxide-quant /usr/local/bin/oxide-quant
COPY web ./web
USER oxide
ENV HOST=0.0.0.0
ENV PORT=3030
EXPOSE 3030
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3030/api/health || exit 1
CMD ["oxide-quant"]
