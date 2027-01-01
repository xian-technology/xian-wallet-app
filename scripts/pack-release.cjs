// Downloaded artifacts can contain nested Tauri target directories.
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const packages = [
  ["Windows", "x64-setup.exe", "windows-x64.exe"],
  ["macOS", "universal.dmg", "macos-universal.dmg"],
  ["Linux", "amd64.deb", "linux-x64.deb"],
  ["Linux", "amd64.AppImage", "linux-x64.AppImage"],
];

function findPackage(root, name) {
  const matches = fs.readdirSync(root, { recursive: true })
    .filter(file => path.basename(file) === name);
  if (matches.length !== 1) throw new Error("Expected one " + name + ", found " + matches.length);
  const source = path.join(root, matches[0]);
  const stat = fs.lstatSync(source);
  if (!stat.isFile() || !stat.size) throw new Error("Invalid package " + name);
  return source;
}

async function checksum(file) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function packRelease(input, output, version) {
  const prefix = "xian-wallet-app-" + version + "-";
  const files = packages.map(([platform, original, suffix]) => ({
    source: findPackage(path.join(input, "xian-desktop-" + platform), "Xian Wallet_" + version + "_" + original),
    name: prefix + suffix,
  }));
  const apk = prefix + "android.apk";
  files.push({ source: findPackage(path.join(input, "signed-apk"), apk), name: apk });

  fs.mkdirSync(output);
  const sums = [];
  for (const { source, name } of files) {
    const target = path.join(output, name);
    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    sums.push(await checksum(target) + "  " + name);
  }
  fs.writeFileSync(path.join(output, "SHA256SUMS"), sums.join("\n") + "\n");
  return [...files.map(file => file.name), "SHA256SUMS"];
}

if (require.main === module) {
  const [input, output] = process.argv.slice(2);
  packRelease(input, output, require("../package.json").version).then(names => {
    for (const name of names) console.log(path.join(output, name));
  });
}

module.exports = { packRelease };
