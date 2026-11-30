/* Native desktop and personal-server terminals share one PTY implementation on every platform. */
export { open_pty, pick_backend } from "../../../shared/host/pty.ts"
export type { Pty_Backend, Pty_Options, Pty_Events, Pty_Session } from "../../../shared/host/pty.ts"
