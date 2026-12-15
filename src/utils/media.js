const DEFAULT_TIMEOUT_MS = 2500

const abortError = () => {
  const error = new Error("Camera operation cancelled.")
  error.name = "AbortError"
  return error
}

const throwIfAborted = signal => {
  if (signal?.aborted) {
    throw abortError()
  }
}

const getTimeout = value =>
  Number.isFinite(value) && value >= 0
    ? Math.min(value, 60000)
    : DEFAULT_TIMEOUT_MS

export const stopMediaStream = stream => {
  // One unavailable track must not prevent the other tracks from being released.
  for (const track of stream?.getTracks?.() || []) {
    try {
      track.stop()
    } catch (error) {
      // A browser may already have ended or detached a track.
    }
  }
}

export const enumerateVideoInputs = async () => {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
    return []
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    return devices.filter(device => device.kind === "videoinput")
  } catch (error) {
    return []
  }
}

export const requestCameraStream = async ({ deviceId, facingMode, signal }) => {
  throwIfAborted(signal)
  const video = { width: { ideal: 1920 }, height: { ideal: 1080 } }
  if (deviceId) video.deviceId = { exact: deviceId }
  else video.facingMode = { ideal: facingMode }

  try {
    return await navigator.mediaDevices.getUserMedia({ video, audio: false })
  } catch (error) {
    throwIfAborted(signal)
    if (error?.name !== "OverconstrainedError") throw error
    return navigator.mediaDevices.getUserMedia({ video: true, audio: false })
  }
}

export const playVideo = (video, signal, timeoutMs = 10000) =>
  new Promise((resolve, reject) => {
    throwIfAborted(signal)
    const finish = error => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", onAbort)
      if (error) reject(error)
      else resolve()
    }
    const onAbort = () => finish(abortError())
    const timer = setTimeout(
      () => finish(new Error("The camera took too long to start. Please try again.")),
      getTimeout(timeoutMs)
    )
    signal?.addEventListener("abort", onAbort, { once: true })
    try {
      Promise.resolve(video.play()).then(() => finish(), finish)
    } catch (error) {
      finish(error)
    }
  })

export const getCameraErrorMessage = error => {
  const name = error?.name
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Camera permission denied. Allow camera access in your browser settings, then try again."
  }
  if (name === "SecurityError") {
    return "Camera access is blocked. Open the app over HTTPS and check your browser permissions."
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No camera found. Connect a camera or choose an image from your device."
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "The camera is unavailable. Close other apps using it, then try again."
  }
  if (name === "OverconstrainedError" || name === "ConstraintNotSatisfiedError") {
    return "Unable to start that camera. Try switching cameras."
  }
  if (name === "AbortError") {
    return "Camera access was interrupted. Try opening the camera again."
  }
  const message = typeof error?.message === "string" ? error.message.trim() : ""
  return message || "Unable to access the camera. Try again or choose an image from your device."
}

export const waitForVideoReady = (
  video,
  { timeoutMs = DEFAULT_TIMEOUT_MS, signal } = {}
) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    if (!video) {
      reject(new Error("Video element not available"))
      return
    }

    const isReady = () =>
      video.readyState >= 2 &&
      Number.isFinite(video.videoWidth) && video.videoWidth > 0 &&
      Number.isFinite(video.videoHeight) && video.videoHeight > 0

    if (isReady()) {
      resolve()
      return
    }

    let settled = false
    let frameId = null
    let pollTimer = null
    let deadlineTimer = null
    const readyEvents = ["loadedmetadata", "loadeddata", "canplay", "playing", "resize"]

    const cleanup = () => {
      if (frameId !== null) {
        cancelAnimationFrame(frameId)
      }
      clearTimeout(pollTimer)
      clearTimeout(deadlineTimer)
      readyEvents.forEach(event => video.removeEventListener(event, onReady))
      video.removeEventListener("error", onError)
      signal?.removeEventListener("abort", onAbort)
    }

    const finish = error => {
      if (settled) return
      settled = true
      cleanup()
      if (error) reject(error)
      else resolve()
    }

    // Media events only check readiness: they never start another polling chain.
    const onReady = () => {
      if (isReady()) finish()
    }
    const onError = () => finish(new Error("Video stream failed to load. Try opening the camera again."))
    const onAbort = () => finish(abortError())
    const poll = () => {
      frameId = null
      pollTimer = null
      onReady()
      if (settled) return
      if (typeof requestAnimationFrame === "function" && typeof cancelAnimationFrame === "function") {
        frameId = requestAnimationFrame(poll)
      } else {
        pollTimer = setTimeout(poll, 50)
      }
    }

    readyEvents.forEach(event => video.addEventListener(event, onReady))
    video.addEventListener("error", onError)
    signal?.addEventListener("abort", onAbort, { once: true })
    // RAF stops in background tabs. Keep the deadline independent of video frames.
    deadlineTimer = setTimeout(() => finish(new Error("Camera not ready")), getTimeout(timeoutMs))
    poll()
  })

