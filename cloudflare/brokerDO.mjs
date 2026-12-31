import { DurableObject } from "cloudflare:workers";
import {
  fetchCachedIntel,
  fetchLiveSpotQuote,
  loadEdgeMarketCandles,
} from "./marketData.mjs";
import { getWasm } from "./wasmEngine.mjs";

const DEFAULT_PARAMS = {
  fast_ema_period: 20,
  slow_ema_period: 50,
  macro_sma_period: 120,
  rsi_period: 14,
  rsi_oversold: 34,
  rsi_overbought: 68,
  bollinger_period: 20,
  bollinger_std_dev: 2.0,
  donchian_period: 20,
  adx_period: 14,
  adx_trend_threshold: 23,
};

const DEFAULT_RISK = {
  initial_capital: 10000,
  risk_per_trade_pct: 2.0,
  max_position_pct: 95.0,
  atr_period: 14,
  atr_stop_multiplier: 2.8,
  take_profit_atr_multiplier: 5.0,
  commission_bps: 4,
  spread_bps: 1.5,
  slippage_bps: 1.5,
  market_impact_coeff: 12.0,
  risk_free_rate_pct: 3.5,
  max_drawdown_circuit_breaker_pct: 22.0,
  position_sizing_mode: "atr_risk_parity",
  target_volatility_pct: 15.0,
};

