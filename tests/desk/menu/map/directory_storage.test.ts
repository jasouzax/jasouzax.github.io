import { test } from "node:test"
import assert from "node:assert/strict"
import { memory_directory } from "../../../../desk/fs/memory.ts"
import { directory_storage } from "../../../../desk/menu/map/directory_storage.ts"
import { directory_document } from "../../../../desk/menu/map/directory_document.ts"
import { empty_document } from "../../../../desk/menu/map/document.ts"
import type { dir_handle } from "../../../../desk/fs/opfs.ts"
async function entries<T>(source: AsyncIterable<T>): Promise<T[]> { const result: T[] = []; for await (const value of source) result.push(value); return result }
const filename = ".jazu-desktop.json"
async function put(dir: dir_handle, data: string, name = filename) { const writer = await (await dir.getFileHandle(name, { create:true })).createWritable!(); await writer.write(data); await writer.close() }
async function raw(dir: dir_handle, name = filename) { return (await (await dir.getFileHandle(name)).getFile()).text() }
function fixture() { const doc = empty_document(); doc.positions["file:./notes #1.txt"] = { x:280,y:160,width:320,height:200,preview:true,viewport:{x:-40,y:80} }; doc.positions["file:./child"] = {x:40,y:400}; doc.routes["link:file:./child→file:./notes #1.txt"] = [{x:20,y:60}]; doc.decorations.push({id:"title",kind:"text",x:80,y:40,width:160,height:80,text:"Keep me",color:"primary"}); return doc }
test("opening fresh and existing directories creates or changes no files", async () => {
    const dir = memory_directory("folder"), session = directory_storage(dir, "/media/renamed")
    await session.read(); assert.equal(session.exists,false); assert.deepEqual(await entries(dir.values()),[])
    const original = JSON.stringify(fixture()); await put(dir, original)
    const doc = await session.read(); assert.equal(session.exists,true); assert.equal(doc.positions["file:/media/renamed/notes #1.txt"].width,320)
    assert.equal(await raw(dir),original); assert.equal((await entries(dir.values())).length,1)
    await session.write(doc); assert.equal(await raw(dir), original); assert.equal((await entries(dir.values())).length,1)
})
test("edits store relative IDs and preserve metadata without creating extra files", async () => {
    const dir = memory_directory("folder"), original = JSON.stringify(fixture(),null,2); await put(dir,original)
    const session = directory_storage(dir,"/media/renamed"), doc = await session.read(); doc.positions["file:/media/renamed/child"].x = 400; await session.write(doc)
    const saved = JSON.parse(await raw(dir)); assert.equal(saved.positions["file:./child"].x,400); assert.equal(saved.positions["file:./notes #1.txt"].viewport.x,-40)
    assert.ok(saved.routes["link:file:./child→file:./notes #1.txt"])
    const moved = await directory_storage(dir,"/elsewhere/moved").read(); assert.equal(moved.positions["file:/elsewhere/moved/child"].x,400); assert.equal(moved.decorations[0].text,"Keep me")
    assert.deepEqual((await entries(dir.values())).map(entry => entry.name), [filename])
})
test("stale sessions and external edits cannot overwrite newer layouts", async () => {
    const dir = memory_directory("folder"); await put(dir,JSON.stringify(fixture()))
    const a = directory_storage(dir,"/a"), b = directory_storage(dir,"/b"), first = await a.read(), stale = await b.read()
    first.positions["file:/a/child"].x=800; await a.write(first); const updated=await raw(dir)
    stale.positions["file:/b/child"].x=1200; await assert.rejects(b.write(stale),/changed elsewhere/); assert.equal(await raw(dir), updated)
    const fresh = directory_storage(dir,"/a"), doc=await fresh.read(); await put(dir,"external change"); await assert.rejects(fresh.write(doc),/changed elsewhere/); assert.equal(await raw(dir),"external change")
})
test("invalid, truncated, unknown or ambiguous existing files cannot be replaced", async () => {
    for (const original of ["", "{", JSON.stringify({version:2}), JSON.stringify({...fixture(),decorations:[{id:"unknown",kind:"future"}]}), JSON.stringify({...fixture(),positions:{"file:/old/a":{x:0,y:0},"file:/new/a":{x:40,y:40}}})]) {
        const dir=memory_directory("folder"); await put(dir,original); const session=directory_storage(dir,"/new")
        await assert.rejects(session.read()); await assert.rejects(session.write(empty_document()),/Reload/); assert.equal(await raw(dir),original)
    }
})
test("saving requires no directory creation and permission failures remain blocked", async () => {
    const dir=memory_directory("folder"), original=JSON.stringify(fixture()); await put(dir,original)
    const failing={...dir, async getDirectoryHandle(): Promise<dir_handle> { throw new DOMException("No space", "QuotaExceededError") }}
    const session=directory_storage(failing,"/a"), doc=await session.read(); doc.positions["file:/a/child"].x=800
    await session.write(doc); assert.equal(JSON.parse(await raw(dir)).positions["file:./child"].x,800)
    assert.deepEqual((await entries(dir.values())).map(entry => entry.name), [filename])
    const denied=directory_storage({...dir, async getFileHandle():Promise<never>{throw new DOMException("Disconnected","NotAllowedError")}},"/")
    await assert.rejects(denied.read(),/Disconnected/); await assert.rejects(denied.write(doc),/Reload/)
})
test("relative conversion is stable across mounts, spaces and nested folder moves", () => {
    const saved=directory_document(fixture(),"/mnt/old",true), a=directory_document(saved,"/media/Drive"), b=directory_document(directory_document(a,"/media/Drive",true),"/new/Parent/Folder")
    assert.deepEqual(directory_document(b,"/new/Parent/Folder",true),saved)
})

