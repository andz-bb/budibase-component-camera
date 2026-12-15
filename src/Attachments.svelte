<script>
  import { createEventDispatcher, tick } from "svelte"
  import Icon from "./Icon.svelte"
  import {
    attachmentName as fileName,
    attachmentUrl,
    attachmentSize as sizeLabel,
    isImageAttachment as isImage,
  } from "./utils/attachments.js"

  export let entries = []
  export let disabled = false
  export let readonly = false

  const dispatch = createEventDispatcher()
  let dialog
  let selected = null
  let failedImages = new Set()
  $: selectedFile = selected == null ? null : entries[selected]?.file
  $: selectedUrl = attachmentUrl(selectedFile)
  $: if (selected != null && !selectedFile) closePreview()

  const imageFailed = event => {
    failedImages = new Set([...failedImages, event.currentTarget.src])
  }
  const openPreview = async index => {
    selected = index
    await tick()
    if (selected === index && selectedFile && dialog?.isConnected && !dialog.open) {
      dialog.showModal()
    }
  }
  const closePreview = () => {
    dialog?.close()
    selected = null
  }
  const handleClose = () => {
    // The native close event can arrive after another preview has opened.
    if (!dialog?.open) selected = null
  }
  const navigate = direction => {
    if (selected == null || entries.length < 2) return
    selected = (selected + direction + entries.length) % entries.length
  }
  const handleKeydown = event => {
    // Let the native modal dismiss itself without closing the camera behind it.
    if (event.key === "Escape") {
      event.stopPropagation()
      return
    }
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault()
      navigate(event.key === "ArrowLeft" ? -1 : 1)
    }
  }
</script>

