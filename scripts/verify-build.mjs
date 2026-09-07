import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { runInNewContext } from "node:vm"
import { extract, list } from "tar"
import * as svelte from "svelte"
import * as svelteInternal from "svelte/internal/client"
import * as svelteStore from "svelte/store"
import { bundleHash, validateSchema } from "./build-utils.mjs"

const pkg = JSON.parse(await readFile("package.json", "utf8"))
const file = resolve("dist", `${pkg.name}-${pkg.version}.tar.gz`)
const entries = []
await list({ file, onReadEntry: entry => entries.push(entry.path) })
assert.deepEqual(entries.sort(), ["package.json", "plugin.min.js", "schema.json"])

const temporary = await mkdtemp(join(tmpdir(), "camera-build-"))
try {
  await extract({ file, cwd: temporary })
  const bundle = await readFile(join(temporary, "plugin.min.js"))
  const schema = JSON.parse(await readFile(join(temporary, "schema.json"), "utf8"))
  const archivePkg = JSON.parse(await readFile(join(temporary, "package.json"), "utf8"))
  validateSchema(schema, archivePkg)
  assert.deepEqual(archivePkg, pkg, "Archive package metadata is stale")
  assert.equal(schema.version, pkg.version, "Archive schema version is stale")
  assert.equal(schema.hash, bundleHash(bundle), "Archive hash does not match its bundle")
  assert(bundle.equals(await readFile("dist/plugin.min.js")), "Archive bundle is stale")
  assert.match(bundle.toString(), /##BUDIBASE_CUSTOM_COMPONENTS##/, "Plugin registration is missing")
  assert.match(bundle.toString(), /svelteInternal/, "Svelte runtime should be provided by Budibase")
  const registered = []
  const window = { registerCustomComponent: component => registered.push(component) }
  runInNewContext(bundle.toString(), { window, svelte, svelteInternal, svelteStore })
  assert.equal(registered.length, 1, "Plugin must register exactly once")
  assert.equal(registered[0].version, pkg.version)
  assert.equal(registered[0].schema.schema.name, pkg.name)
  assert.equal(typeof registered[0].Component, "function")
  assert.equal(window["##BUDIBASE_CUSTOM_COMPONENTS##"][0], registered[0])
  console.log(`Verified ${file} (${bundle.length.toLocaleString()} bytes of JavaScript)`)
} finally {
  await rm(temporary, { recursive: true, force: true })
}
