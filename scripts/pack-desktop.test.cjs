const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { packDesktop } = require("./pack-desktop.cjs");

const files = [
  ["Windows/nsis/Xian Wallet_1.2.3_x64-setup.exe", "windows-x64.exe"],
  ["macOS/dmg/Xian Wallet_1.2.3_universal.dmg", "macos-universal.dmg"],
  ["Linux/deb/Xian Wallet_1.2.3_amd64.deb", "linux-x64.deb"],
  ["Linux/appimage/Xian Wallet_1.2.3_amd64.AppImage", "linux-x64.AppImage"],
];

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wallet-release-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const input = path.join(root, "downloads");
  const output = path.join(root, "release");
  fs.mkdirSync(output);
  for (const [file] of files) {
    const source = path.join(input, "xian-desktop-" + file);
    fs.mkdirSync(path.dirname(source), { recursive: true });
    fs.writeFileSync(source, file);
  }
  return { input, output, pack: () => packDesktop(input, output, "1.2.3") };
}

test("publishes the four tested packages with versioned filenames and unchanged bytes", t => {
  const { output, pack } = fixture(t);
  pack();
  assert.equal(fs.readdirSync(output).length, 4);
  for (const [source, suffix] of files) {
    assert.equal(fs.readFileSync(path.join(output, "xian-wallet-app-1.2.3-" + suffix), "utf8"), source);
  }
});

for (const issue of ["missing", "empty", "wrong version", "duplicate", "wrong platform"]) {
  test("rejects a " + issue + " package before staging any desktop file", t => {
    const { input, output, pack } = fixture(t);
    const file = path.join(input, "xian-desktop-" + files[3][0]);
    if (issue === "missing") fs.unlinkSync(file);
    if (issue === "empty") fs.truncateSync(file);
    if (issue === "wrong version") fs.renameSync(file, file.replace("_1.2.3_", "_1.2.4_"));
    if (issue === "duplicate") fs.copyFileSync(file, path.join(input, "xian-desktop-Linux", path.basename(file)));
    if (issue === "wrong platform") fs.renameSync(file, path.join(input, "xian-desktop-Windows", path.basename(file)));
    assert.throws(pack, /AppImage/);
    assert.deepEqual(fs.readdirSync(output), []);
  });
}
