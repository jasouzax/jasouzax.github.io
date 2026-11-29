/* Packaged Electron GUI/browser children load the same source entry as the native CLI launcher. */
void import("../main.ts").catch(error => { console.error(error instanceof Error ? error.message : error); require("electron").app.exit(1) })
