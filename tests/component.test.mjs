import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import test, { after } from "node:test"
import { Window } from "happy-dom"
import { rollup } from "rollup"
import sveltePlugin from "rollup-plugin-svelte"

// Mount the actual component with the same native Svelte 5 compilation as the
// release bundle. Only the browser/device and Budibase form APIs are simulated.
const window = new Window({ url: "https://camera.test" })
for (const key of ["window", "document", "location", "navigator", "Node", "Text", "Comment", "Document", "DocumentFragment", "Element", "HTMLElement", "SVGElement", "HTMLMediaElement", "HTMLVideoElement", "HTMLDialogElement", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "MutationObserver"]) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: key === "window" ? window : window[key] })
}
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window)
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window)
globalThis.getComputedStyle = window.getComputedStyle.bind(window)
window.HTMLMediaElement.prototype.play = async function () {}
window.HTMLMediaElement.prototype.pause = function () {}
const videoSources = new WeakMap()
Object.defineProperty(window.HTMLMediaElement.prototype, "srcObject", {
  configurable: true,
  get() { return videoSources.get(this) || null },
  set(value) { videoSources.set(this, value) },
})

const root = fileURLToPath(new URL("../", import.meta.url))
const temporary = await mkdtemp(join(root, "node_modules", ".camera-component-test-"))
const bundle = await rollup({
  input: fileURLToPath(new URL("./ComponentHarness.svelte", import.meta.url)),
  external: id => id === "svelte" || id.startsWith("svelte/"),
  plugins: [sveltePlugin({ emitCss: false })],
})
await bundle.write({ file: join(temporary, "component.mjs"), format: "es" })
await bundle.close()
const [{ default: Component }, { mount, unmount, flushSync, tick }, { writable }] = await Promise.all([
  import(pathToFileURL(join(temporary, "component.mjs"))),
  import("svelte"),
  import("svelte/store"),
])
after(async () => {
  await window.happyDOM.close()
  await rm(temporary, { recursive: true, force: true })
})

const settle = async () => {
  for (let pass = 0; pass < 4; pass += 1) {
    flushSync()
    await tick()
  }
}

const deferred = () => {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

const mediaStream = () => {
  const track = new window.EventTarget()
  track.readyState = "live"
  track.stops = 0
  track.stop = () => { track.stops += 1; track.readyState = "ended" }
  track.getSettings = () => ({ deviceId: "test-camera", facingMode: "environment" })
  return { track, getTracks: () => [track], getVideoTracks: () => [track] }
}

const fixture = async (t, options = {}) => {
  const target = document.createElement("div")
  document.body.appendChild(target)
  const registrations = []
  const uploads = []
  const mediaRequests = []
  const formStep = writable(1)
  const builder = writable({ inBuilder: !!options.inBuilder })
  const formApi = {
    registerField(...args) {
      const [field] = args
      const record = { args, unsubscribed: 0, deregistered: 0, values: [], lastSubscriber: null }
      let lastUpdate = Date.now()
      const defaultValue = []
      const fieldApi = {
        deregister: () => record.deregistered += 1,
        setValue(value) {
          record.values.push(value)
          record.update({ value, lastUpdate: ++lastUpdate })
          options.afterSetValue?.(record)
        },
        reset: () => record.update({ value: state.fieldState.defaultValue, error: null, lastUpdate: ++lastUpdate }),
      }
      let state = {
        fieldApi,
        fieldSchema: { type: options.fieldType || "attachment" },
        fieldState: { fieldId: `field-${field}`, value: defaultValue, defaultValue, lastUpdate, readonly: false, disabled: false, ...options.fieldState },
      }
      const store = writable(options.delayedRegistration ? {} : state)
      record.update = changes => {
        // Budibase keeps both object identities when setting or resetting a field.
        Object.assign(state.fieldState, changes)
        store.set(state)
      }
      record.reset = ({ sameTimestamp = false } = {}) => {
        if (sameTimestamp) {
          record.update({ value: state.fieldState.defaultValue, error: null })
        } else {
          fieldApi.reset()
        }
      }
      record.snapshot = () => state
      record.subscribe = subscriber => {
        record.lastSubscriber = subscriber
        const unsubscribe = store.subscribe(subscriber)
        return () => { record.unsubscribed += 1; unsubscribe() }
      }
      registrations.push(record)
      return record
    },
  }
  const context = new Map([
    ["sdk", {
      builderStore: builder,
      styleable: () => ({}),
      API: { uploadAttachment: (...args) => { uploads.push(args); return options.upload?.(...args) ?? Promise.resolve([]) } },
    }],
    ["component", writable({ styles: {} })],
    ["field-group", { labelPosition: options.labelPosition || "above" }],
    ["form", { formApi, dataSource: options.dataSource || { type: "table", tableId: "test-table" } }],
    ["form-step", formStep],
  ])
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: constraints => {
        mediaRequests.push(constraints)
        return options.getUserMedia?.(constraints) ?? Promise.resolve(mediaStream())
      },
      enumerateDevices: async () => options.devices || [{ kind: "videoinput", deviceId: "test-camera" }],
      addEventListener() {},
      removeEventListener() {},
    },
  })
  const component = mount(Component, { target, context, props: options.props })
  await settle()
  let disposed = false
  const dispose = async () => {
    if (disposed) return
    disposed = true
    await unmount(component)
    target.remove()
    await settle()
  }
  t.after(dispose)
  const button = label => [...target.querySelectorAll("button")].find(element => element.getAttribute("aria-label") === label || element.textContent.trim() === label)
  const click = async label => {
    const element = button(label)
    assert(element, `Expected ${label} button`)
    assert(!element.disabled, `${label} button should be enabled`)
    element.click()
    await settle()
  }
  const choose = async (
    files = [new File(["sample"], "room.jpg", { type: "image/jpeg" })],
    input = target.querySelector("input[type=file]")
  ) => {
    Object.defineProperty(input, "files", { configurable: true, value: files })
    input.dispatchEvent(new window.Event("change", { bubbles: true }))
    await settle()
  }
  return { target, button, click, choose, dispose, component, registrations, uploads, mediaRequests, formStep, builder }
}

