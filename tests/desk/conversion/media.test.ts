import { test } from "node:test"
import assert from "node:assert/strict"
import { media_args } from "../../../desk/conversion/media.ts"
import { converters } from "../../../desk/conversion/index.ts"
import { route } from "../../../desk/conversion/graph.ts"
import { conversion_catalog } from "../../../shared/conversions.ts"
test("public route catalog matches the executable converter registry", () => {
    assert.deepEqual(converters.map(({ id, from, to, extension }) => ({ id, from, to, extension })), conversion_catalog)
})
test("FFmpeg arguments extract audio and validate trim and video transforms", () => {
    assert.deepEqual(media_args("mp3", { media_start: "2", media_duration: "3" }), ["-i", "input", "-ss", "2", "-t", "3", "-vn", "-b:a", "128k", "-threads", "1", "output.mp3"])
    assert.ok(media_args("mp4", { media_crop: "100:80:0:0", media_rotation: "90", media_flip: "horizontal", media_width: "200" }).includes("crop=100:80:0:0,transpose=1,hflip,scale=200:-2"))
    const invalid: Record<string, string>[] = [{ media_width: "201" }, { media_start: "-1" }, { media_crop: "1:2;movie=x" }, { media_rotation: "45" }, { media_bitrate: "NaN" }]
    for (const options of invalid) assert.throws(() => media_args("mp4", options))
    assert.equal(route(converters, "video/mp4", "audio/mpeg")?.[0].id, "ffmpeg-mp4-mp3")
    assert.equal(route(converters, "audio/mpeg", "video/mp4"), null)
    assert.equal(route(converters, "application/msword", "application/pdf"), null)
})
