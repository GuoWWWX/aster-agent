const path = require("node:path");
const { createRequire } = require("node:module");
const desktopPackage = require("./apps/desktop/package.json");
const requireFromDesktop = createRequire(path.join(__dirname, "apps/desktop/package.json"));
const beta = /-beta\.\d+$/.test(desktopPackage.version);

module.exports = {
  appId: "com.agent.workbench",
  productName: "Aster",
  electronVersion: desktopPackage.devDependencies.electron,
  electronDist: path.dirname(requireFromDesktop("electron")),
  directories: { app: "apps/desktop", output: "release" },
  // Incremental TypeScript caches may change during packaging and invalidate ASAR offsets.
  files: ["dist/**/*.cjs", "package.json", "!**/*.tsbuildinfo", { from: "../web/dist", to: "renderer", filter: ["**/*"] }],
  extraResources: [
    { from: "LICENSE", to: "licenses/Aster-LICENSE.txt" },
    { from: "THIRD_PARTY_NOTICES.md", to: "licenses/THIRD_PARTY_NOTICES.md" },
    { from: "licenses", to: "licenses" },
  ],
  asar: true,
  // The preview compiler and its browser runtimes are read by esbuild's native child process.
  // Node's conversation reader worker also needs a physical entry point.
  asarUnpack: [
    "dist/main/storage/thread-log-reader-worker.cjs",
    "dist/main/storage/checkpoint-storage-worker.cjs",
    "dist/main/diagnostics/main-thread-monitor-worker.cjs",
    "dist/main/agent-server.cjs",
    "dist/main/voice-worker.cjs",
    "node_modules/esbuild/**",
    "node_modules/@esbuild/**",
    "node_modules/react/**",
    "node_modules/react-dom/**",
    "node_modules/scheduler/**",
    "node_modules/vue/**",
    "node_modules/@vue/**",
    "node_modules/piper-phonemize/**",
    "node_modules/sherpa-onnx-node/**",
    "node_modules/sherpa-onnx-win-x64/**",
  ],
  // node-pty 1.1 supplies Node-API prebuilds; package scripts verify them in Electron.
  npmRebuild: false,
  win: { icon: "apps/web/public/aster-logo.ico", target: [{ target: "nsis", arch: ["x64"] }] },
  nsis: {
    differentialPackage: true,
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    artifactName: "Aster-${version}-${arch}-setup.${ext}",
  },
  publish: [{ provider: "github", owner: "GuoWWWX", repo: "aster-agent",
    channel: beta ? "beta" : "latest", releaseType: beta ? "prerelease" : "release" }],
};
