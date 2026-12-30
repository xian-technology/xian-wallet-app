// Downloaded artifacts can contain nested Tauri target directories.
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

function packDesktop(input, output, version) {
  const files = packages.map(([platform, original, suffix]) => ({
    source: findPackage(path.join(input, "xian-desktop-" + platform), "Xian Wallet_" + version + "_" + original),
    target: path.join(output, "xian-wallet-app-" + version + "-" + suffix),
  }));
  for (const { source, target } of files) fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
}

if (require.main === module) {
  packDesktop(process.argv[2], process.argv[3], require("../package.json").version);
}

module.exports = { packDesktop };
