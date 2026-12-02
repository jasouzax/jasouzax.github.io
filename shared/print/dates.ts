import { era_of, gregorian_year } from "../era.ts"
import type { form_date } from "./form.tsx"

export function print_date(now: Date): form_date {
    const year = now.getFullYear(), month = now.getMonth() + 1, day = now.getDate(), era = era_of(year, month, day)
    return { era: era?.name ?? "", year: String(era?.year ?? year), month: String(month), day: String(day) }
}

function calendar(value: form_date | null): { year: number, month: number, day: number } | null {
    if (!value || ![value.year, value.month, value.day].every(part => /^\d+$/.test(part))) return null
    const month = Number(value.month), day = Number(value.day), year = gregorian_year(value.era.trim(), Number(value.year), month, day)
    if (year === null || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null
    const date = new Date(0); date.setUTCFullYear(year, month - 1, day)
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? { year, month, day } : null
}

export function print_age(birth: form_date | null, as_of: form_date): number | null {
    const start = calendar(birth), end = calendar(as_of)
    if (!start || !end) return null
    const age = end.year - start.year - Number(end.month < start.month || end.month === start.month && end.day < start.day)
    return age < 0 ? null : age
}
