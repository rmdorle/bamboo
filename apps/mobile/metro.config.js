const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");

const config = getDefaultConfig(projectRoot);

config.resolver.unstable_enableSymlinks = true;

// Only watch the mobile app + the shared node_modules root.
// Watching the full workspaceRoot pulls in apps/api, apps/web, etc.
// and causes Metro to index thousands of irrelevant files on every cold start.
config.watchFolders = [
  path.resolve(workspaceRoot, "node_modules"),
  path.resolve(workspaceRoot, "packages/shared"),
];

config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];

// Block Metro from crawling into non-mobile workspaces
config.resolver.blockList = [
  /.*\/apps\/api\/.*/,
  /.*\/apps\/web\/.*/,
];

module.exports = config;
