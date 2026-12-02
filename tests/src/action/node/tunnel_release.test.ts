import { test } from "node:test"
import assert from "node:assert/strict"
import { tunnel_release,validate_tunnel_release } from "../../../../src/action/node/tunnel_release.ts"
test("connector release discovery requires the official architecture asset and a published digest",async()=>{
    const sha256="a".repeat(64),url="https://github.com/cloudflare/cloudflared/releases/download/2026.11.0/cloudflared-linux-arm64"
    const request:typeof fetch=async(input)=>{assert.equal(input,"https://api.github.com/repos/cloudflare/cloudflared/releases/latest");return Response.json({tag_name:"2026.11.0",assets:[{name:"cloudflared-linux-arm64",browser_download_url:url,digest:"sha256:"+sha256}]})}
    assert.deepEqual(await tunnel_release("arm64",request),{version:"2026.11.0",architecture:"arm64",url,sha256})
    assert.equal((await tunnel_release("arm64",async()=>Response.json({tag_name:"2026.11.0",body:`cloudflared-linux-arm64: ${sha256}`,assets:[{name:"cloudflared-linux-arm64",browser_download_url:url}]}))).sha256,sha256)
    await assert.rejects(tunnel_release("x64",request),/does not support/)
    assert.throws(()=>validate_tunnel_release({version:"2026.11.0",architecture:"arm64",url:"https://untrusted.invalid/binary",sha256}),/official Cloudflare/)
    await assert.rejects(tunnel_release("arm64",async()=>Response.json({tag_name:"2026.11.0",assets:[{name:"cloudflared-linux-arm64",browser_download_url:url}]})),/Invalid cloudflared/)
})
