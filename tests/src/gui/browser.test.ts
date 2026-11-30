import { test } from "node:test"
import assert from "node:assert/strict"
import { browser_address } from "../../../src/gui/browser/address.ts"
import { browser_text } from "../../../src/gui/browser/text.ts"

test("local browser navigation accepts web addresses and rejects native or executable protocols",()=>{
    assert.equal(browser_address("example.com/path"),"https://example.com/path")
    assert.equal(browser_address("example.com:8443/path"),"https://example.com:8443/path")
    assert.equal(browser_address("localhost:8080/desk"),"http://localhost:8080/desk")
    assert.equal(browser_address("about:blank",true),"about:blank")
    for(const address of ["file:///C:/private","javascript:alert(1)","data:text/html,hello","https://user:password@example.com","https://example.com\n/path",""])assert.throws(()=>browser_address(address))
})
test("browser controls and permissions have matching English and Japanese strings",()=>{
    const en=browser_text("en-US"),ja=browser_text("ja-JP")
    assert.deepEqual(Object.keys(en),Object.keys(ja));assert.notEqual(en.title,ja.title)
    for(const value of Object.values(ja))assert(value)
})
