<script>
  import { getContext, onDestroy, onMount, tick } from "svelte"
  import { writable } from "svelte/store"
  import Attachments from "./Attachments.svelte"
  import Icon from "./Icon.svelte"
  import { attachmentEntries, attachmentList, attachmentUrl, isImageFile } from "./utils/attachments.js"
  import {
    captureVideoFrame,
    enumerateVideoInputs,
    getCameraErrorMessage,
    playVideo,
    requestCameraStream,
    stopMediaStream,
  } from "./utils/media.js"

  export let field
  export let label = ""
  export let span = 6
  export let compact = false
  export let previewHeight = "360"

  const sdk = getContext("sdk") || {}
  const { API } = sdk
  const styleable = sdk.styleable || (() => ({}))
  const builderStore = sdk.builderStore || writable({})
  const component = getContext("component") || writable({ styles: {} })
  const formContext = getContext("form")
  const formStepContext = getContext("form-step")
  const fieldGroupContext = getContext("field-group")
  const formApi = formContext?.formApi
  const labelPos = fieldGroupContext?.labelPosition || "above"
  const formStepStore = formStepContext || writable(1)

  let fieldApi
  let fieldState
  let fieldSchema
  let fieldValue
  let unsubscribe
  let registration = null
  let fieldRevision = 0
  let currentFieldWrite = null
  let destroyed = false

  let stream = null
  let videoEl
  let deviceList = []
  let activeDeviceId = null
  let facingMode = "environment"
  let mirrorPreview = false
  let showGrid = false
  let openingCamera = false
  let capturing = false
  let cameraError = null
  let cameraController
  let trackCleanup
  let review = null
  let previewRatio = 4 / 3

  let uploading = false
  let uploadError = null
  let pendingUpload = null
  let statusMessage = ""
  let fileInputEl
  let openButtonEl
  let closeButtonEl
  let chooseButtonEl
  let uploadActionEl
  let usePhotoButtonEl
  let fieldEl

  const toCssLength = value => {
    const text = `${value ?? ""}`.trim()
    if (/^\d+(?:\.\d+)?$/.test(text)) return `${text}px`
    if (/^\d+(?:\.\d+)?(?:px|rem|em|vh|vw|svh|dvh)$/.test(text)) return text
    return "360px"
  }

  $: formStep = $formStepStore || 1
  $: registerField(field, formStep)
  $: labelClass = labelPos === "above" ? "" : `spectrum-FieldLabel--${labelPos}`
  $: previewHeightCss = toCssLength(previewHeight)
  $: inBuilder = !!$builderStore?.inBuilder
  $: readOnly = !!fieldState?.readonly
  $: disabled = !!fieldState?.disabled
  $: editable = !!fieldApi && !!fieldState && !readOnly && !disabled && !inBuilder
  $: busy = openingCamera || capturing || uploading
  $: cameraActive = !!(stream || openingCamera || review)
  $: photos = attachmentEntries(fieldValue)
  $: buttonClass = `spectrum-Button spectrum-Button--size${compact ? "S" : "M"}`
  $: retryCapture = !!uploadError && pendingUpload?.kind === "capture"
  $: multiple =
    fieldSchema?.type === "attachment" ||
    (fieldSchema?.type !== "attachment_single" && Array.isArray(fieldValue))
  $: fieldErrorId = fieldState?.fieldId ? `${fieldState.fieldId}-camera-error` : undefined

  // Event handlers can run twice before Svelte refreshes editable and busy.
  const canEdit = () =>
    !!fieldApi && !!fieldState && !fieldState.readonly && !fieldState.disabled && !$builderStore?.inBuilder

  const isBusy = () => openingCamera || capturing || uploading

  const getUploadSourceId = () => {
    const source = formContext?.dataSource
    return source?.type === "viewV2" ? source.id : source?.tableId
  }

  // Buttons are replaced as the camera and upload progress. Keep keyboard
  // focus in the field unless the user has already moved elsewhere.
  const focusAfterUpdate = async getButton => {
    const revision = fieldRevision
    const previous = document.activeElement
    if (previous !== document.body && !fieldEl?.contains(previous)) return
    await tick()
    if (destroyed || revision !== fieldRevision) return
    if (document.activeElement === previous || document.activeElement === document.body) {
      getButton()?.focus()
    }
  }

  const releaseStream = () => {
    trackCleanup?.()
    trackCleanup = null
    stopMediaStream(stream)
    stream = null
    if (videoEl) {
      videoEl.pause?.()
      videoEl.srcObject = null
    }
  }

  const cancelUpload = (announce = true) => {
    uploading = false
    pendingUpload = null
    uploadError = null
    if (announce) {
      statusMessage = "Upload cancelled."
      focusAfterUpdate(() => (review ? usePhotoButtonEl : chooseButtonEl))
    }
  }

  const closeCamera = (restoreFocus = false) => {
    cameraController?.abort()
    cameraController = null
    openingCamera = false
    capturing = false
    cameraError = null
    if (pendingUpload?.kind === "capture") cancelUpload(false)
    if (review) URL.revokeObjectURL(review.url)
    review = null
    releaseStream()
    if (restoreFocus) focusAfterUpdate(() => openButtonEl)
  }

  const clearFieldWork = () => {
    fieldRevision += 1
    currentFieldWrite = null
    closeCamera()
    cancelUpload(false)
    statusMessage = ""
  }

  // Passing the dependencies explicitly also re-registers when bindings or form steps change.
  const registerField = (selectedField, step) => {
    if (registration?.field === selectedField && registration?.step === step) return
    clearFieldWork()
    const nextRegistration = { field: selectedField, step }
    registration = nextRegistration
    unsubscribe?.()
    unsubscribe = null
    fieldApi?.deregister?.()
    fieldApi = null
    fieldState = null
    fieldSchema = null
    fieldValue = null
    if (!formApi || !selectedField) return
    const formField = formApi.registerField(selectedField, "attachment", [], false, false, undefined, step)
    let receivedState = false
    unsubscribe = formField?.subscribe(value => {
      if (destroyed || registration !== nextRegistration) return
      const nextState = value?.fieldState
      const ownWrite =
        currentFieldWrite &&
        !currentFieldWrite.observed &&
        value?.fieldApi === currentFieldWrite.api &&
        nextState?.value === currentFieldWrite.value

      // Budibase mutates this store in place. Reset and validation can publish the
      // same default value and timestamp, so external publications end pending
      // work even when the value appears unchanged. Our synchronous writes are exempt.
      if (ownWrite) currentFieldWrite.observed = true
      else if (receivedState) clearFieldWork()
      receivedState ||= !!nextState
      fieldState = nextState
      fieldApi = value?.fieldApi
      fieldSchema = value?.fieldSchema
      fieldValue = nextState?.value
    })
  }

  // The builder store is independent of the form field subscription.
  $: if (inBuilder) clearFieldWork()

  const setValue = next => {
    if (!canEdit()) return false
    const value = multiple ? next : next[0] || null
    const write = { api: fieldApi, value, observed: false }
    currentFieldWrite = write
    try {
      write.api.setValue(value)
      // A synchronous reset or rebind clears the write and wins over its result.
      if (currentFieldWrite !== write) return false
      fieldValue = value
      return true
    } finally {
      if (currentFieldWrite === write) currentFieldWrite = null
    }
  }

  const updateDeviceList = async () => {
    const signal = cameraController?.signal
    if (!signal || !stream) return
    const devices = await enumerateVideoInputs()
    if (!signal.aborted) deviceList = devices
  }

  const syncPreviewRatio = () => {
    if (videoEl?.videoWidth && videoEl?.videoHeight) {
      previewRatio = videoEl.videoWidth / videoEl.videoHeight
    }
  }

  const openCamera = async ({ deviceId = null, mode = null } = {}) => {
    if (!canEdit() || isBusy()) return
    if (!globalThis.navigator?.mediaDevices?.getUserMedia) {
      cameraError =
        globalThis.isSecureContext === false
          ? "Camera access requires HTTPS."
          : "Camera unavailable in this browser."
      return
    }
    closeCamera()
    cancelUpload(false)
    statusMessage = ""
    cameraController = new AbortController()
    const { signal } = cameraController
    openingCamera = true
    focusAfterUpdate(() => closeButtonEl)

    try {
      // Permission prompts cannot be aborted. Release a late stream here, before
      // handing ownership to the viewfinder and its normal cleanup.
      const requestedStream = await requestCameraStream({ deviceId, facingMode: mode || facingMode, signal })
      if (signal.aborted || !canEdit()) {
        stopMediaStream(requestedStream)
        return
      }
      stream = requestedStream
      const track = requestedStream.getVideoTracks?.()?.[0]
      const settings = track?.getSettings?.() || {}
      activeDeviceId = settings.deviceId || deviceId || activeDeviceId
      facingMode = settings.facingMode || mode || facingMode
      const onEnded = () => {
        if (signal.aborted || stream !== requestedStream) return
        closeCamera(fieldEl?.contains(document.activeElement))
        cameraError = "Camera disconnected."
      }
      track?.addEventListener?.("ended", onEnded)
      trackCleanup = () => track?.removeEventListener?.("ended", onEnded)
      await tick()
      if (signal.aborted) return
      const preview = videoEl
      if (!preview) throw new Error("Camera preview unavailable.")
      preview.srcObject = requestedStream
      preview.muted = true
      preview.playsInline = true
      await playVideo(preview, signal)
      if (signal.aborted) return
      if (track?.readyState === "ended") throw new Error("Camera disconnected.")
      syncPreviewRatio()
      updateDeviceList()
    } catch (error) {
      if (signal.aborted) return
      closeCamera(document.activeElement === closeButtonEl)
      cameraError = getCameraErrorMessage(error)
    } finally {
      if (!signal.aborted) openingCamera = false
    }
  }

  const switchCamera = async () => {
    if (!stream || isBusy() || !canEdit()) return
    const currentIndex = deviceList.findIndex(device => device.deviceId === activeDeviceId)
    const next = deviceList.length > 1 ? deviceList[(currentIndex + 1) % deviceList.length] : null
    await openCamera(
      next ? { deviceId: next.deviceId } : { mode: facingMode === "environment" ? "user" : "environment" }
    )
  }

  const capture = async () => {
    if (!stream || !videoEl || !canEdit() || isBusy()) return
    const { signal } = cameraController
    const preview = videoEl
    capturing = true
    cameraError = null
    statusMessage = ""
    try {
      if (preview.paused) await playVideo(preview, signal)
      if (signal.aborted) return
      const blob = await captureVideoFrame(preview, {
        timeoutMs: 8000,
        signal,
        mirror: mirrorPreview,
      })
      if (signal.aborted || !canEdit()) return
      if (!blob?.size) throw new Error("Capture failed")
      review = { blob, url: URL.createObjectURL(blob) }
      releaseStream()
      capturing = false
      focusAfterUpdate(() => usePhotoButtonEl)
    } catch (error) {
      if (signal.aborted) return
      cameraError = error?.message === "Camera not ready" ? "Camera not ready." : "Could not take photo."
    } finally {
      if (!signal.aborted) capturing = false
    }
  }

  const retake = () => {
    openCamera({ deviceId: activeDeviceId })
  }

  const uploadFiles = async (files, kind = "files") => {
    if (!files.length || !canEdit() || isBusy()) return
    const sourceId = getUploadSourceId()
    const request = { files, kind }
    const stillCurrent = () => pendingUpload === request && sourceId === getUploadSourceId() && canEdit()
    pendingUpload = request
    uploadError = null
    statusMessage = ""
    uploading = true
    focusAfterUpdate(() => uploadActionEl)
    try {
      if (!sourceId) throw new Error("missing-source")
      const data = new FormData()
      files.forEach(file => data.append("file", file))
      const uploaded = await API.uploadAttachment(sourceId, data)
      if (!stillCurrent()) return
      if (
        !Array.isArray(uploaded) ||
        uploaded.length !== files.length ||
        !files.every((_, index) => attachmentUrl(uploaded[index]))
      ) {
        throw new Error("incomplete-upload")
      }
      const next = multiple ? [...attachmentList(fieldValue), ...uploaded] : uploaded
      if (!setValue(next) || !stillCurrent()) return
      if (kind === "capture") closeCamera(true)
      else focusAfterUpdate(() => chooseButtonEl)
      statusMessage = uploaded.length === 1 ? "Photo added." : `${uploaded.length} photos added.`
    } catch (error) {
      if (!stillCurrent()) return
      uploadError =
        error?.message === "missing-source" ? "Select a data source for this form." : "Upload failed."
      focusAfterUpdate(() => (kind === "capture" ? usePhotoButtonEl : uploadActionEl))
    } finally {
      if (pendingUpload === request) {
        uploading = false
        if (!uploadError) pendingUpload = null
      }
    }
  }

  const saveCaptured = () => {
    if (!review || !canEdit() || isBusy()) return
    const name = `photo-${new Date().toISOString().replace(/[:.]/g, "-")}.jpg`
    uploadFiles([new File([review.blob], name, { type: review.blob.type || "image/jpeg" })], "capture")
  }

  const retryUpload = () => {
    if (pendingUpload) uploadFiles(pendingUpload.files, pendingUpload.kind)
  }

  const openFilePicker = () => {
    if (!canEdit() || isBusy()) return
    fileInputEl?.click()
  }

  const handleFileChange = event => {
    // A native file picker can return after this field has been reset or rebound.
    if (event.currentTarget !== fileInputEl || destroyed) return
    const selected = Array.from(event.target.files || [])
    event.target.value = ""
    if (!selected.length || !canEdit() || isBusy()) return
    if (!selected.every(isImageFile)) {
      statusMessage = ""
      uploadError = "Choose image files only."
      pendingUpload = null
      return
    }
    closeCamera()
    uploadFiles(multiple ? selected : selected.slice(0, 1))
  }

  const handleRemoveAttachment = ({ detail }) => {
    if (!canEdit() || isBusy()) return
    const current = attachmentList(fieldValue)
    if (!Number.isInteger(detail?.index) || detail.index < 0 || detail.index >= current.length) return
    if (detail.file && current[detail.index] !== detail.file) return
    if (setValue(current.filter((_, index) => index !== detail.index))) {
      statusMessage = "Photo removed."
    }
  }

  const onVisibilityChange = () => {
    if (document.visibilityState !== "visible" && (stream || openingCamera || capturing)) closeCamera()
  }
  const onKeydown = event => {
    if (
      event.key === "Escape" &&
      cameraActive &&
      fieldEl?.contains(document.activeElement) &&
      !document.activeElement?.closest("dialog[open]")
    ) {
      event.preventDefault()
      closeCamera(true)
    }
  }

  onMount(() => {
    document.addEventListener("visibilitychange", onVisibilityChange)
    window.addEventListener("pagehide", clearFieldWork)
    navigator.mediaDevices?.addEventListener?.("devicechange", updateDeviceList)
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange)
      window.removeEventListener("pagehide", clearFieldWork)
      navigator.mediaDevices?.removeEventListener?.("devicechange", updateDeviceList)
    }
  })

  onDestroy(() => {
    destroyed = true
    clearFieldWork()
    unsubscribe?.()
    fieldApi?.deregister?.()
  })