test("fresh concurrent sessions cannot clobber the first save, and same-name folders stay isolated", async () => {
    const dir=memory_directory("same"), a=directory_storage(dir,"/"), b=directory_storage(dir,"/mnt")
    const first=await a.read(), stale=await b.read(); first.positions["file:/a.txt"]={x:40,y:80}; await a.write(first)
    stale.positions["file:/mnt/b.txt"]={x:400,y:80}; await assert.rejects(b.write(stale),/changed elsewhere/)
    assert.ok(JSON.parse(await raw(dir)).positions["file:./a.txt"])
    const other=memory_directory("same"), otherSession=directory_storage(other,"/"), otherDoc=await otherSession.read(); otherDoc.positions["file:/a.txt"]={x:800,y:80}; await otherSession.write(otherDoc)
    assert.equal(JSON.parse(await raw(dir)).positions["file:./a.txt"].x,40)
    assert.equal(JSON.parse(await raw(other)).positions["file:./a.txt"].x,800)
})
test("an explicitly saved empty layout still exists and is not a fresh template", async () => {
    const dir=memory_directory("folder"); await put(dir,JSON.stringify(empty_document()))
    const session=directory_storage(dir,"/"); await session.read(); assert.equal(session.exists,true)
    assert.equal((await entries(dir.values())).length,1)
})

test("malformed known fields are rejected without normalization", async () => {
    for (const doc of [ {...fixture(), view: {x:0,y:0,scale:99}}, {...fixture(), positions:{"file:./a":{x:0,y:0,viewport:{x:1,y:0}}}}, {...fixture(), decorations:[{id:"wire",kind:"elbow",x:0,y:0,width:80,height:80,text:"",color:"primary",points:[{x:0,y:0},{x:999,y:0}]}]} ]) {
        const dir=memory_directory("folder"), original=JSON.stringify(doc); await put(dir,original)
        await assert.rejects(directory_storage(dir,"/").read()); assert.equal(await raw(dir),original)
    }
})
test("edits occurring during writer acquisition are not overwritten", async () => {
    const dir = memory_directory("folder"); await put(dir, JSON.stringify(fixture()))
    let armed = false, aborted = 0
    const wrapped: dir_handle = { ...dir, async getFileHandle(name, options) {
        const file = await dir.getFileHandle(name, options)
        return { ...file, async createWritable(options) {
            const writer = await file.createWritable!(options)
            if (armed) await put(dir, "external edit")
            return { ...writer, async abort() { aborted++ } }
        } }
    } }
    const session = directory_storage(wrapped, "/a"), doc = await session.read()
    doc.positions["file:/a/child"].x = 800; armed = true
    await assert.rejects(session.write(doc), /changed/); assert.equal(await raw(dir), "external edit"); assert.equal(aborted, 1)
})
test("failed writes abort their writer and uncertain close failures block stale retries", async () => {
    for (const phase of ["write", "close"]) {
        const dir = memory_directory("folder"), original = JSON.stringify(fixture()); await put(dir, original)
        let aborted = 0
        const wrapped: dir_handle = {
            ...dir,
            async getFileHandle(name, options) {
                const file = await dir.getFileHandle(name, options)
                return { ...file, async createWritable(options) {
                    assert.equal(options?.mode, "exclusive")
                    const writer = await file.createWritable!(options)
                    return {
                        async write(value) { if (phase === "write") throw new Error("disk full"); await writer.write(value) },
                        async close() { await writer.close(); throw new Error("connection lost after commit") },
                        async abort() { aborted++ },
                    }
                } }
            },
        }
        const session = directory_storage(wrapped, "/a"), doc = await session.read(); doc.positions["file:/a/child"].x = 800
        await assert.rejects(session.write(doc)); assert.equal(aborted, 1)
        assert.deepEqual((await entries(dir.values())).map(entry => entry.name), [filename])
        if (phase === "write") assert.equal(await raw(dir), original)
        else await assert.rejects(session.write(doc), /changed elsewhere/)
    }
})
test("UTF-8 size limits reject oversized Unicode data before creating a file", async()=>{
    const dir=memory_directory("folder"),session=directory_storage(dir,"/a"),doc=await session.read()
    doc.positions["file:/a/"+"界".repeat(7_000_000)]={x:0,y:0}
    await assert.rejects(session.write(doc),/full/);assert.deepEqual(await entries(dir.values()),[])
})
test("route IDs survive Unicode arrows and punctuation in filenames and parent paths",()=>{
    const doc=empty_document();doc.positions["file:./notes→file:hello #%.txt"]={x:40,y:80};doc.positions["file:./日本語.txt"]={x:240,y:80};doc.routes["link:file:./notes→file:hello #%.txt→file:./日本語.txt"]=[{x:20,y:40}]
    const runtime=directory_document(doc,"/media/Drive→file:root")
    assert.deepEqual(directory_document(runtime,"/media/Drive→file:root",true),doc)
})
test("authored shared-board storage preserves generic IDs and uses the same conflict guards",async()=>{
    const dir=memory_directory("folder"),doc=empty_document();doc.positions.a={x:40,y:80};await put(dir,JSON.stringify(doc),"board.json")
    const a=directory_storage(dir,undefined,"board.json"),b=directory_storage(dir,undefined,"board.json"),first=await a.read(),stale=await b.read();first.positions.a.x=120;await a.write(first);stale.positions.a.x=400
    await assert.rejects(b.write(stale),/changed elsewhere/);assert.equal(JSON.parse(await raw(dir,"board.json")).positions.a.x,120)
})

