/* Apply only public application source to a disposable image container, preserving unchanged runtime layers. */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import type { Command } from "./update.ts"

export const source_roots = ["src", "shared", "engine", "desk", "cloud", "extension"]
export const source_files = ["package.json", "package-lock.json", "tsconfig.json", "Dockerfile", ".dockerignore"]
export const public_source_name = (name: string): boolean => !(/^\.env|^\.dev\.vars|^\.npmrc$|\.onion$|\.tfstate|\.tfvars|\.tfplan|^server\.json$/.test(name) || [".git", ".cache", ".terraform", "node_modules"].includes(name))

export async function source_layer_supported(root: string, container: string, run: Command): Promise<boolean> {
    const expected = /^ARG NODE_IMAGE=.*:(\d+)(?:[.\-@]|$)/m.exec(readFileSync(join(root, "Dockerfile"), "utf8"))?.[1]
    if (!expected) return false
    try {
        const version = await run("docker", ["exec", container, "node", "-p", "process.versions.electron ? 'legacy' : process.versions.node"], root)
        return /^\d+\.\d+\.\d+$/.test(version) && version.split(".")[0] === expected
    } catch { return false }
}

export function source_patch_program(revision: string, app = "/opt/jazu/runtime/resources/app", archive = "/tmp/jazu-source.tar", metadata = "/opt/jazu/BUILD.json"): string {
    if (!/^\d+$/.test(revision) || !Number.isSafeInteger(Number(revision)) || Number(revision) <= 0) throw new Error("Invalid cloud revision")
    return String.raw`const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),run=require('node:child_process').execFileSync;
const app=APP,archive=ARCHIVE,metadata=METADATA,roots=ROOTS,files=FILES;
if(!fs.lstatSync(app).isDirectory()||fs.lstatSync(app).isSymbolicLink())throw Error('Unsafe packaged source root');
const unpacked=fs.mkdtempSync(path.join(path.dirname(archive),'jazu-source-'));let changed=0,removed=0;
const info=file=>{try{return fs.lstatSync(file)}catch(error){if(error.code==='ENOENT')return null;throw error}};
const digest=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function apply(source,destination){
const next=fs.lstatSync(source),previous=info(destination);
if(next.isSymbolicLink()||!next.isDirectory()&&!next.isFile())throw Error('Unsupported source entry');
if(next.isDirectory()){
if(previous&&(!previous.isDirectory()||previous.isSymbolicLink())){fs.rmSync(destination,{recursive:true,force:true});removed++}
fs.mkdirSync(destination,{recursive:true,mode:0o755});const names=fs.readdirSync(source),keep=new Set(names);
for(const name of names)apply(path.join(source,name),path.join(destination,name));
for(const name of fs.readdirSync(destination))if(!keep.has(name)){fs.rmSync(path.join(destination,name),{recursive:true,force:true});removed++}
return;
}
if(previous?.isFile()&&!previous.isSymbolicLink()&&previous.size===next.size&&digest(source)===digest(destination)){
if((previous.mode&0o777)!==(next.mode&0o777)){fs.chmodSync(destination,next.mode&0o777);changed++}return;
}
if(previous&&(previous.isDirectory()||previous.isSymbolicLink()))fs.rmSync(destination,{recursive:true,force:true});
fs.copyFileSync(source,destination);fs.chmodSync(destination,next.mode&0o777);changed++;
}
try{
run('tar',['-xf',archive,'--no-same-owner','--no-same-permissions','-C',unpacked],{stdio:'pipe'});
for(const name of [...roots,...files])apply(path.join(unpacked,name),path.join(app,name));
const pkg=JSON.parse(fs.readFileSync(path.join(app,'package.json'),'utf8'));
fs.writeFileSync(path.join(app,'package.json'),JSON.stringify({name:'jazu',version:pkg.version,private:true,type:'module',main:'src/cli/bootstrap.cjs',dependencies:pkg.dependencies,optionalDependencies:pkg.optionalDependencies,jazu_build:{...pkg.jazu_build,infra_revision:REVISION}}));
const build=JSON.parse(fs.readFileSync(metadata,'utf8'));build.version=pkg.version;build.infra_revision=REVISION;if(pkg.jazu_build?.source)build.source=pkg.jazu_build.source;else delete build.source;fs.writeFileSync(metadata,JSON.stringify(build));
console.log(JSON.stringify({changed,removed}));
}finally{fs.rmSync(unpacked,{recursive:true,force:true});fs.rmSync(archive,{force:true})}
`.replace("APP", () => JSON.stringify(app)).replace("ARCHIVE", () => JSON.stringify(archive)).replace("METADATA", () => JSON.stringify(metadata)).replace("ROOTS", () => JSON.stringify(source_roots)).replace("FILES", () => JSON.stringify(source_files)).replaceAll("REVISION", revision)
}

export async function source_layer(root: string, context: string, base: string, image: string, revision: string, run: Command): Promise<void> {
    const archive = join(context, "source.tar"), builder = `jazu-source-${process.pid}-${randomUUID().slice(0, 8)}`
    await run("tar", ["-cf", archive, "-C", context, ...source_roots, ...source_files], root)
    let created = false
    try {
        await run("docker", ["create", "--name", builder, "--network", "none", "--memory", "512m", "--cpus", "1", "--pids-limit", "128", "--user", "0", "--entrypoint", "node", base, "-e", source_patch_program(revision)], root); created = true
        await run("docker", ["cp", archive, `${builder}:/tmp/jazu-source.tar`], root)
        await run("docker", ["start", "--attach", builder], root)
        await run("docker", ["commit", "--change", 'USER jazu', "--change", 'ENTRYPOINT ["/opt/jazu/jazu"]', "--change", 'CMD ["help"]', "--change", 'WORKDIR /site', builder, image], root)
    } finally {
        if (created) await run("docker", ["rm", "--force", "--volumes", builder], root).catch(() => {})
        const fs = await import("node:fs")
        fs.rmSync(archive, { force: true })
    }
}
