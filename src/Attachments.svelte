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
  export let compact = false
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

<section class="gallery" class:compact aria-label="Attached files">
  {#each entries as { file, index: sourceIndex }, index}
    {@const url = attachmentUrl(file)}
    {@const name = fileName(file, index)}
    {@const image = isImage(file)}
    <div class="capture">
      <button
        type="button"
        class="thumb"
        on:click={() => openPreview(index)}
        aria-label={`Preview ${name}`}
        title={name}
      >
        {#if url && image && !failedImages.has(url)}
          <img loading="lazy" decoding="async" src={url} alt="" on:error={imageFailed} />
        {:else}
          <Icon name={image ? "image" : "file"} size={22} />
          <span>{name}</span>
        {/if}
      </button>
      {#if !readonly}
        <button
          type="button"
          class="spectrum-ActionButton spectrum-ActionButton--sizeS remove"
          {disabled}
          on:click={() => dispatch("remove", { index: sourceIndex, file })}
          aria-label={`Remove ${name}`}
          title="Remove"
        >
          <Icon name="x" size={14} />
        </button>
      {/if}
    </div>
  {/each}
</section>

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
        <span>{sizeLabel(selectedFile)}</span>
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
          <span>Preview unavailable</span>
        </div>
      {/if}
    </div>
    {#if entries.length > 1 || selectedUrl}
      <div class="lightbox-footer">
        {#if entries.length > 1}
          <div class="navigation">
            <button
              type="button"
              class="spectrum-ActionButton spectrum-ActionButton--sizeM lightbox-button"
              on:click={() => navigate(-1)}
              aria-label="Previous attachment"
              title="Previous attachment"
            >
              <Icon name="chevron-left" />
            </button>
            <span aria-live="polite">{selected + 1} of {entries.length}</span>
            <button
              type="button"
              class="spectrum-ActionButton spectrum-ActionButton--sizeM lightbox-button"
              on:click={() => navigate(1)}
              aria-label="Next attachment"
              title="Next attachment"
            >
              <Icon name="chevron-right" />
            </button>
          </div>
        {/if}
        {#if selectedUrl}
          <a
            class="spectrum-Link spectrum-Link--secondary original-link"
            href={selectedUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open original <Icon name="external" size={16} />
          </a>
        {/if}
      </div>
    {/if}
  {/if}
</dialog>

<style>
  .gallery {
    display: flex;
    flex-wrap: wrap;
    gap: var(--camera-gap);
    color: var(--spectrum-alias-text-color, inherit);
  }
  .capture { position: relative; width: min(96px, 100%); }
  .compact .capture { width: min(72px, 100%); }
  button { font: inherit; cursor: pointer; }
  button:focus-visible, a:focus-visible {
    outline: 2px solid var(--spectrum-alias-border-color-focus, currentColor);
    outline-offset: 2px;
  }
  .thumb {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    box-sizing: border-box;
    width: 100%;
    aspect-ratio: 1;
    overflow: hidden;
    padding: 0;
    border: var(--spectrum-alias-border-size-thin, 1px) solid var(--spectrum-alias-border-color);
    border-radius: var(--spectrum-alias-border-radius-regular);
    background: var(--spectrum-global-color-gray-100);
    color: inherit;
    cursor: zoom-in;
  }
  .thumb:hover { border-color: var(--spectrum-alias-border-color-hover); }
  .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .thumb span {
    max-width: 90%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--spectrum-global-dimension-font-size-75);
  }
  .remove {
    position: absolute;
    inset-block-start: 4px;
    inset-inline-end: 4px;
    width: 24px;
    min-width: 24px;
    height: 24px;
    padding: 0;
  }
  .lightbox { box-sizing: border-box; width: min(880px, calc(100vw - 32px)); max-width: none; max-height: calc(100vh - 32px); max-height: calc(100dvh - 32px); margin: auto; padding: 0; overflow: auto; border: 1px solid var(--spectrum-alias-border-color, currentColor); border-radius: var(--spectrum-alias-border-radius-medium, 4px); background: var(--spectrum-alias-background-color-default, Canvas); color: var(--spectrum-alias-text-color, CanvasText); box-shadow: 0 8px 32px #0004; font-family: inherit; font-size: inherit; line-height: 1.5; }
  .lightbox::backdrop { background: #0006; }
  .lightbox-header, .lightbox-footer { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px; }
  .lightbox-header { border-bottom: 1px solid var(--spectrum-alias-border-color, currentColor); }
  .lightbox-copy { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .lightbox-copy strong { overflow-wrap: anywhere; font-size: inherit; font-weight: 600; }
  .lightbox-copy span { color: var(--spectrum-global-color-gray-700, inherit); font-size: var(--spectrum-global-dimension-font-size-75, 12px); }
  .lightbox-button { display: grid; place-items: center; flex-shrink: 0; width: 32px; height: 32px; padding: 0; font: inherit; }
  .lightbox-image { display: grid; place-items: center; background: var(--spectrum-global-color-gray-200, transparent); min-height: 160px; }
  .lightbox-image img { min-width: 0; display: block; max-width: 100%; max-height: calc(100dvh - 190px); object-fit: contain; }
  .unavailable { display: flex; align-items: center; flex-direction: column; gap: 8px; padding: 48px 16px; text-align: center; color: var(--spectrum-global-color-gray-700, inherit); }
  .lightbox-footer { flex-wrap: wrap; gap: 8px; }
  .navigation { display: flex; align-items: center; gap: 8px; }
  .original-link { margin-inline-start: auto; display: inline-flex; align-items: center; gap: 8px; font: inherit; border-radius: var(--spectrum-alias-border-radius-regular, 4px); }
  @media (hover: hover) { .remove:hover:enabled { color: var(--spectrum-semantic-negative-color-text, var(--spectrum-global-color-red-600, currentColor)); } }
  @media (pointer: coarse) { .remove, .lightbox-button { min-width: 44px; min-height: 44px; } .original-link { min-height: 44px; } }
</style>
