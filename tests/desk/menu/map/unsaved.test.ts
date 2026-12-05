import { test } from "node:test"
import assert from "node:assert/strict"
import { unsaved_maps } from "../../../../desk/menu/map/unsaved.ts"
function storage(): Storage { const data=new Map<string,string>();return {get length(){return data.size},key:i=>[...data.keys()][i]??null,getItem:key=>data.get(key)??null,setItem:(key,value)=>{data.set(key,value)},removeItem:key=>{data.delete(key)},clear:()=>data.clear()} }
test("recovery records are scoped by account and independent save IDs",()=>{
    const store=storage(),a=unsaved_maps("a@test",store),b=unsaved_maps("b@test",store)
    a.put({id:"one",label:"/media/Drive",json:"first"});a.put({id:"two",label:"/mnt",json:"second"});b.put({id:"one",label:"/private",json:"other"})
    assert.equal(unsaved_maps("a@test",store).read().length,2);a.remove("one","first");assert.equal(a.read().length,1);assert.equal(b.read()[0].json,"other")
})
test("an earlier save cannot delete the recovery copy of a newer queued edit",()=>{
    const a=unsaved_maps("queued@test",storage());a.put({id:"same",label:"map",json:"old"});a.put({id:"same",label:"map",json:"new"});a.remove("same","old");assert.equal(a.read()[0].json,"new");a.remove("same","new");assert.equal(a.read().length,0)
})
test("blocked or full browser storage retains an in-memory downloadable copy",()=>{
    const store=storage();store.setItem=()=>{throw new Error("Quota")};const a=unsaved_maps("blocked@test",store);a.put({id:"one",label:"map",json:"recover me"});assert.equal(a.read()[0].json,"recover me");a.remove("one");assert.equal(a.read().length,0)
})

test("an earlier matching snapshot cannot clear a newer revision after edit undo and redo",()=>{
    const a=unsaved_maps("redo@test",storage());a.put({id:"same",label:"map",json:"original",revision:"first"});a.put({id:"same",label:"map",json:"different",revision:"second"});a.put({id:"same",label:"map",json:"original",revision:"third"})
    a.remove("same","original","first");assert.equal(a.read()[0].revision,"third");a.remove("same","original","third");assert.equal(a.read().length,0)
})
