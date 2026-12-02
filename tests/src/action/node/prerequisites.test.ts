import { test } from "node:test"
import assert from "node:assert/strict"
import { package_commands, parse_host_probe, prerequisite_program, host_probe_program, type Package_Manager } from "../../../../src/action/node/prerequisites.ts"
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
test("fresh-host reports reject unsupported and incomplete systems", () => {
    assert.deepEqual(parse_host_probe("platform=linux\narchitecture=arm64\nmanager=apt-get\ninit=systemd\nroot=1000\n"), {platform:"linux",architecture:"arm64",manager:"apt-get",init:"systemd",root:false})
    assert.throws(() => parse_host_probe("error=No supported package manager found\n"), /package manager/)
    assert.throws(() => parse_host_probe("platform=linux\narchitecture=x64"), /invalid prerequisite report/)
})
test("all bootstrap variants are valid POSIX shell before sending them to a host", () => {
    const shell = process.platform === "win32" ? "C:/Program Files/Git/bin/sh.exe" : "/bin/sh"
    if (!existsSync(shell)) throw new Error("A POSIX shell is required to validate provisioning programs")
    const programs = [host_probe_program]
    for (const manager of ["apt-get", "dnf", "yum", "pacman", "apk", "zypper"] as Package_Manager[]) for (const method of ["exe", "script", "container"] as const) {
        programs.push(prerequisite_program({platform:"linux",architecture:"arm64",manager,init:"systemd",root:false},{method,tor:true}))
    }
    for (const program of programs) {
        const result=spawnSync(shell,["-n"],{input:program,encoding:"utf8",windowsHide:true})
        assert.equal(result.status,0,result.stderr)
    }
})
test("package plans install only method prerequisites and use distro package names", () => {
    for (const manager of ["apt-get", "dnf", "yum", "pacman", "apk", "zypper"] as Package_Manager[]) {
        const script = package_commands(manager, {method:"script"}).flat(), container = package_commands(manager, {method:"container",tor:true}).flat()
        assert(script.includes("git")); assert(script.includes("python3")); assert(!script.includes("tor")); assert(!script.some(value => value.startsWith("docker")))
        assert(container.includes("tor")); assert(container.some(value => value.startsWith("docker"))); assert(!container.includes("python3"))
        if (manager !== "apt-get") assert(!script.includes("xz-utils"))
        if (["dnf", "yum", "zypper"].includes(manager)) assert(script.includes("gcc-c++"))
    }
})