test("synchronous initial field registration immediately enables camera and picker", async t => {
  const app = await fixture(t)
  assert.equal(app.registrations.length, 1)
  assert.deepEqual(app.registrations[0].args, ["photos", "attachment", [], false, false, undefined, 1])
  assert.equal(app.button("Open camera").disabled, false)
  assert.equal(app.button("Upload").disabled, false)
  assert.equal(app.mediaRequests.length, 0, "Mount must not request the camera")
  app.registrations[0].update({ error: "Please add a photo" })
  await settle()
  assert.match(app.target.textContent, /Please add a photo/)
  assert.equal(app.button("Open camera").getAttribute("aria-describedby"), "field-photos-camera-error")
})

test("delayed field state enables editing when its registration subscription resolves", async t => {
  const app = await fixture(t, { delayedRegistration: true })
  assert.equal(app.button("Open camera").disabled, true)
  app.registrations[0].update({})
  await settle()
  assert.equal(app.button("Open camera").disabled, false)
  assert.equal(app.target.querySelector("input[type=file]").multiple, true)
})

test("a picker opened before a reset or rebind cannot upload into the new field", async t => {
  const photo = { name: "room.jpg", url: "/room.jpg" }
  const app = await fixture(t, { upload: async () => [photo] })
  for (const change of [() => app.registrations[0].reset(), () => app.component.changeField("other")]) {
    await app.click("Upload")
    const original = app.target.querySelector("input[type=file]")
    change()
    await settle()
    await app.choose(undefined, original)
    assert.equal(app.uploads.length, 0)
  }
  await app.choose()
  assert.deepEqual(app.registrations.map(field => field.values), [[], [[photo]]])
})

test("replacing a field closes its preview even when the next field has a photo at the same index", async t => {
  const oldPhoto = { name: "old.jpg", url: "/old.jpg" }
  const newPhoto = { name: "new.jpg", url: "/new.jpg" }
  const app = await fixture(t, { fieldState: { value: [oldPhoto] } })
  await app.click("Preview old.jpg")
  assert.equal(app.target.querySelector("dialog").open, true)
  app.registrations[0].update({ value: [newPhoto] })
  await settle()
  assert.equal(app.target.querySelector("dialog").open, false)
  await app.click("Preview new.jpg")
  assert.equal(app.target.querySelector("dialog img").alt, "new.jpg")
})

test("a single attachment replaces the empty SDK array and clears to null on removal", async t => {
  const photo = { name: "room.jpg", url: "/room.jpg" }
  const app = await fixture(t, { fieldType: "attachment_single", upload: async () => [photo] })
  assert.equal(app.target.querySelector("input[type=file]").multiple, false)
  await app.choose()
  await app.click("Remove room.jpg")
  assert.deepEqual(app.registrations[0].values, [photo, null])
})

