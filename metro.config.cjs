const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

require("./scripts/build-private-engine.cjs");
const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "..");
const mobileCompilerStub = path.resolve(
  projectRoot,
  "src/lib/mobile-compiler-unavailable.js"
);

const config = getDefaultConfig(projectRoot);

// Linked SDK modules and their installed workspace dependencies are the only sibling inputs.
config.watchFolders = [path.join(workspaceRoot, "xian-js")];
if(process.env.XIAN_METRO_WORKERS) config.maxWorkers=Number(process.env.XIAN_METRO_WORKERS);
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];
config.resolver.unstable_enableSymlinks = true;

// Only app-owned imports can reach wallet storage. WalletConnect owns a separate store.
const desktopModules = new Map([
  ["expo-secure-store", "secure-store"],
  ["expo-clipboard", "clipboard"],
  ["@react-native-async-storage/async-storage", "storage"],
]);

const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === "web") {
    const local = context.originModulePath.startsWith(path.join(projectRoot, "src") + path.sep);
    const adapter = moduleName === "fontfaceobserver" ? "font-observer" : local && desktopModules.get(moduleName);
    if (adapter) return { type: "sourceFile", filePath: path.join(projectRoot, "src/desktop", adapter + ".ts") };
  }
  if (moduleName === "@xian-tech/compiler") {
    return {
      type: "sourceFile",
      filePath: mobileCompilerStub,
    };
  }

  if (defaultResolveRequest) {
    return defaultResolveRequest(context, moduleName, platform);
  }

  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
