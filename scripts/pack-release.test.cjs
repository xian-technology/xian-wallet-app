const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { packRelease } = require("./pack-release.cjs");

const files = [
  ["Windows/nsis/Xian Wallet_1.2.3_x64-setup.exe", "windows-x64.exe"],
  ["macOS/dmg/Xian Wallet_1.2.3_universal.dmg", "macos-universal.dmg"],
  ["Linux/deb/Xian Wallet_1.2.3_amd64.deb", "linux-x64.deb"],
  ["Linux/appimage/Xian Wallet_1.2.3_amd64.AppImage", "linux-x64.AppImage"],
];

function fixture(t, version = "1.2.3") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wallet-release-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const input = path.join(root, "downloads");
  const output = path.join(root, "release");
  for (const [file] of files) {
    const source = path.join(input, "xian-desktop-" + file.replace("1.2.3", version));
    fs.mkdirSync(path.dirname(source), { recursive: true });
    fs.writeFileSync(source, file);
  }
  const apk = path.join(input, "signed-apk", "xian-wallet-app-" + version + "-android.apk");
  fs.mkdirSync(path.dirname(apk));
  fs.writeFileSync(apk, "signed");
  return { root, input, output, apk, pack: () => packRelease(input, output, version) };
}

test("the workflow receives explicit relative paths for the package version", t => {
  const { version } = require("../package.json");
  const { root } = fixture(t, version);
  const stdout = execFileSync(process.execPath, [require.resolve("./pack-release.cjs"), "downloads", "release"], {
    cwd: root, encoding: "utf8",
  });
  const expected = [...files.map(([, suffix]) => suffix), "android.apk"]
    .map(suffix => path.join("release", "xian-wallet-app-" + version + "-" + suffix));
  expected.push(path.join("release", "SHA256SUMS"));
  assert.deepEqual(stdout.trimEnd().split("\n").sort(), expected.sort());
});

test("publishes only the five installers and their checksums", async t => {
  const { output, apk, pack } = fixture(t);
  for (const extra of ["app.json", "package.json", "package-lock.json", "export.tar.gz", "other.apk"]) {
    fs.writeFileSync(path.join(path.dirname(apk), extra), extra);
  }
  const packages = [...files, ["signed", "android.apk"]];
  const names = packages.map(([, suffix]) => "xian-wallet-app-1.2.3-" + suffix);
  const expected = [...names, "SHA256SUMS"].sort();
  const assets = await pack();
  assert.deepEqual(fs.readdirSync(output).sort(), expected);
  assert.deepEqual(assets.sort(), expected);
  const hashes = packages.map(([bytes], index) => {
    assert.equal(fs.readFileSync(path.join(output, names[index]), "utf8"), bytes);
    return createHash("sha256").update(bytes).digest("hex") + "  " + names[index];
  });
  const sums = fs.readFileSync(path.join(output, "SHA256SUMS"), "utf8");
  assert.deepEqual(sums.trimEnd().split("\n").sort(), hashes.sort());
});

for (const issue of ["empty", "wrong version", "legacy name"]) {
  test("rejects APK input: " + issue, async t => {
    const { apk, output, pack } = fixture(t);
    if (issue === "empty") fs.truncateSync(apk);
    if (issue === "wrong version") fs.renameSync(apk, apk.replace("1.2.3", "1.2.4"));
    if (issue === "legacy name") fs.renameSync(apk, apk.replace("-android.apk", ".apk"));
    await assert.rejects(pack, /1\.2\.3-android\.apk/);
    assert.equal(fs.existsSync(output), false);
  });
}

for (const issue of ["missing", "empty", "wrong version", "duplicate", "wrong platform"]) {
  test("rejects desktop input before staging any file: " + issue, async t => {
    const { input, output, pack } = fixture(t);
    const file = path.join(input, "xian-desktop-" + files[3][0]);
    if (issue === "missing") fs.unlinkSync(file);
    if (issue === "empty") fs.truncateSync(file);
    if (issue === "wrong version") fs.renameSync(file, file.replace("_1.2.3_", "_1.2.4_"));
    if (issue === "duplicate") fs.copyFileSync(file, path.join(input, "xian-desktop-Linux", path.basename(file)));
    if (issue === "wrong platform") fs.renameSync(file, path.join(input, "xian-desktop-Windows", path.basename(file)));
    await assert.rejects(pack, /AppImage/);
    assert.equal(fs.existsSync(output), false);
  });
}
