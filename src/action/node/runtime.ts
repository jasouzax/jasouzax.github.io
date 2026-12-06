/* Reuse only a verified installed runtime: source updates must not repack unchanged Electron, dependencies and programs. */
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync, lstatSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { Command } from "./update.ts"

const critical = ["src/cli/launcher.c", "src/action/build/native.ts", "src/action/operator/container/layers.ts"]
const hash = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex")
const recipe = (text: string) => text.replace(/\r/g, "").split("\n").filter(line => !line.includes("COPY --from=executable /usr/local/bin/node /usr/local/bin/node") && !line.includes("ln -sf /opt/jazu/runtime/jazu-runtime /usr/local/bin/node")).join("\n")
export function runtime_inputs(root: string): object | undefined {
    const files = ["package.json", "package-lock.json", "Dockerfile", ...critical]
    if (files.some(file => !existsSync(join(root, file)))) return
    const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")), lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"))
    if (!manifest.dependencies || !lock.packages) return
    const programs: Record<string, string> = {}
    if (existsSync(join(root, "build"))) for (const folder of readdirSync(join(root, "build"), { withFileTypes: true })) if (folder.isDirectory()) for (const name of readdirSync(join(root, "build", folder.name))) {
        const file = join(root, "build", folder.name, name)
        if (lstatSync(file).isFile() && !/^\.env|\.tfstate|\.tfvars|\.tfplan|^server\.json$/.test(name)) programs[`${folder.name}/${name}`] = hash(file)
    }
    const packages = Object.fromEntries(Object.entries<any>(lock.packages).filter(([name, item]) => name && !item.dev).map(([name, item]) => [name, { version: item.version, optional: Boolean(item.optional || item.devOptional), os: item.os, cpu: item.cpu }]))
    return { dependencies: manifest.dependencies, packages, recipe: recipe(readFileSync(join(root, "Dockerfile"), "utf8")), critical: Object.fromEntries(critical.map(file => [file, hash(join(root, file))])), programs }
}

export function runtime_check_program(inputs: object, root = "/opt/jazu/runtime/resources/app"): string {
    return `const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');const expected=${JSON.stringify(inputs)},root=${JSON.stringify(root)};
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const recipe=text=>text.replace(/\\r/g,'').split('\\n').filter(line=>!line.includes('COPY --from=executable /usr/local/bin/node /usr/local/bin/node')&&!line.includes('ln -sf /opt/jazu/runtime/jazu-runtime /usr/local/bin/node')).join('\\n');
let valid=true;const checks={manifest:false,recipe:false,critical:true,dependencies:true,programs:false};try{
const manifest=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));checks.manifest=JSON.stringify(manifest.dependencies)===JSON.stringify(expected.dependencies);checks.recipe=recipe(fs.readFileSync(path.join(root,'Dockerfile'),'utf8'))===expected.recipe;valid=checks.manifest&&checks.recipe;
for(const [file,digest] of Object.entries(expected.critical))checks.critical=checks.critical&&hash(path.join(root,file))===digest;valid=valid&&checks.critical;
for(const [name,item] of Object.entries(expected.packages)){if(!name||item.dev||name==='node_modules/electron'||name.startsWith('node_modules/electron/'))continue;const platform=item.os,arch=item.cpu;if(platform&&(!platform.includes(process.platform)&&!platform.includes('!'+process.platform)&&!platform.every(x=>x.startsWith('!'))||platform.includes('!'+process.platform)))continue;if(arch&&(!arch.includes(process.arch)&&!arch.includes('!'+process.arch)&&!arch.every(x=>x.startsWith('!'))||arch.includes('!'+process.arch)))continue;const file=path.join(root,name,'package.json');if(!fs.existsSync(file)){if(!item.optional)valid=false;continue}if(JSON.parse(fs.readFileSync(file,'utf8')).version!==item.version)valid=false}
const electron=require('node:child_process').execFileSync(path.resolve(root,'../../jazu-runtime'),['-p','process.versions.electron'],{encoding:'utf8',env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},timeout:10000}).trim();valid=valid&&electron===expected.packages['node_modules/electron'].version;checks.dependencies=valid;const programs={};const build=path.join(root,'build');if(fs.existsSync(build))for(const folder of fs.readdirSync(build,{withFileTypes:true})){if(!folder.isDirectory())continue;for(const name of fs.readdirSync(path.join(build,folder.name))){const file=path.join(build,folder.name,name);if(fs.statSync(file).isFile())programs[folder.name+'/'+name]=hash(file)}}
checks.programs=JSON.stringify(Object.entries(programs).sort())===JSON.stringify(Object.entries(expected.programs).sort());valid=valid&&checks.programs;
}catch{valid=false}console.log(JSON.stringify({compatible:valid,checks}));`
}

