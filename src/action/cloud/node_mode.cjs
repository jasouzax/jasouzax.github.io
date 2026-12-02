/* RunAsNode keeps Node's argv layout. yargs otherwise mistakes a packaged Electron executable for a GUI app. */
if (process.versions.electron && process.env.ELECTRON_RUN_AS_NODE === "1") process.defaultApp = true
