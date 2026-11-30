/* Verify only the account running this process. Passwords travel on stdin, never argv or disk. */
import { spawn } from "node:child_process"
import { userInfo } from "node:os"

const pam = String.raw`
import ctypes as c, ctypes.util, json, sys
user, password = json.load(sys.stdin)
lib = c.CDLL(ctypes.util.find_library('pam') or 'libpam.so.0')
libc = c.CDLL(None)
class Message(c.Structure): _fields_ = [('style', c.c_int), ('text', c.c_char_p)]
class Reply(c.Structure): _fields_ = [('text', c.c_void_p), ('code', c.c_int)]
Callback = c.CFUNCTYPE(c.c_int, c.c_int, c.POINTER(c.POINTER(Message)), c.POINTER(c.POINTER(Reply)), c.c_void_p)
libc.calloc.restype = c.c_void_p
libc.calloc.argtypes = [c.c_size_t, c.c_size_t]
libc.strdup.restype = c.c_void_p
libc.strdup.argtypes = [c.c_char_p]
libc.free.argtypes = [c.c_void_p]
@Callback
def converse(n, messages, result, data):
    if n < 1 or n > 32: return 19
    replies = c.cast(libc.calloc(n, c.sizeof(Reply)), c.POINTER(Reply))
    if not replies: return 19
    for i in range(n):
        style = messages[i].contents.style
        if style in (1, 2): replies[i].text = libc.strdup((password if style == 1 else user).encode())
        elif style not in (3, 4):
            for j in range(i): libc.free(replies[j].text)
            libc.free(replies)
            return 19
    result[0] = replies
    return 0
class Conversation(c.Structure): _fields_ = [('callback', Callback), ('data', c.c_void_p)]
handle = c.c_void_p()
lib.pam_start.argtypes = [c.c_char_p, c.c_char_p, c.POINTER(Conversation), c.POINTER(c.c_void_p)]
lib.pam_authenticate.argtypes = [c.c_void_p, c.c_int]
lib.pam_acct_mgmt.argtypes = [c.c_void_p, c.c_int]
lib.pam_end.argtypes = [c.c_void_p, c.c_int]
status = lib.pam_start(b'login', user.encode(), c.byref(Conversation(converse, None)), c.byref(handle))
if status == 0:
    status = lib.pam_authenticate(handle, 0x8000)
    if status == 0: status = lib.pam_acct_mgmt(handle, 0)
    lib.pam_end(handle, status)
sys.exit(0 if status == 0 else 1)
`
const windows = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class JazuHostLogin { [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool LogonUser(string user, string domain, string password, int type, int provider, out IntPtr token); [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr token); }'
$credentials = [Console]::In.ReadToEnd() | ConvertFrom-Json
$token = [IntPtr]::Zero
$valid = [JazuHostLogin]::LogonUser($credentials[0], $env:USERDOMAIN, $credentials[1], 2, 0, [ref]$token)
if ($token -ne [IntPtr]::Zero) { [void][JazuHostLogin]::CloseHandle($token) }
if ($valid) { exit 0 } else { exit 1 }
`

export type Host_Identity = { subject: string, username: string, email: string, name: string }
export function host_identity(): Host_Identity {
    const info = userInfo()
    return { subject: `host:${info.uid >= 0 ? info.uid : info.username}`, username: info.username, email: `${info.username}@localhost`, name: info.username }
}
export function verify_host_password(username: string, password: string): Promise<boolean> {
    if (username !== host_identity().username || !password || password.length > 1024 || password.includes("\0")) return Promise.resolve(false)
    const command = process.platform === "win32" ? "powershell.exe" : "python3"
    const args = process.platform === "win32" ? ["-NoProfile", "-NonInteractive", "-Command", windows] : ["-c", pam]
    return new Promise(resolve => {
        const child = spawn(command, args, { stdio: ["pipe", "ignore", "ignore"], windowsHide: true, timeout: 10000, env: { ...process.env, PYTHONIOENCODING: "utf-8" } })
        child.once("error", () => resolve(false)); child.once("close", code => resolve(code === 0))
        child.stdin.on("error", () => {}); child.stdin.end(JSON.stringify([username, password]))
    })
}

// A single bounded account-wide lock also prevents parallel requests from racing the failure count.
export function host_authenticator(identity: Host_Identity, verify = verify_host_password, now = Date.now): (request: Request) => Promise<Response> {
    let failures = 0, until = 0, busy = false
    return async request => {
        if (request.method !== "POST" || new URL(request.url).pathname !== "/verify") return new Response(null, { status: 404 })
        if (busy || until > now()) return new Response(null, { status: 429, headers: { "retry-after": "30" } })
        busy = true
        try {
            const reader = request.body?.getReader()
            let body = ""
            if (!reader) return new Response(null, { status: 400 })
            const decoder = new TextDecoder()
            try {
                let bytes = 0
                for (;;) {
                    const { done, value } = await reader.read()
                    if (done) break
                    bytes += value.byteLength
                    if (bytes > 8192) return new Response(null, { status: 413 })
                    body += decoder.decode(value, { stream: true })
                }
                body += decoder.decode()
            } finally { await reader.cancel() }
            const data = JSON.parse(body)
            const valid = data.username === identity.username && typeof data.password === "string" && data.password.length > 0 && data.password.length <= 1024 && !data.password.includes("\0") && await verify(data.username, data.password)
            if (!valid) {
                if (++failures >= 5) { until = now() + 30000; failures = 0 }
                return new Response(null, { status: 401 })
            }
            failures = 0
            return Response.json({ ...identity, remember: data.remember === true })
        } catch { return new Response(null, { status: 400 }) }
        finally { busy = false }
    }
}
