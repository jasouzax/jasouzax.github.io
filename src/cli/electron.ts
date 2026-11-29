/* A virtual display is optional and only started for graphical processes, never for headless CLI tasks. */
export function electron_command(executable: string, args: string[], env: NodeJS.ProcessEnv, platform = process.platform): { executable: string, args: string[] } {
    return platform === "linux" && env.JAZU_VIRTUAL_DISPLAY === "1" && !env.DISPLAY && !env.WAYLAND_DISPLAY
        ? { executable: "xvfb-run", args: ["-a", "-s", "-screen 0 1440x1000x24", executable, ...args] }
        : { executable, args }
}
