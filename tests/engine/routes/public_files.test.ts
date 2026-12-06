import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve, dirname, basename } from "node:path"
import { generate } from "../../../engine/routes/assets/fs/public.json.tsx"
import { public_files } from "../../../shared/content/public_files.ts"
import type { site_model } from "../../../engine/load/model.ts"
import type { xml_node } from "../../../shared/content/xml.ts"

test("public filesystem generation includes published bytes and empty object folders without private code", () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-public-files-")), source = join(root, "published.txt")
    try {
        writeFileSync(source, "public source")
        const object = (tag: string, id: string, extra = {}): xml_node => ({ tag, attrs: { id, ...extra }, children: [], text: "", line: 1, file: "fixture.xml", parent: null })
        const parent = object("blog", "tutorial"), child = { ...object("blog", "part-one"), parent }
        const model = { objects: [object("project", "demo"), object("event", "meetup"), parent, child, object("project", "hidden", { private: "true" }), object("project", "secret", { confidential: "true" })],
            resources: new Map([["/srv/projects/demo/example.txt", source], ["/srv/projects/secret/code.txt", source], ["/assets/media/image.png", source]]) } as site_model
        const files = new Map<string, string | Buffer>()
        generate(model, files)
        const manifest = public_files(JSON.parse(files.get("assets/fs/public.json") as string))
        assert.ok(manifest.directories.includes("/srv/events/meetup"))
        assert.ok(manifest.directories.includes("/srv/blogs/tutorial/part-one"))
        assert.ok(!manifest.directories.some(path => /hidden|secret/.test(path)))
        assert.deepEqual(manifest.files.map(file => file.path), ["/srv/projects/demo/example.txt"])
        assert.equal(manifest.files[0].size, 13)
        assert.match(manifest.files[0].sha256, /^[a-f0-9]{64}$/)
        files.set("srv/projects/demo/example.txt", Buffer.from("emitted"))
        generate(model, files)
        assert.equal(public_files(JSON.parse(files.get("assets/fs/public.json") as string)).files[0].size, 7)
    } finally {
        assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(basename(root).startsWith("jazu-public-files-"))
        rmSync(root, { recursive: true, force: true })
    }
})