</script>

<svelte:window on:keydown={onKeydown} />

<div
  class="spectrum-Form-item"
  class:above={labelPos === "above"}
  class:span-2={span === 2}
  class:span-3={span === 3}
  class:span-6={span === 6 || !span}
  use:styleable={$component.styles}
>
  {#if !formContext || !field}
    <span class="placeholder">{formContext ? "Select an attachment field" : "Add camera to a form"}</span>
  {:else}
    {#if label}
      <label
        for={cameraActive || readOnly ? undefined : fieldState?.fieldId}
        class={`spectrum-FieldLabel spectrum-FieldLabel--sizeM spectrum-Form-itemLabel ${labelClass}`}
      >
        {label}
      </label>
    {:else if labelPos !== "above"}
      <span class="spectrum-Form-itemLabel" aria-hidden="true"></span>
    {/if}
    <div class="spectrum-Form-itemField">
      <div
        class="camera-field"
        class:compact
        bind:this={fieldEl}
        role="group"
        aria-label={label || "Photos"}
        aria-describedby={fieldState?.error ? fieldErrorId : undefined}
        style:--camera-preview-height={previewHeightCss}
        style:--camera-preview-ratio={previewRatio}
      >
        {#if cameraActive}
          <div class="viewfinder">
            {#if review}
              <img class="media" src={review.url} alt="Capture for review" />
            {:else}
              <!-- svelte-ignore a11y_media_has_caption -->
              <video
                class="media"
                class:mirrored={mirrorPreview}
                bind:this={videoEl}
                on:loadedmetadata={syncPreviewRatio}
                on:resize={syncPreviewRatio}
                playsinline
                webkit-playsinline
                autoplay
                muted
              ></video>
              {#if showGrid && !openingCamera}
                <div class="composition-grid" aria-hidden="true"></div>
              {/if}
              {#if openingCamera || capturing}
                <div class="camera-loading" role="status">
                  <span class="spinner"></span>
                  {capturing ? "Taking photo…" : "Opening camera…"}
                </div>
              {/if}
            {/if}
            <div class="tools">
              {#if !review}
                <button
                  type="button"
                  class="spectrum-ActionButton spectrum-ActionButton--sizeM"
                  class:is-selected={showGrid}
                  aria-label="Composition grid"
                  aria-pressed={showGrid}
                  title="Composition grid"
                  on:click={() => (showGrid = !showGrid)}
                  disabled={busy}
                >
                  <Icon name="grid" size={18} />
                </button>
                <button
                  type="button"
                  class="spectrum-ActionButton spectrum-ActionButton--sizeM"
                  class:is-selected={mirrorPreview}
                  aria-label="Mirror photo"
                  aria-pressed={mirrorPreview}
                  title="Mirror photo"
                  on:click={() => (mirrorPreview = !mirrorPreview)}
                  disabled={busy}
                >
                  <Icon name="flip" size={18} />
                </button>
              {/if}
              <button
                type="button"
                class="spectrum-ActionButton spectrum-ActionButton--sizeM close"
                bind:this={closeButtonEl}
                aria-label={review ? "Discard photo" : "Close camera"}
                title={review ? "Discard photo" : "Close camera"}
                on:click={() => closeCamera(true)}
              >
                <Icon name="x" size={18} />
              </button>
            </div>
          </div>
          {#if review}
            <div class="actions centred">
              <button
                type="button"
                class="{buttonClass} spectrum-Button--secondary"
                on:click={retake}
                disabled={!editable || busy}
              >
                Retake
              </button>
              <button
                type="button"
                class="{buttonClass} spectrum-Button--cta"
                bind:this={usePhotoButtonEl}
                on:click={retryCapture ? retryUpload : saveCaptured}
                disabled={!editable || busy}
              >
                {retryCapture ? "Retry" : "Use photo"}
              </button>
            </div>
          {:else}
            <div class="actions centred capture-controls">
              <button
                type="button"
                class="spectrum-ActionButton spectrum-ActionButton--sizeM spectrum-ActionButton--quiet"
                aria-label="Upload images"
                title="Upload images"
                on:click={openFilePicker}
                disabled={!editable || busy}
              >
                <Icon name="image" />
              </button>
              <button
                type="button"
                class="{buttonClass} spectrum-Button--cta"
                on:click={capture}
                disabled={!editable || busy || !stream}
              >
                Take photo
              </button>
              <button
                type="button"
                class="spectrum-ActionButton spectrum-ActionButton--sizeM spectrum-ActionButton--quiet"
                aria-label="Switch camera"
                title="Switch camera"
                on:click={switchCamera}
                disabled={!editable || busy || !stream}
              >
                <Icon name="switch-camera" />
              </button>
            </div>
          {/if}
        {:else if readOnly}
          {#if !photos.length}<span class="placeholder">No photos</span>{/if}
        {:else}
          <div class="actions">
            <button
              type="button"
              id={fieldState?.fieldId}
              aria-label="Open camera"
              bind:this={openButtonEl}
              class="{buttonClass} spectrum-Button--cta"
              on:click={() => openCamera()}
              disabled={!editable || busy}
              aria-describedby={fieldState?.error ? fieldErrorId : undefined}
            >
              <Icon name="camera" size={16} />Open camera
            </button>
            <button
              type="button"
              bind:this={chooseButtonEl}
              class="{buttonClass} spectrum-Button--secondary"
              on:click={openFilePicker}
              disabled={!editable || busy}
              aria-label="Upload images"
            >
              <Icon name="image" size={16} />Upload
            </button>
          </div>
        {/if}

        {#if uploading}
          <div class="upload-progress" role="status">
            <span class="spinner"></span>
            Uploading…
            <button
              type="button"
              bind:this={uploadActionEl}
              class="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionButton--quiet"
              on:click={() => cancelUpload()}
            >
              Cancel
            </button>
          </div>
        {:else if uploadError || cameraError}
          <div class="error" role="alert">
            <Icon name="alert" size={14} />
            <span>{uploadError || cameraError}</span>
            {#if uploadError && !retryCapture}
              {#if pendingUpload}
                <button
                  type="button"
                  bind:this={uploadActionEl}
                  class="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionButton--quiet"
                  on:click={retryUpload}
                  disabled={!editable || busy}
                >
                  Retry
                </button>
              {/if}
              <button
                type="button"
                class="spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionButton--quiet"
                aria-label="Dismiss upload error"
                on:click={() => cancelUpload(false)}
              >
                <Icon name="x" size={14} />
              </button>
            {/if}
          </div>
        {/if}
        <span class="sr-only" role="status">{statusMessage}</span>

        {#key fieldRevision}
          {#if photos.length}
            <Attachments
              entries={photos}
              {compact}
              disabled={busy || inBuilder}
              readonly={readOnly || disabled}
              on:remove={handleRemoveAttachment}
            />
          {/if}
          <input
            bind:this={fileInputEl}
            type="file"
            accept="image/*"
            {multiple}
            disabled={!editable || busy}
            on:change={handleFileChange}
            hidden
            aria-label="Choose image files"
          />
        {/key}
        {#if fieldState?.error}
          <div class="error" id={fieldErrorId} role="alert">
            <Icon name="alert" size={14} />
            <span>{fieldState.error}</span>
          </div>
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  :global(.form-block) .spectrum-Form-item.span-2 { grid-column: span 2; }
  :global(.form-block) .spectrum-Form-item.span-3 { grid-column: span 3; }
  :global(.form-block) .spectrum-Form-item.span-6 { grid-column: span 6; }
  .spectrum-Form-item.above { display: flex; flex-direction: column; }
  .spectrum-Form-itemField { position: relative; width: 100%; min-width: 0; flex: 1; }
  .spectrum-FieldLabel { overflow-wrap: anywhere; }
  .spectrum-FieldLabel--left, .spectrum-FieldLabel--right {
    padding-inline-end: var(--spectrum-global-dimension-size-200);
  }
  .camera-field {
    --camera-gap: var(--spectrum-global-dimension-size-100, 8px);
    display: flex;
    flex-direction: column;
    gap: var(--camera-gap);
    container-type: inline-size;
    color: var(--spectrum-alias-text-color, inherit);
    font-family: inherit;
    font-size: var(--spectrum-alias-item-text-size-m, inherit);
  }
  .camera-field.compact { --camera-gap: var(--spectrum-global-dimension-size-50, 4px); }
  .actions, .tools, .upload-progress, .error {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--camera-gap);
  }
  .centred { justify-content: center; }
  button { font-family: inherit; }
  .actions button {
    gap: var(--spectrum-global-dimension-size-75, 6px);
    max-width: 100%;
  }
  .actions :global(.spectrum-Button) {
    padding-block: var(--spectrum-button-padding-y);
  }
  .actions :global(.spectrum-Button)::after { display: none; }
  button:focus-visible {
    outline: 2px solid var(--spectrum-alias-border-color-focus, currentColor);
    outline-offset: 2px;
  }
  .viewfinder {
    position: relative;
    width: 100%;
    aspect-ratio: var(--camera-preview-ratio);
    max-height: min(var(--camera-preview-height), 65vh);
    min-height: 160px;
    overflow: hidden;
    border-radius: var(--spectrum-alias-border-radius-regular);
    background: #000;
  }
  .media {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .mirrored { transform: scaleX(-1); }
  .tools { position: relative; padding: 8px; gap: 4px; }
  .tools .close { margin-inline-start: auto; }
  .tools button, .capture-controls .spectrum-ActionButton { padding: 0; }
  .tools .is-selected {
    border-color: var(--spectrum-alias-border-color-focus);
    color: var(--spectrum-alias-icon-color-selected);
  }
  .composition-grid {
    position: absolute;
    inset: 0;
    margin: auto;
    width: min(100%, calc(max(160px, min(var(--camera-preview-height), 65vh)) * var(--camera-preview-ratio)));
    aspect-ratio: var(--camera-preview-ratio);
    --line: transparent calc(100% / 3 - 0.5px), #fff8 0 calc(100% / 3 + 0.5px),
      transparent 0 calc(200% / 3 - 0.5px), #fff8 0 calc(200% / 3 + 0.5px), transparent 0;
    background: linear-gradient(to right, var(--line)), linear-gradient(to bottom, var(--line));
    pointer-events: none;
  }
  .camera-loading {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--camera-gap);
    color: white;
    background: #0009;
  }
  .spinner {
    width: 14px;
    height: 14px;
    border: 2px solid currentColor;
    border-right-color: transparent;
    border-radius: 50%;
    animation: camera-spin .8s linear infinite;
  }
  .placeholder, .upload-progress { color: var(--spectrum-global-color-gray-700); }
  .error, .upload-progress, .placeholder { font-size: var(--spectrum-global-dimension-font-size-75); }
  .error {
    color: var(--spectrum-semantic-negative-color-default, var(--spectrum-global-color-red-500));
    gap: 6px;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  @container (max-width: 285px) {
    .actions:not(.capture-controls) button { flex: 1 0 auto; }
  }
  @container (max-width: 215px) {
    .capture-controls :global(.spectrum-Button) { order: -1; width: 100%; }
  }
  @media (pointer: coarse) {
    .camera-field button { min-height: 44px; min-width: 44px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .spinner { animation: none; }
  }
  @keyframes camera-spin { to { transform: rotate(360deg); } }
</style>
