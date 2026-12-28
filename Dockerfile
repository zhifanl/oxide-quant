# Stage 1: Build optimized Rust native server binary
FROM rust:1.85-slim-bookworm AS builder
WORKDIR /app
COPY Cargo.toml ./
COPY crates ./crates
COPY web ./web
RUN cargo build -p oxide-server --release

# Stage 2: Minimal Debian runtime (~28MB)
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=builder /app/target/release/oxide-quant /usr/local/bin/oxide-quant
COPY web ./web
ENV HOST=0.0.0.0
ENV PORT=3030
EXPOSE 3030
CMD ["oxide-quant"]
