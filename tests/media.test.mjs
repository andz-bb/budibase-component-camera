import assert from "node:assert/strict"
import { getEventListeners } from "node:events"
import { readFile } from "node:fs/promises"
import test from "node:test"

// The plugin source is ES modules, while its build package remains CommonJS.
const source = await readFile(new URL("../src/utils/media.js", import.meta.url), "utf8")
const {
  captureVideoFrame,
  enumerateVideoInputs,
  getCameraErrorMessage,
  playVideo,
  requestCameraStream,
  stopMediaStream,
  waitForVideoReady,
} = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`)

const setGlobal = (t, name, value) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, name, original)
    else delete globalThis[name]
  })
}

class Video extends EventTarget {
  readyState = 0
  videoWidth = 0
  videoHeight = 0

  ready(width = 1280, height = 720) {
    this.readyState = 2
    this.videoWidth = width
    this.videoHeight = height
    return this
  }
}

const assertNoVideoListeners = video => {
  for (const event of ["loadedmetadata", "loadeddata", "canplay", "playing", "resize", "error"]) {
    assert.equal(getEventListeners(video, event).length, 0, `${event} listener removed`)
  }
}

const installAnimationFrames = t => {
  let nextId = 0
  const frames = new Map()
  setGlobal(t, "requestAnimationFrame", callback => {
    frames.set(++nextId, callback)
    return nextId
  })
  setGlobal(t, "cancelAnimationFrame", id => frames.delete(id))
  return frames
}

const installCanvas = (t, overrides = {}) => {
  const operations = []
  const blob = new Blob(["photo"], { type: "image/jpeg" })
  const context = {
    translate: (...args) => operations.push(["translate", ...args]),
    scale: (...args) => operations.push(["scale", ...args]),
    drawImage: (...args) => operations.push(["drawImage", ...args]),
  }
  const canvas = {
    getContext: () => context,
    toBlob: callback => queueMicrotask(() => callback(blob)),
    toDataURL: () => "data:image/jpeg;base64,cGhvdG8=",
    ...overrides,
  }
  let created = 0
  setGlobal(t, "document", {
    createElement: tag => {
      assert.equal(tag, "canvas")
      created += 1
      return canvas
    },
  })
  return { canvas, context, operations, blob, get created() { return created } }
}

test("device enumeration is safe without a browser and handles denied access", async t => {
  setGlobal(t, "navigator", undefined)
  assert.deepEqual(await enumerateVideoInputs(), [])
  globalThis.navigator = { mediaDevices: { enumerateDevices: async () => { throw new Error("Blocked") } } }
  assert.deepEqual(await enumerateVideoInputs(), [])
  globalThis.navigator = { mediaDevices: { enumerateDevices: async () => [
    { kind: "audioinput", deviceId: "mic" },
    { kind: "videoinput", deviceId: "camera" },
  ] } }
  assert.deepEqual(await enumerateVideoInputs(), [{ kind: "videoinput", deviceId: "camera" }])
})

test("stopping a stream releases every track even if one track fails", () => {
  const stopped = []
  stopMediaStream({ getTracks: () => [
    { stop() { stopped.push("video"); throw new Error("Already detached") } },
    { stop() { stopped.push("audio") } },
  ] })
  assert.deepEqual(stopped, ["video", "audio"])
  assert.doesNotThrow(() => stopMediaStream(null))
})

test("an unavailable preferred camera falls back to video only", async t => {
  const requests = []
  const stream = {}
  const getUserMedia = async constraints => {
    requests.push(constraints)
    if (requests.length === 1) throw Object.assign(new Error(), { name: "OverconstrainedError" })
    return stream
  }
  setGlobal(t, "navigator", { mediaDevices: { getUserMedia } })
  assert.equal(await requestCameraStream({ deviceId: "rear" }), stream)
  assert.deepEqual(requests[0].video.deviceId, { exact: "rear" })
  assert.equal(requests[0].audio, false)
  assert.deepEqual(requests[1], { video: true, audio: false })
})

test("stalled playback times out and detaches its abort handler", async () => {
  const { signal } = new AbortController()
  const video = { play: () => new Promise(() => {}) }
  await assert.rejects(playVideo(video, signal, 10), /too long to start/)
  assert.equal(getEventListeners(signal, "abort").length, 0)
})

test("readiness events do not fork polling and successful readiness cleans everything", async t => {
  const frames = installAnimationFrames(t)
  const video = new Video()
  const controller = new AbortController()
  const ready = waitForVideoReady(video, { signal: controller.signal })
  assert.equal(frames.size, 1)
  for (const event of ["loadedmetadata", "loadeddata", "canplay", "playing", "resize"]) {
    video.dispatchEvent(new Event(event))
    assert.equal(frames.size, 1, `${event} preserves a single scheduled frame`)
  }
  video.ready()
  video.dispatchEvent(new Event("loadeddata"))
  await ready
  assert.equal(frames.size, 0)
  assertNoVideoListeners(video)
  assert.equal(getEventListeners(controller.signal, "abort").length, 0)
})

test("readiness deadline expires even when animation frames never run", async t => {
  const frames = installAnimationFrames(t)
  const video = new Video()
  await assert.rejects(waitForVideoReady(video, { timeoutMs: 10 }), /Camera not ready/)
  assert.equal(frames.size, 0)
  assertNoVideoListeners(video)
})

test("aborting readiness cancels its work and permits a clean retry", async t => {
  const frames = installAnimationFrames(t)
  const video = new Video()
  const controller = new AbortController()
  const ready = waitForVideoReady(video, { signal: controller.signal })
  controller.abort()
  await assert.rejects(ready, { name: "AbortError" })
  assert.equal(frames.size, 0)
  assertNoVideoListeners(video)
  assert.equal(getEventListeners(controller.signal, "abort").length, 0)
  await waitForVideoReady(video.ready())
  await assert.rejects(waitForVideoReady(video, { signal: controller.signal }), { name: "AbortError" })
  assertNoVideoListeners(video)
})

test("video errors reject promptly and remove readiness callbacks", async t => {
  const frames = installAnimationFrames(t)
  const video = new Video()
  const ready = waitForVideoReady(video)
  video.dispatchEvent(new Event("error"))
  await assert.rejects(ready, /Video stream failed to load/)
  assert.equal(frames.size, 0)
  assertNoVideoListeners(video)
})

test("readiness works without RAF and rejects missing or invalid video dimensions", async t => {
  setGlobal(t, "requestAnimationFrame", undefined)
  setGlobal(t, "cancelAnimationFrame", undefined)
  const video = new Video()
  const ready = waitForVideoReady(video)
  video.ready()
  video.dispatchEvent(new Event("canplay"))
  await ready
  assertNoVideoListeners(video)
  await assert.rejects(waitForVideoReady(null), /Video element not available/)
  for (const width of [0, -1, NaN, Infinity]) {
    await assert.rejects(waitForVideoReady(new Video().ready(width, 720), { timeoutMs: 0 }), /Camera not ready/)
  }
})

test("capture fits landscape, portrait and small sources without cropping or upscaling", async t => {
  const { canvas, operations, blob } = installCanvas(t)
  const cases = [
    [3840, 2160, {}, 1920, 1080],
    [2160, 3840, {}, 608, 1080],
    [4032, 3024, { maxWidth: 1600, maxHeight: 1200 }, 1600, 1200],
    [640, 480, {}, 640, 480],
    [1080, 1920, { maxWidth: 360.9, maxHeight: 640.9 }, 360, 640],
    [10000, 1, { maxWidth: 100, maxHeight: 100 }, 100, 1],
  ]
  for (const [sourceWidth, sourceHeight, options, expectedWidth, expectedHeight] of cases) {
    const video = new Video().ready(sourceWidth, sourceHeight)
    assert.equal(await captureVideoFrame(video, options), blob)
    assert.equal(canvas.width, expectedWidth)
    assert.equal(canvas.height, expectedHeight)
    assert.deepEqual(operations.at(-1), ["drawImage", video, 0, 0, expectedWidth, expectedHeight])
  }
  assert.ok(operations.every(operation => operation[0] === "drawImage"), "capture is unmirrored by default")
})

test("mirrored capture applies the same horizontal flip as the preview", async t => {
  const { operations } = installCanvas(t)
  const video = new Video().ready(640, 480)
  await captureVideoFrame(video, { mirror: true })
  assert.deepEqual(operations, [
    ["translate", 640, 0],
    ["scale", -1, 1],
    ["drawImage", video, 0, 0, 640, 480],
  ])
})

test("capture rejects invalid output bounds before creating a canvas", async t => {
  const fixture = installCanvas(t)
  for (const maxWidth of [0, -1, NaN, Infinity, "640"]) {
    await assert.rejects(captureVideoFrame(new Video().ready(), { maxWidth }), /Photo dimensions/)
  }
  await assert.rejects(captureVideoFrame(new Video().ready(), { maxHeight: 0 }), /Photo dimensions/)
  assert.equal(fixture.created, 0)
})

test("canceling between readiness and drawing cannot produce a stale photo", async t => {
  const fixture = installCanvas(t)
  const controller = new AbortController()
  const capture = captureVideoFrame(new Video().ready(), { signal: controller.signal })
  controller.abort()
  await assert.rejects(capture, { name: "AbortError" })
  assert.equal(fixture.created, 0)
})

test("canceling an encoder rejects immediately and ignores late callbacks", async t => {
  let encodeCallback
  let fallbackCalls = 0
  installCanvas(t, {
    toBlob: callback => { encodeCallback = callback },
    toDataURL: () => { fallbackCalls += 1; return "data:," },
  })
  const controller = new AbortController()
  const capture = captureVideoFrame(new Video().ready(), { signal: controller.signal })
  await Promise.resolve()
  assert.equal(typeof encodeCallback, "function")
  controller.abort()
  await assert.rejects(capture, { name: "AbortError" })
  encodeCallback(null)
  assert.equal(fallbackCalls, 0)
  assert.equal(getEventListeners(controller.signal, "abort").length, 0)
})

test("an encoder that never calls back has a bounded processing deadline", async t => {
  installCanvas(t, { toBlob: () => {} })
  const controller = new AbortController()
  await assert.rejects(captureVideoFrame(new Video().ready(), { timeoutMs: 10, signal: controller.signal }), /processing took too long/)
  assert.equal(getEventListeners(controller.signal, "abort").length, 0)
})

test("null, empty and unsupported blob encoding use a valid data URL fallback", async t => {
  const { canvas } = installCanvas(t)
  for (const blob of [null, new Blob([])]) {
    canvas.toBlob = callback => queueMicrotask(() => callback(blob))
    const result = await captureVideoFrame(new Video().ready())
    assert.equal(result.type, "image/jpeg")
    assert.equal(await result.text(), "photo")
  }
  canvas.toBlob = undefined
  assert.equal(await (await captureVideoFrame(new Video().ready())).text(), "photo")
})

test("canvas failures and empty fallback results become actionable capture errors", async t => {
  const { canvas, context } = installCanvas(t)
  canvas.toBlob = callback => queueMicrotask(() => callback(null))
  canvas.toDataURL = () => "data:,"
  await assert.rejects(captureVideoFrame(new Video().ready()), /Unable to encode/)
  canvas.toBlob = () => { throw new Error("Encoder unavailable") }
  await assert.rejects(captureVideoFrame(new Video().ready()), /Unable to encode/)
  context.drawImage = () => { throw new Error("Source detached") }
  await assert.rejects(captureVideoFrame(new Video().ready()), /Unable to capture a frame/)
  canvas.getContext = () => null
  await assert.rejects(captureVideoFrame(new Video().ready()), /Unable to capture a photo/)
  globalThis.document = undefined
  await assert.rejects(captureVideoFrame(new Video().ready()), /only available in a browser/)
})

test("permission and availability errors explain a useful recovery action", () => {
  assert.match(getCameraErrorMessage({ name: "NotAllowedError" }), /Allow camera access/)
  assert.match(getCameraErrorMessage({ name: "NotReadableError" }), /Close other apps/)
  assert.match(getCameraErrorMessage({ name: "NotFoundError" }), /choose an image/)
  assert.match(getCameraErrorMessage({ name: "SecurityError" }), /HTTPS/)
  assert.match(getCameraErrorMessage({ name: "OverconstrainedError" }), /switching cameras/)
  assert.match(getCameraErrorMessage({ name: "AbortError" }), /opening the camera again/)
  assert.match(getCameraErrorMessage({ message: "   " }), /Unable to access the camera/)
  assert.equal(getCameraErrorMessage({ message: "A useful browser error" }), "A useful browser error")
})
