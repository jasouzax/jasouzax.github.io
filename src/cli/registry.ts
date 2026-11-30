/* The command vocabulary owns action words, letters, operand bounds, dependencies and secret declarations. */
export type Modifier_Def = { word: string, letter: string, value?: boolean }
import { roles } from "../server/role.ts"
export type Action_Def = { word: string, letter: string, help: string, kind: "task" | "service", modifiers: Modifier_Def[], operands: [number, number], needs: string[], env: string[] }
const modifier = (word: string, letter: string, value = false): Modifier_Def => ({ word, letter, value })
const providers = ["JAZU_TF_STATE_BUCKET", "WORK_FALLBACK_KEY", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_ZONE_ID", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_ADMIN_SUB", "OWNER_CLAIM_HASH", "ORIGIN_HMAC_SECRET", "AUTH_JWT_SECRET", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT", "ACCESS_CLIENT_ID", "ACCESS_CLIENT_SECRET", "ACCESS_SERVICE_TOKEN_ID", "ACCESS_TOKEN_MANAGED", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "JAZU_ASSETS_BUCKET", "SERVER_AGENT_SECRET", "TF_VAR_*"]
const local_cloud = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_ADMIN_SUB", "OWNER_CLAIM_HASH", "ORIGIN_HMAC_SECRET", "AUTH_JWT_SECRET", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT", "WORK_FALLBACK_KEY", "SERVER_AGENT_SECRET", "TOR_BIN"]
export const actions: Action_Def[] = [
    { word: "help", letter: "h", help: "Show help, optionally for an action", kind: "task", modifiers: [], operands: [0, 1], needs: [], env: [] },
    { word: "version", letter: "v", help: "Print the executable version", kind: "task", modifiers: [], operands: [0, 0], needs: [], env: [] },
    { word: "test", letter: "t", help: "Test this codebase (ts, engine, content, icon, components)", kind: "task", modifiers: [modifier("ts", "y"), modifier("engine", "e"), modifier("content", "c"), modifier("icon", "i"), modifier("components", "p")], operands: [0, 1], needs: [], env: [] },
    { word: "make", letter: "m", help: "Generate content/ and config.json into dist/", kind: "task", modifiers: [modifier("watch", "w")], operands: [0, 0], needs: ["test"], env: [] },
    { word: "serve", letter: "s", help: "Serve the site and local cloud; optional host:port", kind: "service", modifiers: [modifier("static", "s"), modifier("tor", "t", true), modifier("cert", "c", true), modifier("key", "k", true)], operands: [0, 1], needs: ["make"], env: local_cloud },
    { word: "cloud", letter: "c", help: "Plan and apply Cloudflare infrastructure and publish the site", kind: "task", modifiers: [modifier("plan", "p"), modifier("force", "f")], operands: [0, 0], needs: [], env: providers },
    { word: "node", letter: "n", help: "Run or manage node roles", kind: "service", modifiers: [...roles.map(role => modifier(role.name, role.letter)), modifier("services", "s"), modifier("new", "n"), modifier("go", "g"), modifier("disable", "d"), modifier("update", "u")], operands: [0, 3], needs: ["cloud"], env: [...new Set([...["ORIGIN_HMAC_SECRET", "ACCESS_CLIENT_ID", "ACCESS_CLIENT_SECRET", "JAZU_NODE_ID", "JAZU_ENGINE_BRANCH", "SSH_AUTH_SOCK", "JAZU_SERVER_CONFIG", "JAZU_REPOSITORIES_JSON", "SERVER_AGENT_SECRET", "SERVER_ROOT", "JAZU_ORIGIN", "FASTFETCH_STRUCTURE", "JAZU_LISTEN_HOST", "JAZU_DISABLE_RUNNER", "SERVER_SSH", "SERVER_SSH_*", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "JAZU_ASSETS_BUCKET"], ...local_cloud])] },
    { word: "build", letter: "b", help: "Build the native executable, extension or container", kind: "task", modifiers: [modifier("extension", "e"), modifier("container", "c")], operands: [0, 0], needs: ["test"], env: [] },
    { word: "all", letter: "a", help: "Prepare this machine as a complete host", kind: "service", modifiers: [], operands: [0, 0], needs: [], env: [] },
    { word: "gui", letter: "g", help: "Open the desktop; remaining arguments go to Electron", kind: "service", modifiers: [], operands: [0, 0], needs: ["make", "serve", "cloud", "node", "build", "test"], env: [] },
]
actions[0].modifiers = actions.map(action => modifier(action.word, action.letter))
export const global_options = ["plan", "config", "env", "cli", "detach", "yes"] as const
export function action_def(word: string): Action_Def { const found = actions.find(action => action.word === word); if (!found) throw new Error(`Unknown action ${word}`); return found }
export function completion_words(): string[] { return [...actions.flatMap(action => [`--${action.word}`, ...action.modifiers.map(modifier => `--${action.word}-${modifier.word}`)]), ...global_options.map(word => `--${word}`)] }