export class AutonomousBrokerDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.broker = null;
    this.lastRegisteredRunning = null;
    this.metaRawCache = new Map();
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS desk_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS desk_candles (
          timestamp INTEGER PRIMARY KEY,
          open REAL NOT NULL,
          high REAL NOT NULL,
          low REAL NOT NULL,
          close REAL NOT NULL,
          volume REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS desk_ledger (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          cash REAL NOT NULL,
          open_position_json TEXT,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS desk_trades (
          id INTEGER PRIMARY KEY,
          trade_json TEXT NOT NULL
        );
      `);
    });
  }

  getMeta(key, fallback = null) {
    if (this.metaRawCache.has(key)) {
      const cachedRaw = this.metaRawCache.get(key);
      try {
        return JSON.parse(cachedRaw);
      } catch (_) {
        return cachedRaw;
      }
    }
    const rows = this.ctx.storage.sql
      .exec("SELECT value FROM desk_meta WHERE key = ?", key)
      .toArray();
    if (!rows.length) return fallback;
    this.metaRawCache.set(key, rows[0].value);
    try {
      return JSON.parse(rows[0].value);
    } catch (_) {
      return rows[0].value;
    }
  }

  setMeta(key, val) {
    const serialized = JSON.stringify(val);
    if (this.metaRawCache.get(key) === serialized) return;
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO desk_meta (key, value) VALUES (?, ?)",
      key,
      serialized
    );
    this.metaRawCache.set(key, serialized);
  }

  async resolveDefaultLiveDeskSymbol(preferredSymbol = "") {
    const cleanPref = String(preferredSymbol || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9.\-]/g, "");
    if (cleanPref && cleanPref.length <= 12) return cleanPref;
    try {
      const { data } = await fetchCachedIntel(
        this.env,
        null,
        "universe",
        new URLSearchParams()
      );
      const wl = data?.default_watchlist || [];
      if (wl[0]) return String(wl[0]).toUpperCase();
      const insts = data?.instruments || [];
      if (insts[0]?.symbol) return insts[0].symbol;
    } catch (_) {}
    return "STRESS-REGIME";
  }

  async ensureBrokerHydrated(deskId = "default", preferredSymbol = "") {
    if (this.broker) return this.broker;
    const wasm = getWasm();

    if (deskId && !this.getMeta("desk_id", null)) {
      this.setMeta("desk_id", deskId);
    }

    let symbol = this.getMeta("symbol", "");
    const timeframe = this.getMeta("timeframe", "1h");
    const strategyId = this.getMeta("strategy_id", "regime_ensemble");
    const feedMode = this.getMeta("feed_mode", "simulated_ticks");
    const speedMultiplier = Number(this.getMeta("speed_multiplier", 4)) || 4;
    const running = Boolean(this.getMeta("running", false));
    const params = this.getMeta("params", DEFAULT_PARAMS);
    const risk = this.getMeta("risk", DEFAULT_RISK);
    let dataSource = this.getMeta("data_source", "");

    let candles = this.ctx.storage.sql
      .exec(
        "SELECT timestamp, open, high, low, close, volume FROM desk_candles ORDER BY timestamp ASC"
      )
      .toArray();

    if (!symbol || candles.length < 35) {
      if (!symbol) symbol = await this.resolveDefaultLiveDeskSymbol(preferredSymbol);
      const ds = await loadEdgeMarketCandles(wasm, symbol, timeframe, 200, 0, null, this.env);
      symbol = ds.symbol;
      dataSource = ds.source;
      candles = ds.candles;
      this.setMeta("symbol", symbol);
      this.setMeta("timeframe", ds.timeframe);
      this.setMeta("data_source", dataSource);
      this.saveCandlesToSqlite(candles);
    }

    this.broker = new wasm.WasmPaperBroker(
      JSON.stringify({
        symbol,
        timeframe,
        data_source: dataSource,
        candles,
        strategy_id: strategyId,
        params,
        risk,
      })
    );

    this.broker.configure(
      JSON.stringify({
        strategy_id: strategyId,
        feed_mode: feedMode,
        speed_multiplier: speedMultiplier,
        params,
        risk,
      })
    );

    const ledgerRows = this.ctx.storage.sql
      .exec("SELECT cash, open_position_json FROM desk_ledger WHERE id = 1")
      .toArray();
    const tradeRows = this.ctx.storage.sql
      .exec("SELECT trade_json FROM desk_trades ORDER BY id ASC")
      .toArray();

    if (ledgerRows.length > 0) {
      const l = ledgerRows[0];
      const openPos = l.open_position_json ? JSON.parse(l.open_position_json) : null;
      const trades = tradeRows.map((r) => JSON.parse(r.trade_json));
      this.broker.restore_cloud_state(
        JSON.stringify({
          cash: Number(l.cash),
          open_position: openPos,
          trades,
          pending_order: this.getMeta("pending_order", null),
          subticks_in_bar: this.getMeta("subticks_in_bar", 0),
          ticks_processed: this.getMeta("ticks_processed", 0),
          circuit_breaker_triggered: Boolean(
            this.getMeta("circuit_breaker_triggered", false)
          ),
          max_drawdown_pct: this.getMeta("max_drawdown_pct", 0),
          peak_equity: this.getMeta("peak_equity", null),
          benchmark_base_price: this.getMeta("benchmark_base_price", null),
        })
      );
    }

    if (running) {
      this.broker.set_running(true);
      this.lastRegisteredRunning = true;
    }

    return this.broker;
  }

  saveCandlesToSqlite(candles) {
    const trimmed = (candles || []).slice(-260);
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("DELETE FROM desk_candles");
      for (const c of trimmed) {
        this.ctx.storage.sql.exec(
          "INSERT OR REPLACE INTO desk_candles (timestamp, open, high, low, close, volume) VALUES (?, ?, ?, ?, ?, ?)",
          Math.floor(Number(c.timestamp)),
          Number(c.open),
          Number(c.high),
          Number(c.low),
          Number(c.close),
          Number(c.volume || 0)
        );
      }
    });
  }

  persistSnapshotToSqlite(snap, { fullCandleReplace = false } = {}) {
    if (!snap) return;
    const nowSec = Math.floor(Date.now() / 1000);
    this.ctx.storage.transactionSync(() => {
      this.setMeta("symbol", snap.symbol);
      this.setMeta("timeframe", snap.timeframe);
      this.setMeta("strategy_id", snap.strategy_id);
      this.setMeta("feed_mode", snap.feed_mode);
      this.setMeta("speed_multiplier", snap.speed_multiplier);
      this.setMeta("running", Boolean(snap.running));
      this.setMeta("pending_order", snap.pending_order || null);
      this.setMeta("subticks_in_bar", Number(snap.subticks_in_bar || 0));
      this.setMeta("ticks_processed", Number(snap.ticks_processed || 0));
      this.setMeta(
        "circuit_breaker_triggered",
        Boolean(snap.circuit_breaker_triggered)
      );
      this.setMeta("max_drawdown_pct", Number(snap.max_drawdown_pct || 0));
      if (snap.peak_equity != null) {
        this.setMeta("peak_equity", Number(snap.peak_equity));
      }
      if (snap.benchmark_base_price != null) {
        this.setMeta("benchmark_base_price", Number(snap.benchmark_base_price));
      }

      this.ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO desk_ledger (id, cash, open_position_json, updated_at) VALUES (1, ?, ?, ?)",
        Number(snap.cash),
        snap.open_position ? JSON.stringify(snap.open_position) : null,
        nowSec
      );

      if (Array.isArray(snap.candles) && snap.candles.length >= 35) {
        if (fullCandleReplace) {
          const trimmed = snap.candles.slice(-260);
          this.ctx.storage.sql.exec("DELETE FROM desk_candles");
          for (const c of trimmed) {
            this.ctx.storage.sql.exec(
              "INSERT OR REPLACE INTO desk_candles (timestamp, open, high, low, close, volume) VALUES (?, ?, ?, ?, ?, ?)",
              Math.floor(Number(c.timestamp)),
              Number(c.open),
              Number(c.high),
              Number(c.low),
              Number(c.close),
              Number(c.volume || 0)
            );
          }
        } else {
          // Delta write: only upsert the last 2 bars (prior closed + active forming bar) to save ~98% DO SQLite row writes
          const dirtyBars = snap.candles.slice(-2);
          for (const c of dirtyBars) {
            this.ctx.storage.sql.exec(
              "INSERT OR REPLACE INTO desk_candles (timestamp, open, high, low, close, volume) VALUES (?, ?, ?, ?, ?, ?)",
              Math.floor(Number(c.timestamp)),
              Number(c.open),
              Number(c.high),
              Number(c.low),
              Number(c.close),
              Number(c.volume || 0)
            );
          }
          if (
            Number(snap.ticks_processed || 0) % 60 === 0 &&
            snap.candles.length >= 200
          ) {
            const minTs = Math.floor(Number(snap.candles[0].timestamp));
            this.ctx.storage.sql.exec(
              "DELETE FROM desk_candles WHERE timestamp < ?",
              minTs
            );
          }
        }
      }

      if (fullCandleReplace) {
        this.ctx.storage.sql.exec("DELETE FROM desk_trades");
        for (const tr of snap.trades || []) {
          this.ctx.storage.sql.exec(
            "INSERT OR REPLACE INTO desk_trades (id, trade_json) VALUES (?, ?)",
            Number(tr.id),
            JSON.stringify(tr)
          );
        }
      } else if (Array.isArray(snap.trades) && snap.trades.length > 0) {
        // snap.trades is ordered newest -> oldest; upsert only the latest 2 trade records on delta ticks
        for (const tr of snap.trades.slice(0, 2)) {
          this.ctx.storage.sql.exec(
            "INSERT OR REPLACE INTO desk_trades (id, trade_json) VALUES (?, ?)",
            Number(tr.id),
            JSON.stringify(tr)
          );
        }
      }
    });
  }

  enrichSnapshot(rawSnap) {
    const wsCount = this.ctx.getWebSockets().length;
    const alarmsFired = Number(this.getMeta("autonomous_alarms_fired", 0)) || 0;
    const lastAlarmAt = this.getMeta("last_alarm_at", null);
    const autoIntervalMs = Number(this.getMeta("autonomous_interval_ms", 15000)) || 15000;
    const deskId = this.getMeta("desk_id", "default");
    return {
      ...rawSnap,
      edge_durable_object: {
        desk_id: deskId,
        storage_backend: "autonomous-edge-state",
        autonomous_24_7: Boolean(rawSnap.running),
        autonomous_interval_ms: autoIntervalMs,
        autonomous_alarms_fired: alarmsFired,
        last_alarm_at: lastAlarmAt,
        connected_websockets: wsCount,
      },
    };
  }

  broadcastSnapshot(enriched) {
    const sockets = this.ctx.getWebSockets();
    if (!sockets.length) return;
    const payload = JSON.stringify({
      type: "snapshot",
      snapshot: enriched,
      server_ts: new Date().toISOString(),
    });
    for (const ws of sockets) {
      try {
        ws.send(payload);
      } catch (_) {}
    }
  }

  computeNextAlarmDelayMs(snap) {
    const hasLiveClients = this.ctx.getWebSockets().length > 0;
    const configuredAutoMs = Number(this.getMeta("autonomous_interval_ms", 15000)) || 15000;
    if (snap.feed_mode === "simulated_ticks" && hasLiveClients) {
      const speed = Math.max(1, Math.min(20, Number(snap.speed_multiplier) || 4));
      return Math.max(450, Math.floor(2400 / speed));
    }
    // Free-quota guardrail: when 0 WebSockets are watching, throttle unattended background alarms to >= 120s
    return hasLiveClients ? Math.min(configuredAutoMs, 5000) : Math.max(configuredAutoMs, 120_000);
  }

  async syncActiveDeskRegistry(deskId, isRunning) {
    if (!this.env.OXIDE_INTEL_KV || !deskId) return;
    if (
      String(deskId).startsWith("preview_") ||
      String(this.env.OXIDE_ENV || "") === "preview"
    ) {
      return;
    }
    const nextState = Boolean(isRunning);
    if (this.lastRegisteredRunning === nextState) return;
    this.lastRegisteredRunning = nextState;
    try {
      const perDeskKey = `active_desk:v2:${deskId}`;
      if (nextState) {
        await this.env.OXIDE_INTEL_KV.put(perDeskKey, "1", { expirationTtl: 86400 });
      } else {
        await this.env.OXIDE_INTEL_KV.delete(perDeskKey);
      }
    } catch (_) {}
  }

  async scheduleOrCancelAlarm(snap, syncRegistry = false) {
    const deskId = this.getMeta("desk_id", "default");
    if (snap.running) {
      const delay = this.computeNextAlarmDelayMs(snap);
      await this.ctx.storage.setAlarm(Date.now() + delay);
      if (syncRegistry) await this.syncActiveDeskRegistry(deskId, true);
    } else {
      await this.ctx.storage.deleteAlarm();
      if (syncRegistry) await this.syncActiveDeskRegistry(deskId, false);
    }
  }

  async getStatus(deskId = "default", preferredSymbol = "") {
    const broker = await this.ensureBrokerHydrated(deskId, preferredSymbol);
    const snap = JSON.parse(broker.snapshot_json());
    return this.enrichSnapshot(snap);
  }

  async ensureHeartbeat(deskId = "default") {
    const broker = await this.ensureBrokerHydrated(deskId);
    const snap = JSON.parse(broker.snapshot_json());
    if (snap.running) {
      const currentAlarm = await this.ctx.storage.getAlarm();
      if (!currentAlarm || currentAlarm < Date.now() - 5000) {
        await this.ctx.storage.setAlarm(Date.now() + 1000);
      }
    }
    return { desk_id: deskId, running: snap.running };
  }

  async applyControl(deskId = "default", payload = {}) {
    const wasm = getWasm();
    let broker = await this.ensureBrokerHydrated(deskId);
    const action = String(payload.action || "status");
    this.setMeta("last_client_active_at", Date.now());

    if (payload.params) this.setMeta("params", payload.params);
    if (payload.risk) this.setMeta("risk", payload.risk);
    if (payload.autonomous_interval_ms) {
      const clamped = Math.max(5000, Math.min(300000, Number(payload.autonomous_interval_ms)));
      this.setMeta("autonomous_interval_ms", clamped);
    }

    const params = payload.params || this.getMeta("params", DEFAULT_PARAMS);
    const risk = payload.risk || this.getMeta("risk", DEFAULT_RISK);
    let rawSnap;

    if (action === "restore_cloud") {
      rawSnap = JSON.parse(
        broker.restore_cloud_state(
          JSON.stringify({
            cash: Number(payload.cloud_cash ?? risk.initial_capital ?? 10000),
            open_position: payload.cloud_open_position || null,
            trades: Array.isArray(payload.cloud_trades) ? payload.cloud_trades : [],
          })
        )
      );
    } else if (
      action === "reset" ||
      (action === "configure" && (payload.symbol || payload.timeframe))
    ) {
      const sym = String(payload.symbol || this.getMeta("symbol", "")).trim().toUpperCase();
      const isMf = sym.length === 5 && sym.endsWith("X");
      const reqTf = payload.timeframe || this.getMeta("timeframe", "1h");
      const tf = isMf && reqTf !== "1w" ? "1d" : reqTf;
      const strat = payload.strategy_id || this.getMeta("strategy_id", "regime_ensemble");
      const ds = await loadEdgeMarketCandles(
        wasm,
        sym,
        tf,
        200,
        0,
        null,
        this.env
      );
      this.setMeta("data_source", ds.source);
      rawSnap = JSON.parse(
        broker.reload_market(
          JSON.stringify({
            symbol: ds.symbol,
            timeframe: ds.timeframe,
            data_source: ds.source,
            candles: ds.candles,
            strategy_id: strat,
            params,
            risk,
          })
        )
      );
      if (payload.feed_mode || payload.speed_multiplier != null) {
        rawSnap = JSON.parse(
          broker.configure(
            JSON.stringify({
              feed_mode: payload.feed_mode,
              speed_multiplier: payload.speed_multiplier,
            })
          )
        );
      }
      this.broker = broker;
    } else if (action === "configure") {
      rawSnap = JSON.parse(
        broker.configure(
          JSON.stringify({
            strategy_id: payload.strategy_id,
            feed_mode: payload.feed_mode,
            speed_multiplier: payload.speed_multiplier,
            params,
            risk,
          })
        )
      );
    } else if (action === "start") {
      rawSnap = JSON.parse(broker.set_running(true));
    } else if (action === "pause") {
      rawSnap = JSON.parse(broker.set_running(false));
    } else if (action === "step") {
      const cur = JSON.parse(broker.snapshot_json());
      if (cur.feed_mode === "live_exchange_quote") {
        const spot = await fetchLiveSpotQuote(cur.symbol);
        rawSnap = spot
          ? JSON.parse(broker.ingest_spot_tick(spot, Math.floor(Date.now() / 1000)))
          : JSON.parse(broker.step_simulated(true));
      } else {
        rawSnap = JSON.parse(broker.step_simulated(true));
      }
    } else if (action === "manual_order") {
      const side = String(payload.manual_side || "buy");
      const notional = Number(payload.manual_notional_usd) || 2000;
      rawSnap = JSON.parse(broker.place_manual_order(side, notional));
    } else if (action === "flatten") {
      rawSnap = JSON.parse(broker.flatten());
    } else {
      rawSnap = JSON.parse(broker.snapshot_json());
    }

    const didFullReload =
      action === "restore_cloud" ||
      action === "reset" ||
      Boolean(action === "configure" && (payload.symbol || payload.timeframe));
    this.persistSnapshotToSqlite(rawSnap, { fullCandleReplace: didFullReload });
    await this.scheduleOrCancelAlarm(
      rawSnap,
      action === "start" || action === "pause" || action === "reset"
    );
    const enriched = this.enrichSnapshot(rawSnap);
    this.broadcastSnapshot(enriched);
    return enriched;
  }

  async alarm() {
    const deskId = this.getMeta("desk_id", "default");
    const running = Boolean(this.getMeta("running", false));
    if (!running) return;

    const broker = await this.ensureBrokerHydrated(deskId);
    const cur = JSON.parse(broker.snapshot_json());
    if (!cur.running) return;

    // Free-quota guardrail: auto-pause unattended desks after 12 hours without client activity
    const wsCount = this.ctx.getWebSockets().length;
    const lastActive = Number(this.getMeta("last_client_active_at", Date.now())) || Date.now();
    if (wsCount === 0 && Date.now() - lastActive > 12 * 3600_000) {
      const pausedSnap = JSON.parse(broker.set_running(false));
      this.persistSnapshotToSqlite(pausedSnap);
      await this.scheduleOrCancelAlarm(pausedSnap, true);
      return;
    }

    let nextSnap;
    if (cur.feed_mode === "live_exchange_quote") {
      const spot = await fetchLiveSpotQuote(cur.symbol);
      if (spot != null && spot > 0) {
        nextSnap = JSON.parse(broker.ingest_spot_tick(spot, Math.floor(Date.now() / 1000)));
      } else {
        nextSnap = JSON.parse(broker.step_simulated(false));
      }
    } else {
      nextSnap = JSON.parse(broker.step_simulated(false));
    }

    const prevAlarms = Number(this.getMeta("autonomous_alarms_fired", 0)) || 0;
    this.setMeta("autonomous_alarms_fired", prevAlarms + 1);
    this.setMeta("last_alarm_at", new Date().toISOString());

    this.persistSnapshotToSqlite(nextSnap);
    const enriched = this.enrichSnapshot(nextSnap);
    this.broadcastSnapshot(enriched);
    await this.scheduleOrCancelAlarm(nextSnap, false);
  }

  async fetch(request) {
    const url = new URL(request.url);
    const deskId = url.searchParams.get("desk") || "default";
    const prefSym = url.searchParams.get("symbol") || "";

    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      await this.ensureBrokerHydrated(deskId, prefSym);
      this.setMeta("last_client_active_at", Date.now());
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, [deskId]);

      const snap = this.enrichSnapshot(JSON.parse(this.broker.snapshot_json()));
      server.send(
        JSON.stringify({
          type: "snapshot",
          snapshot: snap,
          server_ts: new Date().toISOString(),
        })
      );

      if (snap.running) {
        await this.scheduleOrCancelAlarm(snap);
      }

      const offeredProtocols = (request.headers.get("Sec-WebSocket-Protocol") || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const upgradeHeaders = offeredProtocols.includes("oxide-auth")
        ? { "Sec-WebSocket-Protocol": "oxide-auth" }
        : {};

      return new Response(null, {
        status: 101,
        webSocket: client,
        headers: upgradeHeaders,
      });
    }

    const snap = await this.getStatus(deskId, prefSym);
    return Response.json(snap);
  }

  async webSocketMessage(ws, message) {
    try {
      const text =
        typeof message === "string" ? message : new TextDecoder().decode(message);
      const cmd = JSON.parse(text);
      this.setMeta("last_client_active_at", Date.now());
      if (cmd.action === "ping") {
        ws.send(JSON.stringify({ type: "pong", server_ts: new Date().toISOString() }));
        return;
      }
      const deskId = this.getMeta("desk_id", "default");
      await this.applyControl(deskId, cmd);
    } catch (err) {
      try {
        ws.send(
          JSON.stringify({
            type: "error",
            error: err instanceof Error ? err.message : String(err),
          })
        );
      } catch (_) {}
    }
  }

  async webSocketClose(ws, code, reason) {
    try {
      if (
        typeof code === "number" &&
        code >= 1000 &&
        code < 5000 &&
        code !== 1004 &&
        code !== 1005 &&
        code !== 1006 &&
        code !== 1015
      ) {
        ws.close(code, reason || "Closing session");
      } else {
        ws.close();
      }
    } catch (_) {}
  }

  async webSocketError(ws) {
    try {
      ws.close(1011, "WebSocket error");
    } catch (_) {}
  }
}
