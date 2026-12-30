const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const dist = path.join(root, "dist");
execFileSync(process.execPath, [require.resolve("expo/bin/cli"), "export", "--platform", "web"], {
  cwd: root, stdio: "inherit"
});

// A sandboxed frame inherits its parent policy. Only the exact bundled private
// engine script may run inline. The frame's own policy also forbids networking.
const hash = fs.readFileSync(path.join(root, ".expo/private-engine/script-hash.txt"), "utf8");
if (!/^sha256-[a-zA-Z0-9+/]{43}=$/.test(hash)) throw Error("Invalid private engine fingerprint");
const policy = [
  "default-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
  `script-src 'self' '${hash}' 'wasm-unsafe-eval'`,
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob: https:",
  // RPC endpoints are user-configurable. The wallet verifies transport and chain before signing.
  "connect-src 'self' ipc: http: https: ws: wss:",
  "frame-src 'none'"
].join("; ");
const htmlPath = path.join(dist, "index.html");
const html = fs.readFileSync(htmlPath, "utf8");
if (!html.includes("<head>")) throw Error("Missing Expo document head");
const head = `<head>
    <meta http-equiv="Content-Security-Policy" content="${policy}">
    <meta name="referrer" content="no-referrer">
    <link rel="stylesheet" href="/desktop.css">`;
fs.writeFileSync(htmlPath, html.replace("<head>", head));
fs.copyFileSync(path.join(root, "src/desktop/desktop.css"), path.join(dist, "desktop.css"));
