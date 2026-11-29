/* Node role vocabulary is independent of its implementations, so help never loads server or Electron runtimes. */
export type Role_Def = { name: string, letter: string, kind: "overlay" | "exclusive" }
export const roles: Role_Def[] = [
    { name: "repo", letter: "r", kind: "overlay" },
    { name: "people", letter: "e", kind: "exclusive" },
    { name: "api", letter: "a", kind: "overlay" },
    { name: "pipeline", letter: "p", kind: "overlay" },
    { name: "browser", letter: "b", kind: "overlay" },
]
export function role_def(name: string): Role_Def { const role = roles.find(role => role.name === name); if (!role) throw new Error(`Unknown node role ${name}`); return role }