{#if entries.length}
  <section class="gallery" aria-label="Attached files">
    <div class="gallery-heading">
      <span>Attachments</span>
      <span class="gallery-hint">Select to preview</span>
    </div>
    <div class="captures">
      {#each entries as { file, index: sourceIndex }, index}
        {@const url = attachmentUrl(file)}
        {@const name = fileName(file, index)}
        {@const image = isImage(file)}
        <article class="capture">
          <button
            type="button"
            class="thumb"
            on:click={() => openPreview(index)}
            aria-label={`Preview ${name}`}
          >
            {#if url && image && !failedImages.has(url)}
              <img loading="lazy" decoding="async" src={url} alt="" on:error={imageFailed} />
              <span class="preview-hint"><Icon name="zoom-in" size={18} /></span>
            {:else}
              <span class="file-fallback">
                <Icon name={image ? "image" : "file"} size={28} />
                <span>{image ? "Image preview" : "Attachment"}</span>
              </span>
            {/if}
          </button>
          <div class="file-details">
            <div class="file-copy">
              <span class="file-name" title={name}>{name}</span>
              <span class="file-size">{sizeLabel(file)}</span>
            </div>
            {#if !readonly}
              <button
                type="button"
                class="spectrum-ActionButton spectrum-ActionButton--sizeM spectrum-ActionButton--quiet remove"
                {disabled}
                on:click={() => dispatch("remove", { index: sourceIndex, file })}
                aria-label={`Remove ${name}`}
                title="Remove from this form"
              >
                <Icon name="trash" size={17} />
              </button>
            {/if}
          </div>
        </article>
      {/each}
    </div>
  </section>
{/if}

<!-- Native dialog provides focus containment, Escape dismissal, and focus restoration. -->
<dialog
  class="lightbox"
  bind:this={dialog}
  on:close={handleClose}
  on:keydown={handleKeydown}
  aria-label="Attachment preview"
>
  {#if selectedFile}
    <div class="lightbox-header">
      <div class="lightbox-copy" aria-live="polite">
        <strong>{fileName(selectedFile, selected)}</strong>
        <span>{selected + 1} of {entries.length} · {sizeLabel(selectedFile)}</span>
      </div>
      <button
        type="button"
        class="spectrum-ActionButton spectrum-ActionButton--sizeM lightbox-button"
        on:click={closePreview}
        aria-label="Close preview"
        title="Close preview"
      >
        <Icon name="x" />
      </button>
    </div>
    <div class="lightbox-image">
      {#if selectedUrl && isImage(selectedFile) && !failedImages.has(selectedUrl)}
        <img src={selectedUrl} alt={fileName(selectedFile, selected)} on:error={imageFailed} />
      {:else}
        <div class="unavailable">
          <Icon name={isImage(selectedFile) ? "image" : "file"} size={40} />
          <strong>Preview unavailable</strong>
          <span>
            {selectedUrl
              ? "Open the original to view this attachment."
              : "This attachment no longer has a usable link."}
          </span>
        </div>
      {/if}
    </div>
    <div class="lightbox-footer">
      <div class="navigation">
        <button
          type="button"
          class="spectrum-ActionButton spectrum-ActionButton--sizeM lightbox-button"
          disabled={entries.length < 2}
          on:click={() => navigate(-1)}
          aria-label="Previous attachment"
          title="Previous attachment"
        >
          <Icon name="chevron-left" />
        </button>
        <button
          type="button"
          class="spectrum-ActionButton spectrum-ActionButton--sizeM lightbox-button"
          disabled={entries.length < 2}
          on:click={() => navigate(1)}
          aria-label="Next attachment"
          title="Next attachment"
        >
          <Icon name="chevron-right" />
        </button>
      </div>
      {#if selectedUrl}
        <a
          class="spectrum-Link original-link"
          href={selectedUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open original <Icon name="external" size={16} />
        </a>
      {/if}
    </div>
  {/if}
</dialog>

<style>
  .gallery { color: var(--spectrum-alias-text-color, inherit); }
  .gallery-heading { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; align-items: baseline; margin-bottom: 8px; font-size: var(--spectrum-global-dimension-font-size-75, 12px); font-weight: 600; }
  .gallery-hint { font-weight: 400; color: var(--spectrum-global-color-gray-700, inherit); }
  .captures { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(144px, 100%), 1fr)); gap: 12px; }
  .capture { min-width: 0; margin: 0; overflow: hidden; background: var(--spectrum-alias-background-color-default, transparent); border: 1px solid var(--spectrum-alias-border-color, currentColor); border-radius: var(--spectrum-alias-border-radius-regular, 4px); }
  button { font: inherit; cursor: pointer; -webkit-tap-highlight-color: transparent; }
  button:disabled { cursor: not-allowed; }
  button:focus-visible, a:focus-visible { outline: 2px solid var(--spectrum-alias-border-color-focus, var(--primaryColor, currentColor)); outline-offset: 2px; }
  .thumb { position: relative; display: block; width: 100%; aspect-ratio: 4 / 3; overflow: hidden; padding: 0; border: 0; background: var(--spectrum-global-color-gray-200, transparent); color: var(--spectrum-global-color-gray-700, inherit); }
  .thumb:focus-visible { outline-offset: -3px; }
  .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .preview-hint { position: absolute; right: 8px; bottom: 8px; display: grid; place-items: center; width: 28px; height: 28px; border-radius: var(--spectrum-alias-border-radius-regular, 4px); background: #0009; color: #fff; }
  .file-fallback { display: flex; height: 100%; align-items: center; justify-content: center; flex-direction: column; gap: 8px; font-size: var(--spectrum-global-dimension-font-size-75, 12px); }
  .file-details { display: flex; align-items: center; padding: 8px; gap: 4px; }
  .file-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .file-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--spectrum-global-dimension-font-size-75, 12px); }
  .file-size { font-size: var(--spectrum-global-dimension-font-size-75, 12px); color: var(--spectrum-global-color-gray-700, inherit); }
  .remove { flex-shrink: 0; display: grid; place-items: center; width: 32px; height: 32px; padding: 0; font: inherit; }
  .lightbox { box-sizing: border-box; width: min(880px, calc(100vw - 32px)); max-width: none; max-height: calc(100vh - 32px); max-height: calc(100dvh - 32px); margin: auto; padding: 0; overflow: auto; border: 1px solid var(--spectrum-alias-border-color, currentColor); border-radius: var(--spectrum-alias-border-radius-medium, 4px); background: var(--spectrum-alias-background-color-default, Canvas); color: var(--spectrum-alias-text-color, CanvasText); box-shadow: 0 8px 32px #0004; font-family: inherit; font-size: inherit; line-height: 1.5; }
  .lightbox::backdrop { background: #0006; }
  .lightbox-header, .lightbox-footer { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px; }
  .lightbox-header { border-bottom: 1px solid var(--spectrum-alias-border-color, currentColor); }
  .lightbox-copy { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .lightbox-copy strong { overflow-wrap: anywhere; font-size: inherit; font-weight: 600; }
  .lightbox-copy span { color: var(--spectrum-global-color-gray-700, inherit); font-size: var(--spectrum-global-dimension-font-size-75, 12px); }
  .lightbox-button { display: grid; place-items: center; flex-shrink: 0; width: 32px; height: 32px; padding: 0; font: inherit; }
  .lightbox-image { display: grid; place-items: center; background: var(--spectrum-global-color-gray-200, transparent); min-height: 160px; }
  .lightbox-image img { display: block; max-width: 100%; max-height: calc(100dvh - 190px); object-fit: contain; }
  .unavailable { display: flex; align-items: center; flex-direction: column; gap: 8px; padding: 48px 16px; text-align: center; color: var(--spectrum-global-color-gray-700, inherit); }
  .unavailable strong { color: var(--spectrum-alias-text-color, inherit); }
  .navigation { display: flex; gap: 8px; }
  .original-link { display: inline-flex; align-items: center; gap: 8px; font: inherit; border-radius: var(--spectrum-alias-border-radius-regular, 4px); }
  @media (hover: hover) { .remove:hover:enabled { color: var(--spectrum-semantic-negative-color-text, var(--spectrum-global-color-red-600, currentColor)); } }
  @media (pointer: coarse) { .remove, .lightbox-button { min-width: 44px; min-height: 44px; } .original-link { min-height: 44px; } }
</style>
