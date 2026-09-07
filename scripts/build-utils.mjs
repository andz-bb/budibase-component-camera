import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { create } from "tar"

const object = value => value && typeof value === "object" && !Array.isArray(value)
const nonempty = value => typeof value === "string" && value.trim().length > 0

// Budibase's component schema contract, checked locally without installing its
// server/database dependencies. See backend-core/src/plugin/utils.ts upstream.
export function validateSchema(schema, pkg) {
  assert(object(pkg), "package.json must contain an object")
  for (const key of ["name", "version", "description"]) {
    assert(nonempty(pkg[key]), `package.json must include ${key}`)
  }
  assert(/^[a-z0-9][a-z0-9._-]*$/.test(pkg.name), "Plugin name must be a safe filename")
  assert(/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(pkg.version), "Plugin version must use semver")
  assert(object(schema) && schema.type === "component", "Plugin type must be component")
  assert(object(schema.metadata), "Plugin metadata must be an object")
  assert.equal(schema.metadata.svelteMajor, 5, "Plugin must declare Svelte 5 compatibility")
  assert(object(schema.schema), "Plugin schema must be an object")
  assert.equal(schema.schema.name, pkg.name, "Package and component names must match")
  assert(Array.isArray(schema.schema.settings), "Component settings must be an array")
  const keys = new Set()
  for (const setting of schema.schema.settings) {
    assert(object(setting), "Each setting must be an object")
    assert(nonempty(setting.type) && nonempty(setting.key), "Each setting needs a type and key")
    assert(!keys.has(setting.key), `Duplicate setting key: ${setting.key}`)
    keys.add(setting.key)
  }
}

export const bundleHash = contents => createHash("sha1").update(contents).digest("hex")

export async function packagePlugin(root = process.cwd()) {
  const dist = resolve(root, "dist")
  const schema = JSON.parse(await readFile(resolve(root, "schema.json"), "utf8"))
  const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"))
  validateSchema(schema, pkg)
  const bundle = await readFile(resolve(dist, "plugin.min.js"))
  const metadata = { ...schema, hash: bundleHash(bundle), version: pkg.version }
  await mkdir(dist, { recursive: true })
  await writeFile(resolve(dist, "schema.json"), JSON.stringify(metadata, null, 2) + "\n")
  await writeFile(resolve(dist, "package.json"), JSON.stringify(pkg, null, 2) + "\n")

  const archive = resolve(dist, `${pkg.name}-${pkg.version}.tar.gz`)
  const temporary = `${archive}.tmp`
  try {
    await create(
      { file: temporary, gzip: true, cwd: dist, portable: true, mtime: new Date(0) },
      ["plugin.min.js", "schema.json", "package.json"]
    )
    // Watchers see a complete archive; a failed build preserves the previous one.
    await rename(temporary, archive)
  } finally {
    await rm(temporary, { force: true })
  }
  for (const filename of await readdir(dist)) {
    if (filename.startsWith(`${pkg.name}-`) && filename.endsWith(".tar.gz") && resolve(dist, filename) !== archive) {
      await rm(resolve(dist, filename))
    }
  }
  return archive
}