test("page hide invalidates the picker and prevents pending work on a restored page", async t => {
  const upload = deferred()
  const app = await fixture(t, { upload: () => upload.promise })
  const original = app.target.querySelector("input[type=file]")
  await app.choose()
  window.dispatchEvent(new window.Event("pagehide"))
  await settle()
  upload.resolve([{ name: "room.jpg", url: "/room.jpg" }])
  await app.choose(undefined, original)
  assert.equal(app.uploads.length, 1)
  assert.deepEqual(app.registrations[0].values, [])
  assert.equal(app.button("Open camera").disabled, false)
})

test("field and form-step changes replace registrations and ignore callbacks from old fields", async t => {
  const app = await fixture(t)
  const original = app.registrations[0]
  app.component.changeField("otherPhotos")
  await settle()
  assert.equal(app.registrations.length, 2)
  assert.equal(original.unsubscribed, 1)
  assert.equal(original.deregistered, 1)
  assert.equal(app.registrations[1].args[0], "otherPhotos")
  original.lastSubscriber({ ...original.snapshot(), fieldState: { disabled: true, value: [] } })
  await settle()
  assert.equal(app.button("Open camera").disabled, false)
  app.formStep.set(2)
  await settle()
  assert.equal(app.registrations.length, 3)
  assert.equal(app.registrations[1].unsubscribed, 1)
  assert.equal(app.registrations[1].deregistered, 1)
  assert.equal(app.registrations[2].args[6], 2)
  await app.dispose()
  assert.equal(app.registrations[2].deregistered, 1)
  assert.equal(app.registrations[2].unsubscribed, 1)
})

test("closing a pending permission request releases its eventual stream", async t => {
  const permission = deferred()
  const stream = mediaStream()
  const app = await fixture(t, { getUserMedia: () => permission.promise })
  await app.click("Open camera")
  assert.equal(app.mediaRequests[0].audio, false)
  await app.click("Close camera")
  assert.equal(app.target.querySelector("video"), null, "Close must restore idle before permission resolves")
  assert.equal(app.button("Open camera").disabled, false)
  permission.resolve(stream)
  await settle()
  assert.equal(stream.track.stops, 1)
  assert.equal(app.target.querySelector("video"), null)
  assert.equal(app.button("Open camera").disabled, false)
})

test("Escape can close the camera immediately while permission is pending", async t => {
  const permission = deferred()
  const stream = mediaStream()
  const app = await fixture(t, { getUserMedia: () => permission.promise })
  app.button("Open camera").focus()
  await app.click("Open camera")
  assert.equal(document.activeElement?.getAttribute("aria-label"), "Close camera")
  document.activeElement.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
  await settle()
  assert.equal(document.activeElement, app.button("Open camera"))
  permission.resolve(stream)
  await settle()
  assert.equal(stream.track.stops, 1)
})

test("rebinding while camera permission is pending releases the old field's stream", async t => {
  const permission = deferred()
  const stream = mediaStream()
  const app = await fixture(t, { getUserMedia: () => permission.promise })
  await app.click("Open camera")
  app.component.changeField("otherPhotos")
  await settle()
  permission.resolve(stream)
  await settle()
  assert.equal(stream.track.stops, 1)
  assert.equal(app.target.querySelector("video"), null)
  assert.equal(app.button("Open camera").disabled, false)
})

test("permission failure is recoverable and a live camera stops on close", async t => {
  const stream = mediaStream()
  let attempts = 0
  const app = await fixture(t, {
    getUserMedia: async () => {
      if (++attempts === 1) throw Object.assign(new Error("Denied"), { name: "NotAllowedError" })
      return stream
    },
  })
  await app.click("Open camera")
  assert.match(app.target.textContent, /Allow camera access/)
  await app.click("Open camera")
  assert(app.target.querySelector("video"), app.target.textContent)
  assert.equal(app.target.querySelector("video").srcObject, stream)
  assert.equal(app.button("Take photo").disabled, false)
  await app.click("Close camera")
  assert.equal(stream.track.stops, 1)
  assert.equal(document.activeElement, app.button("Open camera"))
})

test("upload completion cannot write to a field after rebinding", async t => {
  const upload = deferred()
  const app = await fixture(t, { upload: () => upload.promise })
  await app.choose()
  assert.equal(app.uploads.length, 1)
  assert.equal(app.uploads[0][0], "test-table")
  app.component.changeField("otherPhotos")
  await settle()
  upload.resolve([{ name: "room.jpg", url: "https://camera.test/room.jpg" }])
  await settle()
  assert.deepEqual(app.registrations.map(record => record.values), [[], []])
  assert.doesNotMatch(app.target.textContent, /Photo added/)
  assert.equal(app.button("Open camera").disabled, false)
})

