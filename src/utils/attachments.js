export const attachmentList = value => (Array.isArray(value) ? value : value ? [value] : [])

// Retain the source index so sparse attachment values remove the intended file.
export const attachmentEntries = value =>
  attachmentList(value)
    .map((file, index) => ({ file, index }))
    .filter(({ file }) => !!file)

export const attachmentName = (file, index = 0) =>
  typeof file?.name === "string" && file.name.trim() ? file.name.trim() : `Photo ${index + 1}`

export const attachmentUrl = (file, baseUrl = globalThis.location?.href) => {
  if (typeof file?.url !== "string" || !file.url.trim()) return null
  try {
    const url = new URL(file.url, baseUrl)
    return ["http:", "https:", "blob:"].includes(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

const imageExtensions = new Set([
  "avif",
  "bmp",
  "gif",
  "heic",
  "heif",
  "ico",
  "jpeg",
  "jpg",
  "png",
  "svg",
  "tif",
  "tiff",
  "webp",
])

const hasImageExtension = file => {
  const name = typeof file?.name === "string" ? file.name : ""
  const extension =
    typeof file?.extension === "string" && file.extension.trim()
      ? file.extension
      : name.includes(".")
        ? name.split(".").pop()
        : ""
  return imageExtensions.has(extension.trim().replace(/^\./, "").toLowerCase())
}

// The picker supplies a MIME type when available. Stored attachments may only
// have a filename, or a generic MIME type supplied by the storage provider.
export const isImageFile = file =>
  file.type ? file.type.toLowerCase().startsWith("image/") : hasImageExtension(file)

export const isImageAttachment = file =>
  (typeof file?.type === "string" && file.type.trim().toLowerCase().startsWith("image/")) ||
  hasImageExtension(file)

export const attachmentSize = file => {
  const bytes = typeof file?.size === "number" || typeof file?.size === "string" ? Number(file.size) : 0
  if (!Number.isFinite(bytes) || bytes <= 0) return isImageAttachment(file) ? "Image" : "Attachment"
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
}
