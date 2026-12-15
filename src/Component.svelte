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
  export let label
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
          ? "The camera needs a secure connection. Open this app with HTTPS, or choose an image instead."
          : "This browser cannot open a camera. Choose an image from your device instead."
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
        cameraError = "The camera disconnected. Reconnect it, then try again."
      }
      track?.addEventListener?.("ended", onEnded)
      trackCleanup = () => track?.removeEventListener?.("ended", onEnded)
      await tick()
      if (signal.aborted) return
      const preview = videoEl
      if (!preview) throw new Error("The camera preview could not open. Please try again.")
      preview.srcObject = requestedStream
      preview.muted = true
      preview.playsInline = true
      await playVideo(preview, signal)
      if (signal.aborted) return
      if (track?.readyState === "ended") throw new Error("The camera disconnected. Please try again.")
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
      cameraError =
        error?.message === "Camera not ready"
          ? "The camera is still starting. Try taking the photo again in a moment."
          : "We couldn't take that photo. Please try again."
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
      statusMessage =
        uploaded.length === 1
          ? "Photo added. Save the form to keep it."
          : `${uploaded.length} photos added. Save the form to keep them.`
    } catch (error) {
      if (!stillCurrent()) return
      uploadError =
        error?.message === "missing-source"
          ? "This form needs a data source before photos can be added."
          : "We couldn't upload your photo. Try again."
      focusAfterUpdate(() => uploadActionEl)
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
      uploadError = "Choose image files only, such as JPG, PNG, WEBP, or HEIC."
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
      statusMessage = "Photo removed. Save the form to keep this change."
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
  {#if !formContext}
    <div class="setup-message">
      <Icon name="camera" />
      <span>Place this camera inside a form to start adding photos.</span>
    </div>
  {:else}
    {#if label}
      <label
        for={fieldState?.fieldId}
        class={`spectrum-FieldLabel spectrum-FieldLabel--sizeM spectrum-Form-itemLabel ${labelClass}`}
      >
        {label}
      </label>
    {/if}
    <div class="spectrum-Form-itemField">
      {#if !field}
        <div class="setup-message">
          <Icon name="camera" />
          <span>Select an attachment field in the camera settings.</span>
        </div>
      {:else}
        <div
          class="camera-field"
          class:is-compact={compact && !cameraActive}
          class:is-disabled={disabled}
          class:is-invalid={!!fieldState?.error}
          bind:this={fieldEl}
          role="group"
          aria-label={label || "Photos"}
          aria-describedby={fieldState?.error ? fieldErrorId : undefined}
          style:--camera-preview-height={previewHeightCss}
          style:--camera-preview-ratio={previewRatio}
        >
          <div class="field-header">
            <div class="field-heading">
              <span class="header-icon"><Icon name="camera" size={18} /></span>
              <span>{readOnly || disabled || photos.length ? "Photos" : "Add photos"}</span>
            </div>
            <span class="count-badge">
              {#if readOnly}<Icon name="lock" size={12} />{/if}
              {photos.length}
              {photos.length === 1 ? "photo" : "photos"}
            </span>
          </div>

          {#if cameraActive}
            <div class="camera-stage">
              <div class="viewfinder">
                {#if review}
                  <img
                    class="media"
                    src={review.url}
                    alt="Capture ready for review before adding it to the form"
                  />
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
                    <div class="composition-grid" aria-hidden="true">
                      <span></span>
                      <span></span>
                      <span></span>
                      <span></span>
                    </div>
                  {/if}
                {/if}
                <div class="viewfinder-top">
                  <span class="live-badge" class:review-badge={!!review}>
                    {#if review}
                      <Icon name="check" size={12} /> Review
                    {:else}
                      <span class="status-dot"></span>
                      {openingCamera ? "Starting" : "Live"}
                    {/if}
                  </span>
                  <div class="viewfinder-tools">
                    {#if !review}
                      <button
                        type="button"
                        class="icon-button dark"
                        class:active={showGrid}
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
                        class="icon-button dark"
                        class:active={mirrorPreview}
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
                      class="icon-button dark"
                      bind:this={closeButtonEl}
                      aria-label={review ? "Discard photo" : "Close camera"}
                      title={review ? "Discard photo" : "Close camera"}
                      on:click={() => closeCamera(true)}
                    >
                      <Icon name="x" size={18} />
                    </button>
                  </div>
                </div>
                {#if openingCamera || capturing}
                  <div class="camera-loading" role="status">
                    <span class="spinner"></span>
                    <span>{capturing ? "Taking photo…" : "Opening camera…"}</span>
                    {#if openingCamera}<small>Allow camera access if your browser asks.</small>{/if}
                  </div>
                {/if}
              </div>
              {#if !review}
                <div class="capture-controls">
                  <button
                    type="button"
                    class="icon-button dark"
                    aria-label="Choose images from device"
                    title="Choose images"
                    on:click={openFilePicker}
                    disabled={!editable || busy}
                  >
                    <Icon name="image" size={21} />
                  </button>
                  <button
                    type="button"
                    class="shutter"
                    aria-label="Take photo"
                    on:click={capture}
                    disabled={!editable || busy || !stream}
                  >
                    <span></span>
                  </button>
                  <button
                    type="button"
                    class="icon-button dark"
                    aria-label="Switch camera"
                    title="Switch camera"
                    on:click={switchCamera}
                    disabled={!editable || busy || !stream}
                  >
                    <Icon name="switch-camera" size={22} />
                  </button>
                </div>
                <div class="capture-hint">{mirrorPreview ? "Mirrored photo" : "Take photo"}</div>
              {/if}
            </div>
            {#if review}
              <div class="review-panel">
                <div class="review-copy">
                  <strong>Review photo</strong>
                  <span>Save the form after adding the photo.</span>
                </div>
                <div class="button-row">
                  <button
                    type="button"
                    class="button spectrum-Button spectrum-Button--sizeM spectrum-Button--secondary"
                    on:click={retake}
                    disabled={!editable || busy}
                  >
                    <Icon name="refresh" size={16} />Retake
                  </button>
                  <button
                    type="button"
                    class="button spectrum-Button spectrum-Button--sizeM spectrum-Button--cta"
                    bind:this={usePhotoButtonEl}
                    on:click={saveCaptured}
                    disabled={!editable || busy}
                  >
                    <Icon name="check" size={17} />Use photo
                  </button>
                </div>
              </div>
            {/if}
          {:else if readOnly || disabled}
            {#if !photos.length}
              <div class="restricted-empty">
                <Icon name={readOnly ? "lock" : "image"} size={27} />
                <strong>No photos added</strong>
                <span>{readOnly ? "This field is read-only." : "This field is currently disabled."}</span>
              </div>
            {:else}
              <div class="restricted-note">{readOnly ? "Read-only" : "This field is currently disabled"}</div>
            {/if}
          {:else}
            <div class="idle-panel">
              <p class="idle-copy">
                {inBuilder ? "Run the app to use the camera." : "Take a photo or choose images."}
              </p>
              <div class="button-row idle-actions">
                <button
                  type="button"
                  id={fieldState?.fieldId}
                  bind:this={openButtonEl}
                  class="button spectrum-Button spectrum-Button--sizeM spectrum-Button--cta"
                  aria-label="Open camera"
                  on:click={() => openCamera()}
                  disabled={!editable || busy}
                  aria-describedby={fieldState?.error ? fieldErrorId : undefined}
                >
                  <Icon name="camera" size={17} />Open camera
                </button>
                <button
                  type="button"
                  bind:this={chooseButtonEl}
                  class="button spectrum-Button spectrum-Button--sizeM spectrum-Button--secondary"
                  on:click={openFilePicker}
                  disabled={!editable || busy}
                >
                  <Icon name="image" size={17} />Choose images
                </button>
              </div>
            </div>
          {/if}

          {#if cameraError}
            <div class="notice error-notice" role="alert">
              <Icon name="alert" size={18} />
              <div>
                <strong>{stream ? "Photo wasn’t taken" : "Camera unavailable"}</strong>
                <span>{cameraError}</span>
              </div>
              {#if !stream && !openingCamera}
                <button
                  type="button"
                  class="text-button spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionButton--quiet"
                  on:click={() => openCamera()}
                  disabled={!editable || busy}
                >
                  Try again
                </button>
              {/if}
            </div>
          {/if}
          {#if uploading}
            <div class="upload-progress" role="status" aria-live="polite">
              <span class="spinner"></span>
              <div>
                <strong>
                  Uploading {pendingUpload.files.length === 1
                    ? "photo"
                    : `${pendingUpload.files.length} photos`}…
                </strong>
                <span>Keep the form open until the upload finishes.</span>
              </div>
              <button
                type="button"
                bind:this={uploadActionEl}
                class="text-button spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionButton--quiet"
                on:click={() => cancelUpload()}
              >
                Cancel
              </button>
            </div>
          {:else if uploadError}
            <div class="notice error-notice" role="alert">
              <Icon name="alert" size={18} />
              <div>
                <strong>Photo wasn’t added</strong>
                <span>{uploadError}</span>
              </div>
              {#if pendingUpload}
                <button
                  type="button"
                  bind:this={uploadActionEl}
                  class="text-button spectrum-ActionButton spectrum-ActionButton--sizeS spectrum-ActionButton--quiet"
                  on:click={retryUpload}
                  disabled={!editable || busy}
                >
                  Retry
                </button>
              {/if}
              <button
                type="button"
                class="icon-button spectrum-ActionButton spectrum-ActionButton--sizeM spectrum-ActionButton--quiet"
                aria-label="Dismiss upload error"
                on:click={() => cancelUpload(false)}
              >
                <Icon name="x" size={16} />
              </button>
            </div>
          {/if}
          <div class="status-announcement" class:visible={!!statusMessage} role="status" aria-live="polite">
            {#if statusMessage}
              <Icon name="check" size={15} />
              <span>{statusMessage}</span>
            {/if}
          </div>

          {#key fieldRevision}
            {#if photos.length}
              <div class="attachment-section">
                <Attachments
                  entries={photos}
                  disabled={disabled || busy || inBuilder}
                  readonly={readOnly}
                  on:remove={handleRemoveAttachment}
                />
              </div>
            {/if}
            <input
              bind:this={fileInputEl}
              type="file"
              accept="image/*"
              {multiple}
              on:change={handleFileChange}
              class="file-input"
              tabindex="-1"
              aria-label="Choose image files"
            />
          {/key}
        </div>
        {#if fieldState?.error}
          <div class="field-error" id={fieldErrorId} role="alert">
            <Icon name="alert" size={15} />
            <span>{fieldState.error}</span>
          </div>
        {/if}
      {/if}
    </div>
  {/if}
</div>

<style>
  :global(.form-block .spectrum-Form-item.span-2) { grid-column: span 2; }
  :global(.form-block .spectrum-Form-item.span-3) { grid-column: span 3; }
  :global(.form-block .spectrum-Form-item.span-6) { grid-column: span 6; }
  .spectrum-Form-item.above { display: flex; flex-direction: column; }
  .spectrum-Form-itemField { position: relative; width: 100%; min-width: 0; flex: 1; }
  .camera-field {
    --camera-text: var(--spectrum-alias-text-color, var(--spectrum-global-color-gray-800));
    --camera-muted: var(--spectrum-global-color-gray-600);
    --camera-border: var(--spectrum-alias-border-color);
    --camera-surface: var(--spectrum-global-color-gray-50);
    --camera-radius: var(--spectrum-alias-border-radius-regular);
    --camera-negative: var(--spectrum-semantic-negative-color-default, var(--spectrum-global-color-red-500));
    color: var(--camera-text);
    background: var(--camera-surface);
    border: var(--spectrum-alias-border-size-thin, 1px) solid var(--camera-border);
    border-radius: var(--camera-radius);
    overflow: hidden;
    width: 100%;
    box-sizing: border-box;
    font-family: inherit;
    font-size: var(--spectrum-alias-item-text-size-m, var(--spectrum-global-dimension-font-size-100));
    line-height: 1.5;
    container-type: inline-size;
  }
  .camera-field *, .camera-field *::before, .camera-field *::after { box-sizing: border-box; }
  .camera-field.is-invalid { border-color: var(--camera-negative); }
  .field-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 16px 0; }
  .field-heading { display: flex; align-items: center; gap: 8px; font-weight: 600; }
  .header-icon { color: var(--camera-muted); }
  .count-badge { display: inline-flex; align-items: center; gap: 6px; color: var(--camera-muted); font-size: var(--spectrum-global-dimension-font-size-75); white-space: nowrap; }
  .idle-panel { display: flex; flex-direction: column; align-items: flex-start; padding: 8px 16px 16px; gap: 12px; }
  .idle-copy { margin: 0; color: var(--camera-muted); font-size: inherit; line-height: inherit; }
  .button-row { display: flex; align-items: center; justify-content: flex-start; flex-wrap: wrap; gap: 8px; }
  .button { display: inline-flex; align-items: center; justify-content: center; gap: 8px; max-width: 100%; margin: 0; font-family: inherit; padding-top: var(--spectrum-button-padding-y); padding-bottom: var(--spectrum-button-padding-y); white-space: nowrap; }
  .button::after { display: none; }
  .button:disabled, .icon-button:disabled, .shutter:disabled, .text-button:disabled { cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--spectrum-alias-border-color-focus); outline-offset: 2px; }
  .camera-stage { margin: 12px 12px 0; overflow: hidden; border-radius: var(--camera-radius); color: #fff; background: #11151d; }
  .viewfinder { position: relative; width: 100%; height: auto; aspect-ratio: var(--camera-preview-ratio, 1.333333); max-height: min(var(--camera-preview-height, 360px), 65vh); min-height: 160px; overflow: hidden; background: #11151d; }
  .media { position: absolute; inset: 0; display: block; width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
  .mirrored { transform: scaleX(-1); }
  .viewfinder-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; position: absolute; z-index: 3; top: 0; left: 0; right: 0; padding: 12px; background: linear-gradient(#090d1640, transparent); }
  .viewfinder-tools { display: flex; align-items: center; gap: 6px; }
  .live-badge { display: inline-flex; align-items: center; gap: 6px; padding: 5px 9px; border: 1px solid #ffffff30; border-radius: var(--camera-radius); color: #fff; background: #171c2ab3; font-size: var(--spectrum-global-dimension-font-size-50); font-weight: 600; backdrop-filter: blur(8px); }
  .status-dot { width: 6px; height: 6px; border-radius: 50%; background: #8ee0b2; }
  .review-badge { color: #fff; }
  .icon-button { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; width: 32px; height: 32px; min-width: 32px; padding: 0; margin: 0; font-family: inherit; }
  .icon-button.dark { appearance: none; border-radius: var(--camera-radius); border: 1px solid #ffffff30; color: #fff; background: #171c2ab3; cursor: pointer; backdrop-filter: blur(8px); }
  .icon-button.dark.active { color: #fff; background: #ffffff40; border-color: #fff; }
  .icon-button.dark:disabled, .shutter:disabled { opacity: .4; }
  .camera-stage button:focus-visible { outline-color: #fff; }
  .capture-controls { display: flex; justify-content: space-between; align-items: center; padding: 11px 24px 5px; background: #161b25; }
  .capture-controls .icon-button { width: 40px; height: 40px; background: #ffffff08; border-color: #ffffff30; }
  .shutter { width: 56px; height: 56px; appearance: none; margin: 0; padding: 4px; border: 2px solid #fff; background: transparent; border-radius: 50%; cursor: pointer; transition: transform 120ms; }
  .shutter span { display: block; width: 100%; height: 100%; border-radius: 50%; background: #fff; }
  .shutter:not(:disabled):active { transform: scale(.93); }
  .capture-hint { color: #c6ccd8; background: #161b25; text-align: center; font-size: var(--spectrum-global-dimension-font-size-50); padding: 3px 12px 12px; }
  .composition-grid { position: absolute; pointer-events: none; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(100%, calc(max(160px, min(var(--camera-preview-height, 360px), 65vh)) * var(--camera-preview-ratio, 1.333333))); aspect-ratio: var(--camera-preview-ratio, 1.333333); }
  .composition-grid span { position: absolute; background: #ffffff66; box-shadow: 0 0 1px #0006; }
  .composition-grid span:nth-child(1), .composition-grid span:nth-child(2) { width: 1px; top: 0; bottom: 0; left: 33.333%; }
  .composition-grid span:nth-child(2) { left: 66.667%; }
  .composition-grid span:nth-child(3), .composition-grid span:nth-child(4) { height: 1px; left: 0; right: 0; top: 33.333%; }
  .composition-grid span:nth-child(4) { top: 66.667%; }
  .camera-loading { position: absolute; inset: 0; z-index: 2; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 10px; color: #fff; background: #11151dd9; font-size: var(--spectrum-global-dimension-font-size-100); }
  .camera-loading small { color: #c6ccd8; font-size: var(--spectrum-global-dimension-font-size-75); text-align: center; }
  .spinner { display: block; width: 20px; height: 20px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: camera-spin .75s linear infinite; flex-shrink: 0; }
  .review-panel { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; padding: 16px; }
  .review-copy { display: flex; flex-direction: column; gap: 4px; }
  .review-copy strong { font-size: inherit; font-weight: 600; }
  .review-copy span { font-size: var(--spectrum-global-dimension-font-size-75); color: var(--camera-muted); }
  .notice, .upload-progress { display: flex; align-items: flex-start; gap: 8px; padding: 12px; margin: 12px; border: var(--spectrum-alias-border-size-thin, 1px) solid var(--camera-border); border-radius: var(--camera-radius); background: var(--camera-surface); font-size: var(--spectrum-global-dimension-font-size-75); line-height: 1.5; }
  .notice > div, .upload-progress > div { display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 4px; overflow-wrap: anywhere; }
  .notice strong, .upload-progress strong { font-size: inherit; font-weight: 600; }
  .error-notice { color: var(--camera-negative); }
  .notice > :global(svg), .upload-progress > .spinner { margin-top: 2px; }
  .text-button { display: inline-flex; align-items: center; flex-shrink: 0; margin: 0; font-family: inherit; }
  .upload-progress { color: var(--camera-text); align-items: center; }
  .upload-progress > .spinner { color: var(--spectrum-progresscircle-medium-track-fill-color, var(--spectrum-semantic-cta-color-background-default)); }
  .upload-progress > div > span { color: var(--camera-muted); }
  .status-announcement { font-size: var(--spectrum-global-dimension-font-size-75); color: var(--camera-muted); }
  .status-announcement.visible { display: flex; align-items: flex-start; gap: 8px; padding: 12px 16px; border-top: var(--spectrum-alias-border-size-thin, 1px) solid var(--camera-border); }
  .status-announcement :global(svg) { margin-top: 1px; }
  .attachment-section { border-top: var(--spectrum-alias-border-size-thin, 1px) solid var(--camera-border); padding: 16px; }
  .restricted-empty { padding: 20px 16px; display: flex; align-items: center; flex-direction: column; gap: 8px; color: var(--camera-muted); text-align: center; }
  .restricted-empty strong { font-size: inherit; color: var(--camera-text); font-weight: 400; }
  .restricted-empty span { font-size: var(--spectrum-global-dimension-font-size-75); }
  .restricted-note { padding: 12px 16px; font-size: var(--spectrum-global-dimension-font-size-75); color: var(--camera-muted); }
  .is-disabled { background: var(--spectrum-global-color-gray-100); }
  .is-disabled .field-heading { color: var(--spectrum-alias-text-color-disabled); }
  .field-error { display: flex; align-items: flex-start; gap: 6px; color: var(--spectrum-semantic-negative-color-default, var(--spectrum-global-color-red-500)); font-size: var(--spectrum-global-dimension-font-size-75); margin-top: var(--spectrum-global-dimension-size-75); }
  .field-error :global(svg) { margin-top: 2px; }
  .setup-message { display: flex; align-items: center; gap: 8px; padding: 16px; border: var(--spectrum-alias-border-size-thin, 1px) dashed var(--spectrum-alias-border-color); border-radius: var(--spectrum-alias-border-radius-regular); color: var(--spectrum-global-color-gray-600); background: var(--spectrum-global-color-gray-50); font-size: var(--spectrum-global-dimension-font-size-100); }
  .file-input { display: none; }
  .is-compact .field-header { padding: 12px 12px 0; }
  .is-compact .idle-panel { padding: 8px 12px 12px; gap: 8px; }
  .is-compact .idle-copy { font-size: var(--spectrum-global-dimension-font-size-75); }
  @media (hover: hover) {
    .icon-button.dark:not(:disabled):hover { background: #ffffff30; }
    .icon-button.dark.active:not(:disabled):hover { background: #ffffff50; }
    .shutter:not(:disabled):hover span { background: #e3e6ec; }
  }
  @container (max-width: 350px) {
    .idle-actions { width: 100%; }
    .idle-actions .button { flex: 1 0 auto; }
    .review-panel .button-row { width: 100%; }
    .review-panel .button { flex: 1 0 auto; }
    .viewfinder-top { padding: 8px; gap: 5px; }
    .viewfinder-tools { gap: 4px; }
    .capture-controls { padding-inline: 18px; }
    .notice, .upload-progress { flex-wrap: wrap; }
  }
  @media (pointer: coarse) {
    .button, .is-compact .button { min-height: 44px; height: auto; padding-block: 10px; }
    .icon-button, .viewfinder-tools .icon-button, .capture-controls .icon-button { width: 44px; height: 44px; min-width: 44px; }
    .text-button { min-width: 44px; min-height: 44px; padding: 10px 8px; }
    .viewfinder-tools { gap: 4px; }
    .viewfinder-top { padding: 8px; gap: 5px; }
    .live-badge { flex-shrink: 0; }
  }
  @container (max-width: 280px) {
    .viewfinder-top { justify-content: flex-end; }
    .live-badge { display: none; }
  }
  @media (prefers-reduced-motion: reduce) {
    .shutter { transition: none; }
    .spinner { animation-duration: 1.5s; }
  }
  @keyframes camera-spin { to { transform: rotate(360deg); } }
</style>