const dataUrlToBlob = dataUrl => {
  const match = /^data:([^;,]+);base64,(.+)$/.exec(dataUrl)
  if (!match) throw new Error("Unable to encode the photo. Try taking it again.")
  const binary = atob(match[2])
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Blob([bytes], { type: match[1] })
}

const canvasToBlob = (
  canvas,
  type,
  quality,
  { timeoutMs, signal }
) => new Promise((resolve, reject) => {
  if (signal?.aborted) {
    reject(abortError())
    return
  }

  let settled = false
  let timer = null
  const finish = (error, blob) => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    signal?.removeEventListener("abort", onAbort)
    if (error) reject(error)
    else resolve(blob)
  }
  const onAbort = () => finish(abortError())
  const fallback = () => {
    if (settled) return
    try {
      const blob = dataUrlToBlob(canvas.toDataURL(type, quality))
      if (!blob.size) throw new Error("Empty photo")
      finish(null, blob)
    } catch (error) {
      finish(new Error("Unable to encode the photo. Try taking it again."))
    }
  }

  signal?.addEventListener("abort", onAbort, { once: true })
  timer = setTimeout(
    () => finish(new Error("Photo processing took too long. Try taking it again.")),
    getTimeout(timeoutMs)
  )
  try {
    if (typeof canvas.toBlob === "function") {
      canvas.toBlob(blob => {
        if (settled) return
        if (blob?.size > 0) finish(null, blob)
        else fallback()
      }, type, quality)
    } else {
      fallback()
    }
  } catch (error) {
    finish(new Error("Unable to encode the photo. Try taking it again."))
  }
})

export const captureVideoFrame = async (
  video,
  {
    maxWidth = 1920,
    maxHeight = 1080,
    mimeType = "image/jpeg",
    quality = 0.92,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    signal,
    mirror = false,
  } = {}
) => {
  throwIfAborted(signal)
  if (!Number.isFinite(maxWidth) || maxWidth < 1 || !Number.isFinite(maxHeight) || maxHeight < 1) {
    throw new Error("Photo dimensions must be positive numbers.")
  }
  await waitForVideoReady(video, { timeoutMs, signal })
  throwIfAborted(signal)

  const srcW = video.videoWidth
  const srcH = video.videoHeight
  if (!Number.isFinite(srcW) || srcW <= 0 || !Number.isFinite(srcH) || srcH <= 0) {
    throw new Error("Camera not ready")
  }

  const widthLimit = Math.floor(maxWidth)
  const heightLimit = Math.floor(maxHeight)
  const ratio = Math.min(widthLimit / srcW, heightLimit / srcH, 1)
  const targetW = Math.max(1, Math.min(widthLimit, Math.round(srcW * ratio)))
  const targetH = Math.max(1, Math.min(heightLimit, Math.round(srcH * ratio)))

  if (typeof document === "undefined") {
    throw new Error("Photo capture is only available in a browser.")
  }
  const canvas = document.createElement("canvas")
  canvas.width = targetW
  canvas.height = targetH
  const ctx = canvas.getContext("2d", { alpha: false }) || canvas.getContext("2d")
  if (!ctx) {
    throw new Error("Unable to capture a photo in this browser.")
  }

  try {
    if (mirror) {
      ctx.translate(targetW, 0)
      ctx.scale(-1, 1)
    }
    ctx.drawImage(video, 0, 0, targetW, targetH)
  } catch (error) {
    throw new Error("Unable to capture a frame. Try opening the camera again.")
  }
  return canvasToBlob(canvas, mimeType, quality, { timeoutMs, signal })
}
