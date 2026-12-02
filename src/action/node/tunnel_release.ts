/* Resolve only the official Cloudflare Linux connector and its published SHA-256 digest. */
export type Tunnel_Release={version:string,architecture:"x64"|"arm64",url:string,sha256:string}
export function validate_tunnel_release(release:Tunnel_Release):void{
    if(!/^v?\d{4}\.\d{1,2}\.\d+$/.test(release.version)||!["x64","arm64"].includes(release.architecture)||! /^[a-f0-9]{64}$/.test(release.sha256))throw Error("Invalid cloudflared release metadata")
    const arch=release.architecture==="x64"?"amd64":"arm64"
    if(release.url!==`https://github.com/cloudflare/cloudflared/releases/download/${release.version}/cloudflared-linux-${arch}`)throw Error("The connector must come from the official Cloudflare release")
}
export async function tunnel_release(architecture:"x64"|"arm64",request:typeof fetch=fetch):Promise<Tunnel_Release>{
    const response=await request("https://api.github.com/repos/cloudflare/cloudflared/releases/latest",{headers:{accept:"application/vnd.github+json","user-agent":"JAZU-node-provisioning"},redirect:"error",signal:AbortSignal.timeout(15000)})
    if(!response.ok)throw Error("Cannot inspect the official cloudflared release")
    const body=await response.json() as {tag_name:string,body?:string,assets?:{name:string,browser_download_url:string,digest?:string}[]}
    const name=`cloudflared-linux-${architecture==="x64"?"amd64":"arm64"}`,asset=body.assets?.find(item=>item.name===name)
    if(!asset)throw Error("The official connector release does not support this node architecture")
    const sha256=asset.digest?.startsWith("sha256:")?asset.digest.slice(7):new RegExp(`^${name}:\\s*([a-f0-9]{64})\\s*$`,"m").exec(body.body??"")?.[1]
    const release={version:body.tag_name,architecture,url:asset.browser_download_url,sha256:sha256??""}
    validate_tunnel_release(release);return release
}