test("a cancelled upload finishing during its replacement cannot clear the new request", async t => {
  const first = deferred()
  const second = deferred()
  const attachment = { name: "room.jpg", url: "https://camera.test/room.jpg" }
  let attempts = 0
  const app = await fixture(t, { upload: () => ++attempts === 1 ? first.promise : second.promise })
  await app.choose()
  await app.click("Cancel")
  await app.choose()
  first.resolve([attachment])
  await settle()
  assert.deepEqual(app.registrations[0].values, [])
  assert(app.button("Cancel"))
  assert.equal(app.button("Open camera").disabled, true)
  second.resolve([attachment])
  await settle()
  assert.deepEqual(app.registrations[0].values, [[attachment]])
  assert.match(app.target.textContent, /Photo added/)
})

test("failed uploads retain the selected files for retry and append to existing attachments", async t => {
  const existing = { name: "existing.jpg", url: "https://camera.test/existing.jpg" }
  const added = { name: "room.jpg", url: "https://camera.test/room.jpg" }
  let attempts = 0
  const app = await fixture(t, {
    fieldState: { value: [existing] },
    dataSource: { type: "viewV2", id: "test-view" },
    upload: async () => { if (++attempts === 1) throw new Error("Offline"); return [added] },
  })
  await app.choose()
  assert.match(app.target.textContent, /Upload failed/)
  assert.equal(document.activeElement?.textContent.trim(), "Retry")
  assert.deepEqual(app.registrations[0].values, [])
  await app.click("Retry")
  assert.equal(app.uploads[0][0], "test-view")
  assert.equal(app.uploads[0][1].get("file"), app.uploads[1][1].get("file"), "Retry must use the retained file")
  assert.deepEqual(app.registrations[0].values, [[existing, added]])
  assert.equal(document.activeElement?.textContent.trim(), "Upload")
})

test("a pending upload offers keyboard cancellation without stealing focus on completion", async t => {
  const pending = deferred()
  const app = await fixture(t, { upload: () => pending.promise })
  const otherField = document.createElement("input")
  app.target.appendChild(otherField)
  app.button("Upload").focus()
  await app.choose()
  assert.equal(document.activeElement?.textContent.trim(), "Cancel")
  otherField.focus()
  pending.resolve([{ name: "room.jpg", url: "/room.jpg" }])
  await settle()
  assert.equal(document.activeElement, otherField)
  assert.match(app.target.textContent, /Photo added/)
})

test("a partial batch with a missing attachment cannot report success or change the form", async t => {
  const first = { name: "first.jpg", url: "/first.jpg" }
  const second = { name: "second.jpg", url: "/second.jpg" }
  let attempt = 0
  const app = await fixture(t, { upload: async () => ++attempt === 1 ? [first, null] : [first, second] })
  await app.choose([first, second].map(file => new File(["photo"], file.name, { type: "image/jpeg" })))
  assert.deepEqual(app.registrations[0].values, [])
  assert.doesNotMatch(app.target.textContent, /photos added/)
  await app.click("Retry")
  assert.deepEqual(app.registrations[0].values, [[first, second]])
  assert.match(app.target.textContent, /2 photos added/)
})

test("making a live field read-only releases the camera and prevents new uploads", async t => {
  const stream = mediaStream()
  const app = await fixture(t, { getUserMedia: async () => stream })
  await app.click("Open camera")
  assert.equal(app.button("Take photo").disabled, false)
  app.registrations[0].update({ readonly: true })
  await settle()
  assert.equal(stream.track.stops, 1)
  assert.match(app.target.textContent, /No photos/)
  assert.equal(app.button("Open camera"), undefined)
  assert.equal(app.button("Upload"), undefined)
  await app.choose()
  assert.equal(app.uploads.length, 0)
})

test("two camera clicks in the same event turn request permission only once", async t => {
  const permission = deferred()
  const stream = mediaStream()
  const app = await fixture(t, { getUserMedia: () => permission.promise })
  const open = app.button("Open camera")
  open.click()
  open.click()
  await settle()
  assert.equal(app.mediaRequests.length, 1)
  await app.click("Close camera")
  permission.resolve(stream)
  await settle()
  assert.equal(stream.track.stops, 1)
})

