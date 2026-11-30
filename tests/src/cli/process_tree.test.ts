import { test } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { stop_tree } from "../../../src/cli/schedule/process.ts"

test("POSIX service cleanup stops descendants after the group leader has already exited", { skip: process.platform !== "linux" }, async () => {
    const child_source = "setInterval(()=>{},1000)"
    const parent_source = `const {spawn}=require('node:child_process');const c=spawn(process.execPath,['-e',${JSON.stringify(child_source)}],{stdio:'ignore'});console.log(c.pid);setTimeout(()=>process.exit(1),100);`
    const parent = spawn(process.execPath, ["-e", parent_source], { detached: true, stdio: ["ignore", "pipe", "ignore"] })
    let child = 0
    try {
        child = Number(String((await once(parent.stdout!, "data"))[0]).trim())
        await once(parent, "exit")
        assert(child > 0);process.kill(child, 0)
        await stop_tree(parent.pid!)
        let stopped = false
        for (let attempt = 0; attempt < 40; attempt++) {
            try { if (/^State:\s+Z/m.test(readFileSync(`/proc/${child}/status`, "utf8"))) { stopped = true;break } }
            catch { stopped = true;break }
            await new Promise(resolve => setTimeout(resolve, 25))
        }
        assert(stopped, "the orphaned service descendant remained alive")
    } finally { await stop_tree(parent.pid!);if(child)try{process.kill(child,"SIGKILL")}catch{} }
})
