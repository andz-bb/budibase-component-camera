// Retain the source index so sparse attachment values remove the intended file.
export const attachmentEntries = value =>
  (Array.isArray(value) ? value : value ? [value] : [])
    .map((file, index) => ({ file, index }))
    .filter(({ file }) => !!file)

export const attachmentName = (file, index = 0) =>
  typeof file?.name === "string" && file.name.trim()
    ? file.name.trim()
    : `Photo ${index + 1}`

export const attachmentUrl = (file, baseUrl = globalThis.location?.href) => {
  if (typeof file?.url !== "string" || !file.url.trim()) return null
  try {
    const url = new URL(file.url, baseUrl)
    return ["http:", "https:", "blob:"].includes(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

export const isImageAttachment = file => {
  const type = typeof file?.type === "string" ? file.type.trim().toLowerCase() : ""
  const name = typeof file?.name === "string" ? file.name : ""
  const extension = typeof file?.extension === "string" && file.extension.trim()
    ? file.extension
    : name.split(".").pop() || ""
  return type.startsWith("image/") ||
    ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif", "heic", "heif"]
      .includes(extension.trim().replace(/^\./, "").toLowerCase())
}

export const attachmentSize = file => {
  const bytes = typeof file?.size === "number" || typeof file?.size === "string"
    ? Number(file.size)
    : 0
  if (!Number.isFinite(bytes) || bytes <= 0) return isImageAttachment(file) ? "Image" : "Attachment"
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
}