test("closing during stalled video playback releases the device and ignores late playback", async t => {
  const playback = deferred()
  const originalPlay = window.HTMLMediaElement.prototype.play
  window.HTMLMediaElement.prototype.play = () => playback.promise
  t.after(() => window.HTMLMediaElement.prototype.play = originalPlay)
  const stream = mediaStream()
  const app = await fixture(t, { getUserMedia: async () => stream })
  await app.click("Open camera")
  assert.match(app.target.textContent, /Opening camera/)
  assert.equal(app.target.querySelector("video").srcObject, stream)
  await app.click("Close camera")
  assert.equal(app.target.querySelector("video"), null)
  assert.equal(stream.track.stops, 1)
  playback.resolve()
  await settle()
  assert.equal(stream.track.stops, 1)
  assert.equal(app.target.querySelector("video"), null)
  assert.equal(app.button("Open camera").disabled, false)
})

test("switching camera releases the old device and only responds to the current track ending", async t => {
  const first = mediaStream()
  const second = mediaStream()
  const devices = ["test-camera", "front"].map(deviceId => ({ kind: "videoinput", deviceId }))
  const app = await fixture(t, {
    devices,
    getUserMedia: async ({ video }) => video.deviceId ? second : first,
  })
  await app.click("Open camera")
  await app.click("Switch camera")
  assert.deepEqual(app.mediaRequests[1].video.deviceId, { exact: "front" })
  assert.equal(first.track.stops, 1)
  first.track.dispatchEvent(new window.Event("ended"))
  await settle()
  assert.equal(app.target.querySelector("video").srcObject, second)
  second.track.dispatchEvent(new window.Event("ended"))
  await settle()
  assert.match(app.target.textContent, /Camera disconnected/)
  assert.equal(app.target.querySelector("video"), null)
  assert.equal(second.track.stops, 1)
})

test("closing a camera prevents a late constraints failure from opening a fallback device", async t => {
  const permission = deferred()
  const app = await fixture(t, { getUserMedia: () => permission.promise })
  await app.click("Open camera")
  await app.click("Close camera")
  permission.reject(Object.assign(new Error(), { name: "OverconstrainedError" }))
  await settle()
  assert.equal(app.mediaRequests.length, 1)
  assert.equal(app.target.querySelector('[role="alert"]'), null)
})

test("unmounting during permission and upload requests prevents late device or form changes", async t => {
  const permission = deferred()
  const stream = mediaStream()
  const camera = await fixture(t, { getUserMedia: () => permission.promise })
  await camera.click("Open camera")
  await camera.dispose()
  permission.resolve(stream)
  await settle()
  assert.equal(stream.track.stops, 1)

  const upload = deferred()
  const app = await fixture(t, { upload: () => upload.promise })
  await app.choose()
  await app.dispose()
  upload.resolve([{ name: "room.jpg", url: "https://camera.test/room.jpg" }])
  await settle()
  assert.deepEqual(app.registrations[0].values, [])
  assert.equal(app.registrations[0].unsubscribed, 1)
})

test("disabling a field during upload prevents its result from modifying the form", async t => {
  const upload = deferred()
  const app = await fixture(t, { upload: () => upload.promise })
  await app.choose()
  app.registrations[0].update({ disabled: true })
  await settle()
  upload.resolve([{ name: "room.jpg", url: "https://camera.test/room.jpg" }])
  await settle()
  assert.deepEqual(app.registrations[0].values, [])
  assert.equal(app.button("Open camera").disabled, true)
  assert.equal(app.button("Upload").disabled, true)
  app.registrations[0].update({ disabled: false })
  await settle()
  assert.equal(app.button("Open camera").disabled, false)
})

test("the builder never requests camera access or accepts file uploads", async t => {
  const app = await fixture(t, { inBuilder: true })
  assert.equal(app.button("Open camera").disabled, true)
  assert.equal(app.button("Upload").disabled, true)
  await app.choose()
  assert.equal(app.uploads.length, 0)
  assert.equal(app.mediaRequests.length, 0)
})

const takePhoto = async (t, app) => {
  const canvasPrototype = window.HTMLCanvasElement.prototype
  const originalGetContext = canvasPrototype.getContext
  const originalToBlob = canvasPrototype.toBlob
  canvasPrototype.getContext = () => ({ drawImage() {}, translate() {}, scale() {} })
  canvasPrototype.toBlob = callback => queueMicrotask(() => callback(new Blob(["jpeg"], { type: "image/jpeg" })))
  t.after(() => {
    canvasPrototype.getContext = originalGetContext
    canvasPrototype.toBlob = originalToBlob
  })
  await app.click("Open camera")
  const video = app.target.querySelector("video")
  for (const [key, value] of Object.entries({ readyState: 2, videoWidth: 1280, videoHeight: 720 })) {
    Object.defineProperty(video, key, { configurable: true, value })
  }
  await app.click("Take photo")
}

