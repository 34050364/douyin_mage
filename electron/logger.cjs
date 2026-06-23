const fs = require("node:fs/promises");
const path = require("node:path");

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const SENSITIVE_KEYS = /cookie|token|secret|password|passwd|api[_-]?key|authorization|session|csrf|sid/i;

function timestampForFile(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, "-");
}

function serializeError(error) {
  if (!error) return undefined;
  return {
    name: error.name,
    message: error.message,
    stack: error.stack,
    code: error.code,
  };
}

function sanitize(value, depth = 0) {
  if (value instanceof Error) return serializeError(value);
  if (value == null || typeof value !== "object") return value;
  if (depth > 5) return "[MaxDepth]";
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitize(item, depth + 1));

  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (SENSITIVE_KEYS.test(key)) {
      out[key] = "[REDACTED]";
    } else {
      out[key] = sanitize(item, depth + 1);
    }
  }
  return out;
}

function normalizeMeta(meta) {
  if (meta instanceof Error) return { error: serializeError(meta) };
  if (meta == null) return undefined;
  if (typeof meta !== "object") return { value: meta };
  return sanitize(meta);
}

function splitLines(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean);
}

function inferLevel(line, fallback = "info") {
  if (/\b(ERROR|CRITICAL|FATAL|Traceback|Exception)\b/i.test(line)) return "error";
  if (/\b(WARN|WARNING)\b/i.test(line)) return "warn";
  if (/\b(DEBUG|TRACE)\b/i.test(line)) return "debug";
  return fallback;
}

class AppLogger {
  constructor(options) {
    this.app = options.app;
    this.maxBytes = options.maxBytes || DEFAULT_MAX_BYTES;
    this.appName = options.appName || "douyin-desktop-lite";
    this.queue = Promise.resolve();
  }

  getLogDir() {
    try {
      return path.join(this.app.getPath("userData"), "logs");
    } catch {
      return path.resolve(__dirname, "..", "logs");
    }
  }

  child(scope) {
    return {
      debug: (message, meta) => this.write("debug", scope, message, meta),
      info: (message, meta) => this.write("info", scope, message, meta),
      warn: (message, meta) => this.write("warn", scope, message, meta),
      error: (message, meta) => this.write("error", scope, message, meta),
      backend: (stream, text) => this.writeProcessLines("backend", stream, text),
      renderer: (level, message, meta) => this.write(level || "info", "renderer", message, meta, "renderer.jsonl"),
    };
  }

  debug(scope, message, meta) {
    return this.write("debug", scope, message, meta);
  }

  info(scope, message, meta) {
    return this.write("info", scope, message, meta);
  }

  warn(scope, message, meta) {
    return this.write("warn", scope, message, meta);
  }

  error(scope, message, meta) {
    return this.write("error", scope, message, meta);
  }

  writeProcessLines(scope, stream, text) {
    for (const line of splitLines(text)) {
      this.write(inferLevel(line, stream === "stderr" ? "warn" : "info"), scope, line, { stream }, "backend.jsonl");
    }
  }

  write(level, scope, message, meta, fileName = "app.jsonl") {
    const entry = {
      ts: new Date().toISOString(),
      level,
      app: this.appName,
      pid: process.pid,
      scope,
      message: String(message || ""),
      meta: normalizeMeta(meta),
    };

    this.queue = this.queue
      .then(() => this.writeEntry(fileName, entry))
      .catch(() => {
        // Logging must never break the application.
      });
    return this.queue;
  }

  async writeEntry(fileName, entry) {
    const logDir = this.getLogDir();
    await fs.mkdir(logDir, { recursive: true });
    const target = path.join(logDir, fileName);
    await this.rotateIfNeeded(target);
    const line = `${JSON.stringify(entry)}\n`;
    await fs.appendFile(target, line, "utf8");

    if (entry.level === "error" && fileName !== "error.jsonl") {
      await this.writeEntry("error.jsonl", entry);
    }
  }

  async rotateIfNeeded(target) {
    try {
      const stat = await fs.stat(target);
      if (stat.size < this.maxBytes) return;
      const parsed = path.parse(target);
      const archived = path.join(parsed.dir, `${parsed.name}.${timestampForFile()}.${process.pid}${parsed.ext}`);
      await fs.rename(target, archived);
    } catch (error) {
      if (error && error.code !== "ENOENT") throw error;
    }
  }
}

function createLogger(options) {
  return new AppLogger(options || {});
}

module.exports = {
  createLogger,
  inferLevel,
  serializeError,
};
