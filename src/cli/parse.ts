/* Parse every argument before execution; syntax errors contain suggestions, never operand or secret values. */
import { actions, action_def, completion_words, type Modifier_Def, value_options, boolean_options } from "./registry.ts"

export class Syntax_Error extends Error { readonly code = 2 }
export type Action_Request = { action: string, modifiers: string[], operands: string[], values: Record<string, string>, args?: string[] }
export type Invocation = { actions: Action_Request[], options: { plan: boolean, cli: boolean, detach: boolean, yes: boolean, config?: string, env?: string }, env: Record<string, string>, config: Record<string, string>, electron_args: string[] }
function distance(left: string, right: string): number {
    let row = Array.from({ length: right.length + 1 }, (_, index) => index)
    for (let i = 0; i < left.length; i++) { const next = [i + 1]; for (let j = 0; j < right.length; j++) next.push(Math.min(next[j] + 1, row[j + 1] + 1, row[j] + Number(left[i] !== right[j]))); row = next }
    return row[right.length]
}
function unexpected(term: string, choices: string[]): never {
    const suggestion = [...choices].sort((left, right) => distance(term, left) - distance(term, right) || left.localeCompare(right))[0]
    throw new Syntax_Error(`Unexpected ${term.split("=")[0]}.${suggestion ? ` Did you mean ${suggestion}?` : ""}`)
}
function word_match(word: string, choices: string[]): string {
    if (choices.includes(word)) return word
    const matches = choices.filter(choice => choice.startsWith(word))
    if (matches.length === 1) return matches[0]
    if (matches.length > 1) throw new Syntax_Error(`Ambiguous ${word}; use ${matches.join(" or ")}`)
    return unexpected(word, choices)
}
const request = (action: string): Action_Request => ({ action, modifiers: [], operands: [], values: {} })