test("capture releases the camera and waits for review before uploading and updating the form", async t => {
  const stream = mediaStream()
  const upload = deferred()
  const attachment = { name: "captured.jpg", url: "https://camera.test/captured.jpg" }
  const app = await fixture(t, { getUserMedia: async () => stream, upload: () => upload.promise })
  await takePhoto(t, app)
  assert.equal(stream.track.stops, 1)
  assert.equal(app.target.querySelector("video"), null)
  assert.match(app.target.querySelector("img.media").src, /^blob:/)
  assert.equal(app.button("Use photo").disabled, false)
  assert.equal(document.activeElement, app.button("Use photo"))
  assert.equal(app.uploads.length, 0, "Capture must not upload before the review is accepted")
  assert.deepEqual(app.registrations[0].values, [])
  await app.click("Use photo")
  assert.equal(app.uploads.length, 1)
  const file = app.uploads[0][1].get("file")
  assert.equal(file.type, "image/jpeg")
  assert.match(file.name, /^photo-.*\.jpg$/)
  assert.equal(file.size, 4)
  assert.deepEqual(app.registrations[0].values, [])
  upload.resolve([attachment])
  await settle()
  assert.deepEqual(app.registrations[0].values, [[attachment]])
  assert.equal(app.target.querySelector("img.media"), null)
  assert.equal(app.button("Open camera").disabled, false)
  assert.equal(document.activeElement, app.button("Open camera"))
})

test("a failed capture upload replaces Use photo with one retry for the same file", async t => {
  const attachment = { name: "captured.jpg", url: "/captured.jpg" }
  let attempts = 0
  const app = await fixture(t, {
    upload: async () => {
      if (++attempts === 1) throw new Error("Offline")
      return [attachment]
    },
  })
  await takePhoto(t, app)
  await app.click("Use photo")
  assert.equal(app.button("Use photo"), undefined)
  assert.equal([...app.target.querySelectorAll("button")].filter(b => b.textContent.trim() === "Retry").length, 1)
  assert.equal(document.activeElement, app.button("Retry"))
  await app.click("Retry")
  assert.equal(app.uploads[0][1].get("file"), app.uploads[1][1].get("file"))
  assert.deepEqual(app.registrations[0].values, [[attachment]])
  assert.equal(document.activeElement, app.button("Open camera"))
})

test("choosing an invalid file clears an earlier success message without uploading it", async t => {
  const attachment = { name: "room.jpg", url: "https://camera.test/room.jpg" }
  const app = await fixture(t, { upload: async () => [attachment] })
  await app.choose()
  assert.match(app.target.textContent, /Photo added/)
  await app.choose([new File(["notes"], "notes.txt", { type: "text/plain" })])
  assert.match(app.target.textContent, /Choose image files only/)
  assert.doesNotMatch(app.target.textContent, /Photo added/)
  assert.equal(app.uploads.length, 1)
  assert.deepEqual(app.registrations[0].values, [[attachment]])
})

test("field, gallery and preview inherit contrasting host theme colors and fonts", async t => {
  const colors = [
    { text: "rgb(40, 45, 50)", surface: "rgb(250, 251, 252)", font: '"Inter", sans-serif' },
    { text: "rgb(220, 225, 230)", surface: "rgb(30, 35, 40)", font: '"Source Sans 3", sans-serif' },
  ]
  for (const theme of colors) {
    const app = await fixture(t, {
      fieldState: { value: [{ name: "room.jpg", url: "https://camera.test/room.jpg" }] },
    })
    await app.click("Preview room.jpg")
    // The surrounding app supplies these values. Applying contrasting themes
    // catches fixed light colors and broken font inheritance in the open preview.
    app.target.style.fontFamily = theme.font
    for (const [property, value] of Object.entries({
      "--spectrum-alias-text-color": theme.text,
      "--spectrum-alias-background-color-default": theme.surface,
      "--spectrum-global-color-gray-50": theme.surface,
      "--spectrum-global-color-gray-200": theme.surface,
      "--spectrum-global-color-gray-700": theme.text,
    })) app.target.style.setProperty(property, value)
    await settle()
    for (const selector of [".camera-field", ".gallery", ".lightbox"]) {
      const element = app.target.querySelector(selector)
      assert(element, `Expected ${selector}`)
      const style = getComputedStyle(element)
      assert.equal(style.color, theme.text, `${selector} should follow the host text color`)
      assert.equal(style.fontFamily, getComputedStyle(app.target).fontFamily, `${selector} should follow the host font`)
    }
    const field = getComputedStyle(app.target.querySelector(".camera-field"))
    assert.ok(["", "transparent", "rgba(0, 0, 0, 0)"].includes(field.backgroundColor))
    assert.equal(getComputedStyle(app.button("Open camera")).fontFamily, field.fontFamily)
    assert.equal(getComputedStyle(app.target.querySelector(".lightbox")).backgroundColor, theme.surface)
    await app.dispose()
  }
})