export async function reusable_runtime(root: string, container: string, run: Command): Promise<string | undefined> {
    const inputs = runtime_inputs(root)
    if (!inputs) return
    try {
        const result = JSON.parse(await run("docker", ["exec", container, "node", "-e", runtime_check_program(inputs)], root))
        if (result.compatible !== true) return
        const image = (await run("docker", ["inspect", "--format", "{{.Image}}", container], root)).trim()
        if (!/^sha256:[a-f0-9]{64}$/.test(image)) return
        // Dockerfile FROM treats a raw sha256 ID as a registry repository. Pin a local tag to that ID.
        const base = `jazu-runtime-cache:${image.slice(7)}`
        await run("docker", ["tag", image, base], root)
        return base
    } catch { return }
}

export function runtime_dockerfile(context: string, base: string): string {
    const source = readFileSync(join(context, "Dockerfile"), "utf8")
    const node = /^ARG NODE_IMAGE=([^\r\n]+)$/m.exec(source)?.[1], terraform = /^ARG TERRAFORM_IMAGE=([^\r\n]+)$/m.exec(source)?.[1]
    if (!node || !terraform || [node, terraform, base].some(image => !/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]*$/.test(image))) throw new Error("Cannot identify verified runtime toolchain images")
    const app = "/opt/jazu/runtime/resources/app"
    const roots = ["src", "shared", "engine", "desk", "cloud", "extension"]
    const clean = `const fs=require('node:fs');for(const name of ${JSON.stringify(roots)})fs.rmSync('${app}/'+name,{recursive:true,force:true});`
    const script = `const fs=require('node:fs'),p=JSON.parse(fs.readFileSync('${app}/package.json'));const revision=Number(process.env.JAZU_INFRA_REVISION);if(!Number.isSafeInteger(revision)||revision<=0)throw Error('Invalid cloud revision');const manifest={name:'jazu',version:p.version,private:true,type:'module',main:'src/cli/bootstrap.cjs',dependencies:p.dependencies,optionalDependencies:p.optionalDependencies,jazu_build:{...p.jazu_build,infra_revision:revision}};fs.writeFileSync('${app}/package.json',JSON.stringify(manifest));const metadata=JSON.parse(fs.readFileSync('/opt/jazu/BUILD.json'));metadata.version=p.version;metadata.infra_revision=revision;if(p.jazu_build?.source)metadata.source=p.jazu_build.source;else delete metadata.source;fs.writeFileSync('/opt/jazu/BUILD.json',JSON.stringify(metadata));`
    const file = join(context, "Dockerfile.runtime")
    writeFileSync(file, [`FROM ${node} AS node_toolchain`, `FROM ${terraform} AS terraform_toolchain`, `FROM ${base}`, "USER root", "RUN rm -f /usr/local/bin/node", "COPY --from=node_toolchain /usr/local/bin/node /usr/local/bin/node", "COPY --from=terraform_toolchain /bin/terraform /usr/local/bin/terraform", `RUN ${JSON.stringify(["node", "-e", clean])}`, ...roots.map(name => `COPY ${name}/ ${app}/${name}/`), `COPY package.json package-lock.json tsconfig.json Dockerfile .dockerignore ${app}/`, "ARG JAZU_INFRA_REVISION", `RUN ${JSON.stringify(["node", "-e", script])}`, "USER jazu", ""].join("\n"))
    return file
}
