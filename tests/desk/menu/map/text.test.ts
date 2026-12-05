import { test } from "node:test"
import assert from "node:assert/strict"
import { parseHTML } from "linkedom"
import { merge_runs, valid_runs, paint_text, read_text } from "../../../../desk/menu/map/text.ts"
import { checked_document } from "../../../../desk/menu/map/directory_document.ts"
import { empty_document } from "../../../../desk/menu/map/document.ts"
test("rich text marks merge without changing literal content or Unicode",()=>{
    const runs=merge_runs([{text:"Hello ",bold:true},{text:"世界",bold:true},{text:" & <script>",italic:true,underline:true}])
    assert.equal(runs.length,2);assert.equal(runs[0].text,"Hello 世界");assert.equal(valid_runs(runs,"Hello 世界 & <script>"),true)
    assert.equal(valid_runs([{text:"wrong"}],"Hello"),false);assert.equal(valid_runs([{text:"x",bold:"yes"}],"x"),false)
})
test("text paints inert spans and reads nested marks and line breaks",()=>{
    const original=Object.getOwnPropertyDescriptor(globalThis,"document"),{document}=parseHTML("<html><body></body></html>")
    Object.defineProperty(globalThis,"document",{value:document,configurable:true})
    try {
        const host=document.createElement("div") as unknown as HTMLElement
        paint_text(host,{text:"<img src=x>",runs:[{text:"<img src=x>",bold:true,italic:true,underline:true}]})
        assert.equal(host.querySelector("img"),null);assert.equal(read_text(host)[0].text,"<img src=x>");assert.equal(read_text(host)[0].bold,true)
        host.innerHTML="<div>One</div><div><b>Two <i>both</i></b></div>"
        assert.equal(read_text(host).map(run=>run.text).join(""),"One\nTwo both");assert.equal(read_text(host).at(-1)!.italic,true)
    } finally { if(original)Object.defineProperty(globalThis,"document",original);else Reflect.deleteProperty(globalThis,"document") }
})
test("text alignment, formatting and node paints survive strict document validation",()=>{
    const input={...empty_document(),positions:{node:{x:40,y:80,border:"#123456",background:"none"}},decorations:[{id:"note",kind:"text",x:0,y:0,width:240,height:160,text:"One two",color:"primary",background:"primary",align:"se",runs:[{text:"One "},{text:"two",bold:true,italic:true,underline:true}]}]}
    const doc=checked_document(input);assert.deepEqual(doc.decorations[0].runs,input.decorations[0].runs);assert.equal(doc.decorations[0].align,"se");assert.equal(doc.positions.node.border,"#123456");assert.equal(doc.positions.node.background,"none")
    assert.throws(()=>checked_document({...input,decorations:[{...input.decorations[0],runs:[{text:"different"}]}]}));assert.throws(()=>checked_document({...input,decorations:[{...input.decorations[0],align:"invalid"}]}))
})