test("resetting an empty form cancels a pending upload and ignores its late result", async t => {
  const pending = deferred()
  const attachment = { name: "room.jpg", url: "https://camera.test/room.jpg" }
  let attempts = 0
  const app = await fixture(t, { upload: () => ++attempts === 1 ? pending.promise : Promise.resolve([attachment]) })
  const field = app.registrations[0]
  const originalState = field.snapshot()
  const originalFieldState = originalState.fieldState
  const originalTimestamp = originalFieldState.lastUpdate
  await app.choose()
  field.reset({ sameTimestamp: true })
  await settle()
  assert.equal(field.snapshot(), originalState, "The SDK retains the field store object")
  assert.equal(field.snapshot().fieldState, originalFieldState, "The SDK mutates fieldState in place")
  assert.equal(field.snapshot().fieldState.lastUpdate, originalTimestamp, "Reset can occur within the same clock millisecond")
  assert.equal(app.button("Open camera").disabled, false)
  assert.equal(app.target.querySelector(".upload-progress"), null)
  pending.resolve([attachment])
  await settle()
  assert.deepEqual(field.values, [])
  assert.equal(field.snapshot().fieldState.value, field.snapshot().fieldState.defaultValue)
  assert.doesNotMatch(app.target.textContent, /Photo added/)
  await app.choose()
  assert.deepEqual(field.values, [[attachment]], "The original registration remains usable after a reset")
  assert.match(app.target.textContent, /Photo added/)
  assert.equal(app.registrations.length, 1)
})

test("resetting a form stops a live camera even when its field is already empty", async t => {
  const stream = mediaStream()
  const app = await fixture(t, { getUserMedia: async () => stream })
  const field = app.registrations[0]
  const originalValue = field.snapshot().fieldState.value
  await app.click("Open camera")
  field.reset()
  await settle()
  assert.equal(field.snapshot().fieldState.value, originalValue, "An empty reset can preserve the value reference")
  assert.equal(stream.track.stops, 1)
  assert.equal(app.target.querySelector("video"), null)
  assert.equal(app.button("Open camera").disabled, false)
})

test("resetting during camera permission releases the eventual camera stream", async t => {
  const permission = deferred()
  const stream = mediaStream()
  const app = await fixture(t, { getUserMedia: () => permission.promise })
  await app.click("Open camera")
  app.registrations[0].reset()
  await settle()
  assert.equal(app.target.querySelector("video"), null)
  permission.resolve(stream)
  await settle()
  assert.equal(stream.track.stops, 1)
  assert.equal(app.target.querySelector("video"), null)
  assert.equal(app.button("Open camera").disabled, false)
})

test("resetting a form discards the captured review and revokes its object URL", async t => {
  const revoke = t.mock.method(URL, "revokeObjectURL")
  const app = await fixture(t)
  await takePhoto(t, app)
  const previewUrl = app.target.querySelector("img.media").src
  app.registrations[0].reset()
  await settle()
  assert.equal(app.target.querySelector("img.media"), null)
  assert.equal(app.button("Use photo"), undefined)
  assert.equal(app.button("Open camera").disabled, false)
  assert.deepEqual(revoke.mock.calls.map(call => call.arguments), [[previewUrl]])
  assert.equal(app.uploads.length, 0)
  assert.deepEqual(app.registrations[0].values, [])
})

test("Escape inside an attachment preview preserves the camera behind the dialog", async t => {
  const stream = mediaStream()
  const app = await fixture(t, {
    getUserMedia: async () => stream,
    fieldState: { value: [{ name: "existing.jpg", url: "https://camera.test/existing.jpg" }] },
  })
  await app.click("Open camera")
  await app.click("Preview existing.jpg")
  const close = app.button("Close preview")
  close.focus()
  const escape = new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
  close.dispatchEvent(escape)
  await settle()
  assert.equal(escape.defaultPrevented, false, "Native Escape dismissal remains available")
  assert.equal(stream.track.stops, 0, "The parent camera must not intercept modal Escape")
  assert.equal(app.target.querySelector("video").srcObject, stream)
  await app.click("Close preview")
  await app.click("Close camera")
  assert.equal(stream.track.stops, 1)
})

