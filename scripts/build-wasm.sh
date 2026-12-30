#!/usr/bin/env bash
set -euo pipefail

TMP_DIR=""
cleanup() {
  if [ -n "$TMP_DIR" ] && [ -d "$TMP_DIR" ]; then
    rm -rf "$TMP_DIR"
  fi
}
trap cleanup EXIT

if ! command -v cargo >/dev/null 2>&1; then
  echo "Installing Rust toolchain..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable
  # shellcheck disable=SC1091
  source "$HOME/.cargo/env"
fi

rustup target add wasm32-unknown-unknown

echo "Compiling oxide-wasm to wasm32-unknown-unknown (release)..."
cargo build -p oxide-wasm --target wasm32-unknown-unknown --release --locked

WB_VER=$(awk '/name = "wasm-bindgen"$/{getline; gsub(/"/, "", $3); print $3; exit}' Cargo.lock)
if [ -z "$WB_VER" ]; then
  echo "Error: could not determine wasm-bindgen version from Cargo.lock" >&2
  exit 1
fi

export PATH="$HOME/.cargo/bin:$PATH"
CURRENT_WB=$(wasm-bindgen --version 2>/dev/null | awk '{print $2}' || true)
if [ "$CURRENT_WB" != "$WB_VER" ]; then
  echo "Downloading prebuilt wasm-bindgen-cli v${WB_VER}..."
  ARCH=$(uname -m)
  OS=$(uname -s)
  if [ "$OS" = "Linux" ] && [ "$ARCH" = "x86_64" ]; then
    WB_TARGET="x86_64-unknown-linux-musl"
  elif [ "$OS" = "Linux" ] && [ "$ARCH" = "aarch64" ]; then
    WB_TARGET="aarch64-unknown-linux-gnu"
  elif [ "$OS" = "Darwin" ] && [ "$ARCH" = "arm64" ]; then
    WB_TARGET="aarch64-apple-darwin"
  elif [ "$OS" = "Darwin" ] && [ "$ARCH" = "x86_64" ]; then
    WB_TARGET="x86_64-apple-darwin"
  else
    echo "Error: unsupported OS/arch (${OS}/${ARCH}) for prebuilt wasm-bindgen-cli" >&2
    exit 1
  fi
  mkdir -p "$HOME/.cargo/bin"
  TMP_DIR=$(mktemp -d)
  curl -fsSL "https://github.com/rustwasm/wasm-bindgen/releases/download/${WB_VER}/wasm-bindgen-${WB_VER}-${WB_TARGET}.tar.gz" \
    -o "$TMP_DIR/wb.tar.gz"
  tar -xzf "$TMP_DIR/wb.tar.gz" -C "$TMP_DIR"
  cp "$TMP_DIR/wasm-bindgen-${WB_VER}-${WB_TARGET}/wasm-bindgen" "$HOME/.cargo/bin/wasm-bindgen"
  chmod +x "$HOME/.cargo/bin/wasm-bindgen"
fi

rm -rf dist
mkdir -p dist/pkg
cp web/index.html web/404.html web/_headers web/styles.css web/favicon.png web/apple-touch-icon.png web/site.webmanifest dist/
cp -r web/src web/vendor web/assets dist/

# Stamp ?v=<version> on relative ES module imports in dist/src so static hosts (e.g. GitHub Pages
# max-age=600) never serve stale cached sub-modules across releases, then validate syntax.
node -e '
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const ver = JSON.parse(fs.readFileSync("package.json", "utf8")).version;
let checked = 0;
function stamp(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) stamp(p);
    else if (e.name.endsWith(".js")) {
      const src = fs.readFileSync(p, "utf8");
      const out = src
        .replace(/(\bfrom\s+["\x27])(\.\.?\/[^"\x27?]+\.js)(["\x27])/g, `$1$2?v=${ver}$3`)
        .replace(/(\bimport\s+["\x27])(\.\.?\/[^"\x27?]+\.js)(["\x27])/g, `$1$2?v=${ver}$3`)
        .replace(/(\bimport\s*\(\s*["\x27])(\.\.?\/[^"\x27?]+\.js)(["\x27]\s*\))/g, `$1$2?v=${ver}$3`);
      if (out !== src) fs.writeFileSync(p, out, "utf8");
      execFileSync(process.execPath, ["--check", p]);
      checked++;
    }
  }
}
stamp("dist/src");
console.log(`Stamped & syntax-checked ${checked} ES modules in dist/src with ?v=${ver}`);
'

touch dist/.nojekyll
printf ".nojekyll\n" > dist/.assetsignore

wasm-bindgen \
  --target web \
  --no-typescript \
  --out-dir dist/pkg \
  target/wasm32-unknown-unknown/release/oxide_wasm.wasm

# Mirror generated WASM artifacts alongside cloudflare/wasmEngine.mjs so `npx cf build` / `npx cf dev` resolves `./oxide_wasm*`
cp dist/pkg/oxide_wasm.js dist/pkg/oxide_wasm_bg.wasm cloudflare/

echo "Built OxideQuant WebAssembly static bundle into ./dist"