export function parse_cli(args: string[]): Invocation {
    const result: Invocation = { actions: [], options: { plan: false, cli: false, detach: false, yes: false }, env: {}, config: {}, electron_args: [] }
    const flag_form = args[0]?.startsWith("-") ?? false
    let current: Action_Request | undefined, pending: Modifier_Def | undefined, ended = false
    const take_value = (inline: string | undefined, index: number): [string, number] => {
        if (inline !== undefined) return [inline, index]
        if (!args[index + 1] || args[index + 1].startsWith("-")) throw new Syntax_Error("A value is required after this option")
        return [args[index + 1], index + 1]
    }
    const add_modifier = (word: string): Modifier_Def | undefined => {
        if (!current) throw new Syntax_Error("An action is required before its modifier")
        const def = action_def(current.action).modifiers.find(modifier => modifier.word === word)!
        if (current.modifiers.includes(word)) throw new Syntax_Error(`Duplicate ${current.action} ${word}`)
        current.modifiers.push(word)
        return def.value ? def : undefined
    }
    for (let index = 0; index < args.length; index++) {
        const arg = args[index]
        if (arg === "--") { if (pending) throw new Syntax_Error(`A value is required for ${pending.word}`); if (current && current.action !== "gui") current.args = args.slice(index + 1); else result.electron_args = args.slice(index + 1); ended = true; break }
        if (pending) {
            if (arg.startsWith("-")) throw new Syntax_Error(`A value is required for ${pending.word}`)
            current!.values[pending.word] = arg; pending = undefined; continue
        }
        if (arg.startsWith("-")) {
            const equal = arg.indexOf("="), term = equal < 0 ? arg : arg.slice(0, equal), inline = equal < 0 ? undefined : arg.slice(equal + 1)
            if (/^--[A-Z][A-Z0-9_]*$/.test(term)) { const [value, next] = take_value(inline, index); result.env[term.slice(2)] = value; index = next; continue }
            if (term.startsWith("--config.")) {
                const key = term.slice(9)
                if (!key || key.split(".").some(part => !/^[a-zA-Z0-9_]+$/.test(part) || ["__proto__", "prototype", "constructor"].includes(part))) throw new Syntax_Error("Invalid configuration override path")
                const [value, next] = take_value(inline, index); result.config[key] = value; index = next; continue
            }
            if (current && (value_options.has(term.slice(2)) || boolean_options.has(term.slice(2)))) {
                const name = term.slice(2)
                if (value_options.has(name)) { const [value, next] = take_value(inline, index); current.values[name] = value; index = next }
                else { if (inline !== undefined) throw new Syntax_Error(`${term} takes no value`); current.values[name] = "true" }
                continue
            }
            const globals: Record<string, keyof Invocation["options"]> = { "-p": "plan", "--plan": "plan", "--cli": "cli", "--detach": "detach", "--yes": "yes", "-fc": "config", "--config": "config", "-fe": "env", "--env": "env" }
            const global = globals[term]
            if (global) {
                if (global === "config" || global === "env") { const [value, next] = take_value(inline, index); result.options[global] = value; index = next }
                else { if (inline !== undefined) throw new Syntax_Error(`${term} takes no value`); result.options[global] = true }
                continue
            }
            if (!flag_form) throw new Syntax_Error(`Use a sub-word in word form, or start with --${current?.action ?? "help"} to compose flags`)
            let action: string, modifiers: string[]
            if (term.startsWith("--")) {
                const [word, ...parts] = term.slice(2).split("-")
                if (!actions.some(def => def.word === word)) unexpected(term, completion_words())
                action = word; modifiers = parts.map(part => word === "test" && part === "icons" ? "icon" : part)
                for (const word of modifiers) if (!action_def(action).modifiers.some(def => def.word === word)) unexpected(term, completion_words().filter(choice => choice.startsWith(`--${action}-`)))
            } else {
                const def = actions.find(def => def.letter === term[1])
                if (!def) unexpected(term, actions.map(def => `-${def.letter}`))
                action = def.word; modifiers = [...term.slice(2)].map(letter => {
                    const modifier = def.modifiers.find(modifier => modifier.letter === letter)
                    if (!modifier) unexpected(`-${letter}`, def.modifiers.map(modifier => `-${def.letter}${modifier.letter}`))
                    return modifier.word
                })
            }
            const last = result.actions.at(-1)
            const management = ["new", "go", "disable", "update"]
            const combine = last?.action === action && (["serve", "cloud"].includes(action) || action === "node" && ![...last.modifiers, ...modifiers].some(word => management.includes(word)))
            current = combine ? last! : request(action)
            if (!combine) result.actions.push(current)
            for (const modifier of modifiers) {
                if (pending) throw new Syntax_Error(`Separate the value-taking ${pending.word} modifier into its own flag`)
                pending = add_modifier(modifier)
            }
            if (inline !== undefined) { if (pending) { current.values[pending.word] = inline; pending = undefined } else current.operands.push(inline) }
        } else if (!current) {
            if (flag_form) unexpected(arg, actions.map(def => `--${def.word}`))
            if (!actions.some(def => def.word === arg)) unexpected(arg, actions.map(def => def.word))
            current = request(arg); result.actions.push(current)
        } else if (!flag_form && current.action === "node" && current.operands.length && current.modifiers.includes("go") && arg === "update") {
            current = request("node"); current.modifiers.push("update"); result.actions.push(current)
        } else if (!flag_form && arg === "node" && current.action === "node" && (current.modifiers.includes("go") || current.modifiers.includes("new"))) {
            current = request("node"); result.actions.push(current)
        } else {
            const def = action_def(current.action)
            const tail = current.modifiers.some(word => ["browser", "compare", "pack", "icons", "artifacts", "staging", "registry", "admin", "custom", "layers", "release", "extinstall", "extremove", "completion", "format"].includes(word))
            const is_operand = tail || current.action === "serve" && /[:.]/.test(arg) || current.action === "test" && current.modifiers.includes("components")
            if (!flag_form && !is_operand && def.modifiers.length && current.operands.length === 0 && !current.modifiers.some(word => ["go", "new", "update"].includes(word))) pending = add_modifier(word_match(current.action === "test" && arg === "icons" ? "icon" : arg, def.modifiers.map(modifier => modifier.word)))
            else current.operands.push(arg)
        }
        if (current?.action === "gui") { result.electron_args = args.slice(index + 1); ended = true; break }
    }
    if (pending) throw new Syntax_Error(`A value is required for ${pending.word}`)
    for (const item of result.actions) {
        const def = action_def(item.action)
        let [minimum, maximum] = def.operands
        if (item.action === "help" && !item.modifiers.includes("completion")) {
            if (item.modifiers.length) item.operands.push(...item.modifiers.splice(0))
            for (const operand of item.operands) if (!actions.some(action => action.word === operand)) unexpected(operand, actions.map(action => action.word))
        }
        if (item.action === "node") { minimum = item.modifiers.includes("new") || item.modifiers.includes("go") ? 1 : 0; maximum = item.modifiers.includes("new") ? 3 : item.modifiers.includes("go") || item.modifiers.includes("update") ? 1 : 0 }
        if (item.action === "test") { maximum = item.modifiers.includes("components") ? 1 : 0; if (item.modifiers.length > 1) throw new Syntax_Error("Choose one test category per action") }
        if (item.modifiers.some(word => ["browser", "compare", "pack", "icons", "artifacts", "staging", "registry", "admin", "custom", "layers", "release", "extinstall", "extremove", "completion", "format"].includes(word))) maximum = 20
        if (item.action === "build" && item.modifiers.length > 1) throw new Syntax_Error("Choose one build target per action")
        if (item.action === "serve" && item.operands[0]) {
            const address = /^(\[[a-fA-F\d:]+\]|[^:\s]*):(\d+)$/.exec(item.operands[0])
            if (!address || Number(address[2]) > 65535) throw new Syntax_Error("Serve address must be host:port or :port (0 to 65535)")
        }
        if (item.operands.length < minimum) throw new Syntax_Error(`${item.action} requires an operand`)
        if (item.operands.length > maximum) {
            const word = item.operands[maximum]
            if (def.modifiers.some(modifier => modifier.word === word)) throw new Syntax_Error(`Use --${item.action}-${word} in flag form`)
            if (actions.some(action => action.word === word)) throw new Syntax_Error(`A word cannot introduce another action here; use --${word} in flag form`)
            throw new Syntax_Error(`Unexpected operand for ${item.action}`)
        }
    }
    if (ended && !result.actions.length && result.electron_args.length) throw new Syntax_Error("Electron arguments require an action")
    return result
}
