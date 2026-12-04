/** Only an Electron runtime executing as OS root requires the startup lock. */
export function host_login_required(electron: boolean, uid: number | undefined): boolean {
    return electron && uid === 0
}

// A renderer flag is never authority to use the native bridge.
export async function authenticated_host(fetch_session: () => Promise<Response>): Promise<boolean> {
    try {
        const response = await fetch_session()
        if (!response.ok) return false
        const value = await response.json() as { host_login?: boolean, user?: { role?: string } }
        return value.host_login === true && value.user?.role === "owner"
    } catch { return false }
}