test("a failed first writer can retry its own empty new file without treating it as valid saved data",async()=>{
    const dir=memory_directory("new"),originalGet=dir.getFileHandle;let fail=true
    const wrapped:dir_handle={...dir,async getFileHandle(name,options){const file=await originalGet(name,options);return{...file,async createWritable(options){if(fail)throw new Error("temporary quota error");return file.createWritable!(options)}}}}
    const session=directory_storage(wrapped,"/a"),doc=await session.read();doc.positions["file:/a/note"]={x:40,y:40}
    await assert.rejects(session.write(doc),/quota/);assert.equal(await raw(dir),"");fail=false;await session.write(doc)
    assert.equal(JSON.parse(await raw(dir)).positions["file:./note"].x,40)
})

test("concurrent writers are serialized even without browser Web Locks",async()=>{
    const dir=memory_directory("folder");await put(dir,JSON.stringify(fixture()))
    const a=directory_storage(dir,"/a"),b=directory_storage(dir,"/b"),first=await a.read(),second=await b.read();first.positions["file:/a/child"].x=800;second.positions["file:/b/child"].x=1200
    const results=await Promise.allSettled([a.write(first),b.write(second)]);assert.equal(results[0].status,"fulfilled");assert.equal(results[1].status,"rejected");assert.equal(JSON.parse(await raw(dir)).positions["file:./child"].x,800)
})

test("root metadata and existing root node IDs load without rewriting or losing fields",async()=>{
    const dir=memory_directory("root"),input={...empty_document(),root_groups:true,root_layout_version:3,extra:{notes:"Preserve this metadata",nested:[1,{enabled:true}]}}
    input.positions["file:/home"]={x:240,y:120,width:320,height:200,preview:true}
    const original=JSON.stringify(input,null,2);await put(dir,original)
    const session=directory_storage(dir,"/"),doc=await session.read()
    assert.equal(doc.positions["file:/home"].x,240);assert.equal(await raw(dir),original)
    await session.write(doc);assert.equal(await raw(dir),original);assert.equal((await entries(dir.values())).length,1)
    doc.positions["file:/home"].x=280;await session.write(doc)
    const saved=JSON.parse(await raw(dir));assert.equal(saved.positions["file:./home"].x,280);assert.equal(saved.root_groups,true);assert.equal(saved.root_layout_version,3);assert.deepEqual(saved.extra,input.extra)
    assert.deepEqual((await entries(dir.values())).map(entry => entry.name), [filename])
})
test("invalid known fields identify the rejected path while preserving existing bytes",async()=>{
    const dir=memory_directory("folder"),original=JSON.stringify({...fixture(),root_groups:true,view:{x:0,y:0,scale:99}});await put(dir,original)
    await assert.rejects(directory_storage(dir,"/").read(),/Unsupported map field "view"/);assert.equal(await raw(dir),original)
})
test("absolute child IDs from another directory or duplicate child identities are rejected",()=>{
    const input=empty_document();input.positions["file:/old/home"]={x:40,y:40}
    assert.throws(()=>directory_document(input,"/current"),/Ambiguous/)
    input.positions={"file:/current/home":{x:40,y:40},"file:./home":{x:80,y:80}}
    assert.throws(()=>directory_document(input,"/current"),/Conflicting/)
})
