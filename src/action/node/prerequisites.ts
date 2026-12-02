/* A POSIX bootstrap can inspect a fresh SSH host before a JavaScript runtime exists. */
import type { Node_Method } from "./request.ts"
export type Package_Manager = "apt-get" | "dnf" | "yum" | "pacman" | "apk" | "zypper"
export type Host_Probe = { platform: "linux", architecture: "x64" | "arm64", manager: Package_Manager, init: "systemd" | "openrc" | "runit", root: boolean,runit_directory?:"/var/service"|"/etc/service"|"/run/runit/service",temporary_mib?:number,installation_mib?:number }
export const host_probe_program = `set -eu
[ "$(uname -s)" = Linux ] || { printf '%s\\n' 'error=Only Linux boot-service provisioning is supported'; exit 0; }
case "$(uname -m)" in x86_64) architecture=x64;; aarch64|arm64) architecture=arm64;; *) printf '%s\\n' 'error=Unsupported node architecture'; exit 0;; esac
manager=
for candidate in apt-get dnf yum pacman apk zypper; do if command -v "$candidate" >/dev/null 2>&1; then manager=$candidate; break; fi; done
[ -n "$manager" ] || { printf '%s\\n' 'error=No supported package manager found'; exit 0; }
if [ -d /run/systemd/system ]; then init=systemd
elif command -v openrc-run >/dev/null 2>&1; then init=openrc
elif [ -d /run/runit ] || [ -d /etc/runit ]; then init=runit
else printf '%s\\n' 'error=No supported init system found'; exit 0; fi
printf 'platform=linux\\narchitecture=%s\\nmanager=%s\\ninit=%s\\nroot=%s\\n' "$architecture" "$manager" "$init" "$(id -u)"
printf 'temporary_mib=%s\\n' "$(df -Pk /tmp | awk 'NR==2 {printf "%.0f", $4/1024}')"
install_parent=/opt;[ -d "$install_parent" ] || install_parent=/
printf 'installation_mib=%s\\n' "$(df -Pk "$install_parent" | awk 'NR==2 {printf "%.0f", $4/1024}')"
if [ "$init" = runit ]; then
    active=
    for candidate in /var/service /etc/service /run/runit/service; do if [ -d "$candidate" ]; then active=$candidate; break; fi; done
    [ -n "$active" ] || { printf '%s\\n' 'error=Cannot find the active runit service directory'; exit 0; }
    printf 'runit_directory=%s\\n' "$active"
fi
`
export function parse_host_probe(output: string): Host_Probe {
    const fields = Object.fromEntries(output.trim().split(/\r?\n/).map(line => line.split("=")))
    if (fields.error) throw new Error(fields.error)
    if (fields.platform !== "linux" || !["x64", "arm64"].includes(fields.architecture) || !["apt-get", "dnf", "yum", "pacman", "apk", "zypper"].includes(fields.manager) || !["systemd", "openrc", "runit"].includes(fields.init) || !/^\d+$/.test(fields.root)) throw new Error("The host returned an invalid prerequisite report")
    if(fields.runit_directory&&!["/var/service","/etc/service","/run/runit/service"].includes(fields.runit_directory))throw Error("Invalid active runit service directory")
    const storage:Partial<Host_Probe>={}
    for(const key of ["temporary_mib","installation_mib"] as const)if(fields[key]!==undefined){const value=Number(fields[key]);if(!/^\d+$/.test(fields[key])||!Number.isSafeInteger(value))throw Error("Invalid host storage report");storage[key]=value}
    return { platform: "linux", architecture: fields.architecture as Host_Probe["architecture"], manager: fields.manager as Package_Manager, init: fields.init as Host_Probe["init"], root: fields.root === "0",...storage,...(fields.runit_directory?{runit_directory:fields.runit_directory as Host_Probe["runit_directory"]}:{}) }
}
export type Prerequisite_Options = { method: Node_Method, tor?: boolean, build?: boolean, browser?: boolean }
export function package_commands(manager: Package_Manager, options: Prerequisite_Options): string[][] {
    const packages = ["ca-certificates", "curl", "tar", "xz-utils", "git", "nodejs", "npm"]
    if (options.method !== "container" || options.build) packages.push("python3", "make", "g++")
    if (options.method === "container") packages.push(manager === "apt-get" ? "docker.io" : "docker")
    if (options.tor) packages.push("tor")
    if(options.method==="exe"||options.browser){
        const desktop:Record<Package_Manager,string[]>={
            "apt-get":["libgtk-3-0","libgtk-4-1","libnss3","libasound2","libgbm1","libxss1","libxtst6","libatk-bridge2.0-0","libdrm2"],
            dnf:["gtk3","gtk4","nss","alsa-lib","mesa-libgbm","libXScrnSaver","libXtst","at-spi2-atk","libdrm"],
            yum:["gtk3","gtk4","nss","alsa-lib","mesa-libgbm","libXScrnSaver","libXtst","at-spi2-atk","libdrm"],
            pacman:["gtk3","gtk4","nss","alsa-lib","mesa","libxss","libxtst","at-spi2-core","libdrm"],
            apk:["gtk+3.0","gtk4.0","nss","alsa-lib","mesa-gbm","libxss","libxtst","at-spi2-core","libdrm"],
            zypper:["gtk3-tools","gtk4-tools","mozilla-nss","libasound2","libgbm1","libXss1","libXtst6","at-spi2-atk-common","libdrm2"]
        };packages.push(...desktop[manager])
        if(options.browser){const display:Record<Package_Manager,string[]>={"apt-get":["xvfb","xauth","dbus","fonts-dejavu-core"],dnf:["xorg-x11-server-Xvfb","xorg-x11-xauth","dbus","dejavu-sans-fonts"],yum:["xorg-x11-server-Xvfb","xorg-x11-xauth","dbus","dejavu-sans-fonts"],pacman:["xorg-server-xvfb","xorg-xauth","dbus","ttf-dejavu"],apk:["xvfb","xauth","dbus","font-dejavu"],zypper:["xorg-x11-server-Xvfb","xauth","dbus","dejavu-fonts"]};packages.push(...display[manager])}
    }
    const mapped = packages.map(name => name === "xz-utils" && manager !== "apt-get" ? "xz" : name === "g++" && ["dnf", "yum", "zypper"].includes(manager) ? "gcc-c++" : name === "g++" && manager === "pacman" ? "gcc" : name)
    switch (manager) {
        case "apt-get": return [["apt-get", "update"], ["apt-get", "install", "-y", "--no-install-recommends", ...mapped]]
        case "dnf": case "yum": return [[manager, "install", "-y", ...mapped]]
        case "pacman": return [["pacman", "-S", "--needed", "--noconfirm", ...mapped]]
        case "apk": return [["apk", "add", "--no-cache", ...mapped]]
        case "zypper": return [["zypper", "--non-interactive", "install", "--no-recommends", ...mapped]]
        default: throw new Error("No supported package manager found")
    }
}
const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'"
export function prerequisite_program(host: Host_Probe, options: Prerequisite_Options): string {
    // Validate reports again at this boundary; shell operands originate only in this module's package vocabulary.
    parse_host_probe(`platform=${host.platform}\narchitecture=${host.architecture}\nmanager=${host.manager}\ninit=${host.init}\nroot=${host.root ? 0 : 1000}`)
    const commands = package_commands(host.manager, options)
    const apt_aliases:Record<string,string>={"libgtk-3-0":"libgtk-3-0t64","libasound2":"libasound2t64","libatk-bridge2.0-0":"libatk-bridge2.0-0t64"}
    const render=(args:string[])=>args.map(value=>host.manager==="apt-get"&&args[1]==="install"&&apt_aliases[value]?`"$(if apt-cache show ${quote(apt_aliases[value])} >/dev/null 2>&1; then printf '%s' ${quote(apt_aliases[value])}; else printf '%s' ${quote(value)}; fi)"`:quote(value)).join(" ")
    return `set -eu
export DEBIAN_FRONTEND=noninteractive
export PATH=/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
[ "$(id -u)" = 0 ] || { printf '%s\\n' 'error=Prerequisite installation requires root'; exit 0; }
${host.manager==="apk"&&(options.method==="exe"||options.browser)?"printf '%s\\n' 'error=The official Electron runtime requires glibc; use a glibc Linux host or choose container'; exit 0":""}
${commands.map(args => `${render(args)} >/dev/null 2>&1 || { printf '%s\\n' ${quote("error=Package installation failed: " + args.join(" "))}; exit 0; }`).join("\n")}
node_ready() { node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||a===22&&b>=18?0:1)' >/dev/null 2>&1; }
if ! node_ready; then
    ${host.manager === "apk" ? `printf '%s\\n' 'error=The Alpine nodejs package must provide Node 22.18 or newer'; exit 0` : `
    temp=$(mktemp -d /tmp/jazu-node-toolchain.XXXXXXXX)
    trap 'rm -rf "$temp"' EXIT HUP INT TERM
    cd "$temp"
    archive=node-v24.23.0-linux-${host.architecture}.tar.xz
    base=https://nodejs.org/dist/v24.23.0
    curl --proto '=https' --tlsv1.2 -fsS --max-time 180 "$base/SHASUMS256.txt" -o checksums >/dev/null 2>&1 && curl --proto '=https' --tlsv1.2 -fsS --max-time 900 "$base/$archive" -o "$archive" >/dev/null 2>&1 || { printf '%s\\n' 'error=Cannot download the official Node toolchain'; exit 0; }
    awk -v file="$archive" '$2 == file {print}' checksums > selected
    [ "$(wc -l < selected)" = 1 ] && sha256sum -c selected >/dev/null 2>&1 || { printf '%s\\n' 'error=Node toolchain checksum verification failed'; exit 0; }
    tar -xf "$archive"
    ./node-v24.23.0-linux-${host.architecture}/bin/node -e 'process.exit(Number(process.versions.node.split(".")[0])===24?0:1)' >/dev/null 2>&1 || { printf '%s\\n' 'error=The official Node toolchain cannot run on this host'; exit 0; }
    install -d -m 755 /opt/jazu-toolchain
    [ ! -e /opt/jazu-toolchain/node-v24.23.0-linux-${host.architecture} ] || { printf '%s\\n' 'error=The Node toolchain destination already exists; inspect it before retrying'; exit 0; }
    mv node-v24.23.0-linux-${host.architecture} /opt/jazu-toolchain/
    for file in node npm npx; do ln -sf /opt/jazu-toolchain/node-v24.23.0-linux-${host.architecture}/bin/"$file" /usr/local/bin/"$file"; done
    cd /
    rm -rf "$temp"
    trap - EXIT HUP INT TERM
    `}
fi
node_ready || { printf '%s\\n' 'error=Node 22.18 or newer is required'; exit 0; }
if ! id jazu >/dev/null 2>&1; then
    [ ! -e /home/jazu ] || { printf '%s\\n' 'error=The jazu home already exists without its service account; inspect it before provisioning'; exit 0; }
    if command -v useradd >/dev/null 2>&1; then
        if ! grep -q '^jazu:' /etc/group; then groupadd --system jazu >/dev/null 2>&1; fi
        useradd --system --gid jazu --create-home --home-dir /home/jazu --shell /bin/sh jazu >/dev/null 2>&1
    else
        if ! grep -q '^jazu:' /etc/group; then addgroup -S jazu >/dev/null 2>&1; fi
        adduser -S -G jazu -h /home/jazu -s /bin/sh jazu >/dev/null 2>&1
    fi
fi
[ "$(id -u jazu)" != 0 ] || { printf '%s\\n' 'error=The jazu service user must not be root'; exit 0; }
[ "$(id -g jazu)" != 0 ] || { printf '%s\\n' 'error=The jazu service account must use an unprivileged group'; exit 0; }
printf '%s\\n' 'ready=true'
`
}