test("resetting after a successful upload clears its gallery and success announcement", async t => {
  const attachment = { name: "room.jpg", url: "https://camera.test/room.jpg" }
  const app = await fixture(t, { upload: async () => [attachment] })
  await app.choose()
  assert.match(app.target.textContent, /Photo added/)
  assert(app.button("Preview room.jpg"))
  app.registrations[0].reset()
  await settle()
  assert.equal(app.target.querySelector(".gallery"), null)
  assert.doesNotMatch(app.target.textContent, /Photo added/)
  assert.equal(app.registrations[0].snapshot().fieldState.value, app.registrations[0].snapshot().fieldState.defaultValue)
  assert.equal(app.button("Open camera").disabled, false)
})

test("a reset triggered by another subscriber during our write wins over the uploaded value", async t => {
  const attachment = { name: "room.jpg", url: "https://camera.test/room.jpg" }
  const app = await fixture(t, {
    upload: async () => [attachment],
    afterSetValue: field => field.reset(),
  })
  await app.choose()
  const field = app.registrations[0]
  assert.deepEqual(field.values, [[attachment]], "The upload reaches the form's normal setter")
  assert.equal(field.snapshot().fieldState.value, field.snapshot().fieldState.defaultValue)
  assert.equal(app.target.querySelector(".gallery"), null, "The component must keep the newer reset value")
  assert.doesNotMatch(app.target.textContent, /Photo added/)
  assert.equal(app.button("Open camera").disabled, false)
})

test("the default field shows only Open camera and Upload", async t => {
  const app = await fixture(t)
  assert.equal(app.target.querySelector("label"), null)
  assert.equal(app.target.textContent.trim().replace(/\s+/g, " "), "Open camera Upload")
})

test("the empty field uses the app label and native actions without extra instructions", async t => {
  const app = await fixture(t, { props: { label: "Site visit", span: 3, compact: true, previewHeight: "240" } })
  assert.equal(app.target.textContent.trim().replace(/\s+/g, " "), "Site visit Open camera Upload")
  const field = app.target.querySelector(".camera-field")
  assert.equal(field.getAttribute("aria-label"), "Site visit")
  assert.equal(field.style.getPropertyValue("--camera-preview-height"), "240px")
  assert(field.closest(".spectrum-Form-item.span-3"))
  for (const name of ["Open camera", "Upload"]) {
    const button = app.button(name)
    assert(button.matches(".spectrum-Button.spectrum-Button--sizeS"))
    assert.equal(button.type, "button")
  }
  assert(app.button("Open camera").matches(".spectrum-Button--cta"))
  assert(app.button("Upload").matches(".spectrum-Button--secondary"))
})

test("an unlabelled camera stays in the field column beside other form labels", async t => {
  const app = await fixture(t, { props: { label: "" }, labelPosition: "left" })
  const label = app.target.querySelector(".spectrum-Form-itemLabel")
  assert.equal(label.getAttribute("aria-hidden"), "true")
  assert(label.nextElementSibling.classList.contains("spectrum-Form-itemField"))
  assert.equal(app.target.textContent.trim().replace(/\s+/g, " "), "Open camera Upload")
})

test("the gallery keeps file details in the preview and hides editing in read-only forms", async t => {
  const photo = { name: "front.jpg", url: "/front.jpg", size: 2048 }
  const app = await fixture(t, { fieldState: { readonly: true, value: [photo] } })
  assert.equal(app.target.textContent.trim(), "")
  assert.equal(app.button("Remove front.jpg"), undefined)
  assert.equal(app.button("Open camera"), undefined)
  await app.click("Preview front.jpg")
  assert.match(app.target.textContent, /front.jpg/)
  assert.match(app.target.textContent, /2 KB/)
  assert(app.target.querySelector("dialog a.spectrum-Link--secondary"))
  assert.equal(app.button("Next attachment"), undefined)
  await app.click("Close preview")
  app.registrations[0].update({ readonly: false })
  await settle()
  await app.click("Remove front.jpg")
  const announcement = app.target.querySelector('[role="status"]')
  assert.equal(announcement.textContent, "Photo removed.")
  assert.equal(getComputedStyle(announcement).position, "absolute")
  assert.equal(app.target.querySelector(".gallery"), null)
})
