import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"

const source = await readFile(new URL("../src/utils/attachments.js", import.meta.url), "utf8")
const {
  attachmentEntries,
  attachmentName,
  attachmentUrl,
  attachmentSize,
  isImageAttachment,
  isImageFile,
} = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`)

test("gallery entries preserve original removal indices across empty values", () => {
  const first = { name: "first.jpg" }
  const second = { name: "second.jpg" }
  assert.deepEqual(attachmentEntries([null, first, undefined, second]), [
    { file: first, index: 1 },
    { file: second, index: 3 },
  ])
  assert.deepEqual(attachmentEntries(first), [{ file: first, index: 0 }])
  assert.deepEqual(attachmentEntries(null), [])
})

test("malformed attachment metadata cannot crash gallery labels or image detection", () => {
  for (const file of [null, 1, true, "photo", {}, { name: {}, extension: 123, type: [] }, { name: 42, type: true }]) {
    assert.equal(attachmentName(file, 2), "Photo 3")
    assert.equal(isImageAttachment(file), false)
  }
  assert.equal(attachmentName({ name: "  " }), "Photo 1")
  assert.equal(attachmentName({ name: "  sample.jpg  " }), "sample.jpg")
  assert.equal(isImageAttachment({ name: "photo.JPG", extension: 42 }), true)
  assert.equal(isImageAttachment({ extension: " .PNG " }), true)
  assert.equal(isImageAttachment({ type: " IMAGE/JPEG " }), true)
  assert.equal(isImageAttachment({ name: "manual.pdf", type: "application/pdf" }), false)
})

test("attachment URLs allow browser files and web links while rejecting unsafe schemes", () => {
  const base = "https://app.example.test/app/form"
  assert.equal(attachmentUrl({ url: "/files/photo.jpg" }, base), "https://app.example.test/files/photo.jpg")
  assert.equal(attachmentUrl({ url: "https://cdn.example.test/photo.jpg" }), "https://cdn.example.test/photo.jpg")
  assert.equal(attachmentUrl({ url: "blob:https://app.example.test/1234" }), "blob:https://app.example.test/1234")
  for (const url of ["javascript:alert(1)", "data:text/html,hello", "file:///etc/passwd", "   ", null, {}, 42]) {
    assert.equal(attachmentUrl({ url }, base), null)
  }
  assert.equal(attachmentUrl({ url: "http://[invalid" }, base), null)
  assert.equal(attachmentUrl(null, base), null)
})

test("size labels gracefully handle unknown, invalid and large attachment sizes", () => {
  for (const size of [null, undefined, NaN, Infinity, -1, 0, {}, Symbol("invalid")]) {
    assert.equal(attachmentSize({ type: "image/jpeg", size }), "Image")
    assert.equal(attachmentSize({ size }), "Attachment")
  }
  assert.equal(attachmentSize({ size: 1 }), "1 KB")
  assert.equal(attachmentSize({ size: "2048" }), "2 KB")
  assert.equal(attachmentSize({ size: 1536 * 1024 }), "1.5 MB")
  assert.equal(attachmentSize({ size: 2.5 * 1024 * 1024 * 1024 }), "2.5 GB")
})

test("the picker and gallery agree on image extensions when the MIME type is missing", () => {
  for (const name of ["room.JPG", "scan.tiff", "portrait.heif", "icon.ico"]) {
    assert.equal(isImageFile({ name }), true)
    assert.equal(isImageAttachment({ name }), true)
  }
  assert.equal(isImageFile({ name: "notes.jpg", type: "text/plain" }), false)
  assert.equal(isImageFile({ name: "jpg" }), false)
})
