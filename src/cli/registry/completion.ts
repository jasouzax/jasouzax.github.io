/* Shell completion is generated from the same validated public vocabulary as the parser and help. */
import { completion_words } from "../registry.ts"

export function completion_script(shell: string): string {
    const words = completion_words()
    if (shell === "bash") return `complete -W '${words.join(" ")}' jazu\n`
    if (shell === "zsh") return `#compdef jazu\n_arguments '*:argument:(${words.join(" ")})'\n`
    if (shell === "fish") return words.map(word => `complete -c jazu -f -l ${word.slice(2)}`).join("\n") + "\n"
    throw new Error("Completion supports bash, zsh or fish")
}
