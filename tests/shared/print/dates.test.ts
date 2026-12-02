import { test } from "node:test"
import assert from "node:assert/strict"
import { print_age, print_date } from "../../../shared/print/dates.ts"

const birth = { era: "平成", year: "12", month: "12", day: "04" }
test("printing uses the local calendar and age changes on the birthday", () => {
    assert.deepEqual(print_date(new Date(2026, 11, 3, 23, 59)), { era: "令和", year: "8", month: "12", day: "3" })
    assert.equal(print_age(birth, { era: "令和", year: "8", month: "12", day: "3" }), 25)
    assert.equal(print_age(birth, { era: "令和", year: "8", month: "12", day: "4" }), 26)
    assert.equal(print_age({ era: "", year: "2000", month: "02", day: "29" }, { era: "", year: "2027", month: "03", day: "01" }), 27)
})
test("missing, impossible, future and era-mismatched birth dates never invent an age", () => {
    const today = { era: "令和", year: "8", month: "12", day: "3" }
    for (const value of [null, { ...birth, year: "" }, { ...birth, month: "13" }, { ...birth, month: "2", day: "30" }, { ...birth, era: "unknown" }, { era: "平成", year: "31", month: "5", day: "1" }, { era: "令和", year: "1", month: "4", day: "30" }, { era: "", year: "2027", month: "1", day: "1" }]) assert.equal(print_age(value, today), null)
    assert.equal(print_age({ era: "平成", year: "31", month: "4", day: "30" }, today), 7)
    assert.equal(print_age({ era: "令和", year: "1", month: "5", day: "1" }, today), 7)
})
