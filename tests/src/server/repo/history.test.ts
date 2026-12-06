/** Real Git metadata includes merge parents and peeled annotated tags without changing the working repository. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { execFileSync } from "node:child_process"
import { git_read } from "../../../../src/server/repo/index.ts"
import { history_commits, history_page, history_refs } from "../../../../shared/repo/history.ts"
import { repository_tree } from "../../../../shared/repo/tree.ts"

test("repository history returns a real no-ff DAG and annotated tag commit", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-history-"))
    const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim()
    try {
        git("init", "--initial-branch=main"); git("config", "user.name", "History test"); git("config", "user.email", "history@example.invalid")
        writeFileSync(join(root, "base"), "base"); git("add", "."); git("commit", "-m", "Initial")
        git("checkout", "-b", "feature"); writeFileSync(join(root, "feature"), "feature"); git("add", "."); git("commit", "-m", "Feature change")
        git("checkout", "main"); writeFileSync(join(root, "main"), "main"); git("add", "."); git("commit", "-m", "Main change")
        git("merge", "--no-ff", "feature", "-m", "Merge feature"); git("tag", "-a", "v1", "-m", "Release")
        const url = new URL("https://repo.example.com/example/_/log")
        const commits = history_commits(await git_read(root, "log", url).json())
        assert.equal(commits[0].subject, "Merge feature")
        assert.equal(commits[0].parents.length, 2)
        assert.equal(commits.length, 4)
        const tag = history_refs(await git_read(root, "refs", url).json()).find(ref => ref.name === "refs/tags/v1")!
        assert.equal(tag.commit, commits[0].id)
        assert.notEqual(tag.hash, tag.commit)
        assert.equal(git_read(root, "log", new URL(`${url}?ref=--all`)).status, 400)
    } finally { rmSync(root, { recursive: true, force: true }) }
})

test("older history stays pinned when the branch advances and cursors reject invalid offsets", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-history-pages-"))
    const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim()
    try {
        git("init", "--initial-branch=main"); git("config", "user.name", "History test"); git("config", "user.email", "history@example.invalid")
        writeFileSync(join(root, "base"), "base"); git("add", "."); git("commit", "-m", "Initial")
        const tree = git("rev-parse", "HEAD^{tree}")
        let head = git("rev-parse", "HEAD")
        for (let index = 1; index < 105; index++) head = git("commit-tree", tree, "-p", head, "-m", `Commit ${index}`)
        git("update-ref", "refs/heads/main", head)
        const url = new URL("https://repo.example.com/example/_/log")
        const first = history_page(await git_read(root, "log", url).json())
        assert.equal(first.commits.length, 100)
        assert.equal(first.next, `${head}:100`)
        const newer = git("commit-tree", tree, "-p", head, "-m", "Newer branch commit")
        git("update-ref", "refs/heads/main", newer)
        url.searchParams.set("cursor", first.next!)
        const second = history_page(await git_read(root, "log", url).json())
        assert.equal(second.commits.length, 5)
        assert.equal(second.next, null)
        const all = [...first.commits, ...second.commits].map(commit => commit.id)
        assert.equal(new Set(all).size, 105)
        assert.deepEqual(all, git("rev-list", "--topo-order", head).split("\n"))
        assert.ok(!all.includes(newer))
        for (const cursor of ["", `${head}:-1`, `${head}:0`, `${head}:1e2`, `${head}:9007199254740992`, "HEAD:100"]) {
            url.searchParams.set("cursor", cursor)
            assert.equal(git_read(root, "log", url).status, 400)
        }
    } finally { rmSync(root, { recursive: true, force: true }) }
})

test("historical directory reads enumerate children and blobs retain pinned bytes", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-history-files-"))
    const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim()
    try {
        git("init", "--initial-branch=main"); git("config", "user.name", "History test"); git("config", "user.email", "history@example.invalid")
        mkdirSync(join(root, "docs")); writeFileSync(join(root, "docs", "read me.txt"), "old bytes\n")
        git("add", "."); git("commit", "-m", "Original file")
        const revision = git("rev-parse", "HEAD")
        writeFileSync(join(root, "docs", "read me.txt"), "new bytes\n"); git("add", "."); git("commit", "-m", "Changed file")
        const url = new URL(`https://repo.example.com/example/_/tree?ref=${revision}`)
        const root_entries = repository_tree(await git_read(root, "tree", url).json())
        assert.deepEqual(root_entries.map(entry => [entry.name, entry.kind]), [["docs", "tree"]])
        url.searchParams.set("path", "docs")
        const entries = repository_tree(await git_read(root, "tree", url).json())
        assert.deepEqual(entries.map(entry => [entry.name, entry.kind]), [["read me.txt", "blob"]])
        url.searchParams.set("path", "docs/read me.txt")
        assert.equal(await git_read(root, "blob", url).text(), "old bytes\n")
        assert.equal(git_read(root, "tree", url).status, 404)
        url.searchParams.set("path", "../secret")
        assert.equal(git_read(root, "blob", url).status, 400)
    } finally { rmSync(root, { recursive: true, force: true }) }
})
