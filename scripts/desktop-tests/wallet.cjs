const path = require("node:path");
const { buildSync } = require("esbuild");
const { test: base, expect } = require("@playwright/test");

const root = path.resolve(__dirname, "../../dist");
const origin = "http://127.0.0.1:39101";
const PASSWORD = "desktop test password";

// Only the test window has Tauri. A sandboxed payment iframe has no native capabilities.
const init = buildSync({
  stdin: {
    resolveDir: __dirname,
    contents: `
      import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
      if (window === window.top) {
        mockWindows("main");
        mockIPC(window.testInvoke, { shouldMockEvents: true });
      }
    `
  },
  bundle: true, write: false
}).outputFiles[0].text;

function serveLocalExport(route) {
  const url = new URL(route.request().url());
  if (url.protocol === "blob:") return route.continue();
  if (url.origin !== origin) return route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" }, body: "Offline" });
  const file = path.resolve(root, "." + (url.pathname === "/" ? "/index.html" : url.pathname));
  return file.startsWith(root + path.sep) ? route.fulfill({ path: file }) : route.abort();
}

// Each test gets a clean simulated desktop. Reloading the page drops session
// secrets while leaving the simulated files and persistent wallet data intact.
function desktopHost(page) {
  const host = {
    vault: new Map(),
    clipboard: "",
    clipboardBlocked: false,
    file: null,
    cancelSave: false,
    saveRequests: 0,
    links: [],
    startUrls: null,
    open: () => page.goto(origin),
    emit: (event, payload) => page.evaluate(
      args => window.__TAURI_INTERNALS__.invoke("plugin:event|emit", args), { event, payload }
    )
  };
  let destination;
  const commands = {
    "plugin:deep-link|get_current": () => host.startUrls,
    vault_read: ({ key }) => host.vault.get(key) ?? null,
    vault_write: ({ key, value }) => { host.vault.set(key, value); },
    vault_remove: ({ key }) => { host.vault.delete(key); },
    copy_wallet_text: ({ text }) => {
      if (host.clipboardBlocked) throw Error("Clipboard unavailable.");
      host.clipboard = text;
    },
    paste_wallet_text: () => host.clipboard,
    open_external: ({ url }) => { host.links.push(url); },
    pick_wallet_file: () => host.file,
    choose_wallet_export: ({ name }) => {
      host.saveRequests++;
      if (host.cancelSave) return null;
      destination = name;
      return host.saveRequests;
    },
    save_wallet_file: ({ ticket, contents }) => {
      if (!destination || ticket !== host.saveRequests) throw Error("Invalid destination");
      if (contents !== null) host.file = { name: destination, contents };
      destination = undefined;
    }
  };
  return { host, commands };
}

const test = base.extend({
  desktop: async ({ context, page }, use) => {
    const { host, commands } = desktopHost(page);
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    await context.route("**/*", serveLocalExport);
    await context.routeWebSocket("**/*", socket => socket.close());
    await page.exposeBinding("testInvoke", ({ frame }, command, args) => {
      if (frame !== page.mainFrame() || !Object.hasOwn(commands, command)) {
        throw Error("Unsupported desktop command");
      }
      return commands[command](args);
    });
    await page.addInitScript({ content: init });
    await use(host);
    expect(errors, "Uncaught webview errors").toEqual([]);
  }
});

// A page title may repeat the button text. The action comes last.
async function click(page, title) {
  await page.getByText(title, { exact: true }).last().click();
}

async function setPassword(page, password = PASSWORD, label = "Password") {
  await page.getByLabel(label, { exact: true }).fill(password);
  await page.getByLabel("Repeat it", { exact: true }).fill(password);
}

async function finishSetup(page) {
  await expect(page.getByText("Connect to a network", { exact: true })).toBeVisible();
  await click(page, "Later");
  await expect(page.getByText("Settings", { exact: true })).toBeVisible();
}

async function importKey(page) {
  await click(page, "I already have a wallet");
  await click(page, "Private key");
  await page.getByLabel("Private key", { exact: true }).fill("11".repeat(32));
  await setPassword(page);
  await click(page, "Import private key");
  await finishSetup(page);
}

module.exports = { test, expect, PASSWORD, click, setPassword, finishSetup, importKey };
