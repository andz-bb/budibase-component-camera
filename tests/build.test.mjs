import assert from "node:assert/strict"
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { extract, list } from "tar"
import { bundleHash, packagePlugin, validateSchema } from "../scripts/build-utils.mjs"

const pkg = { name: "camera", version: "1.0.0", description: "Camera field" }
const schema = {
  type: "component",
  metadata: { svelteMajor: 5 },
  schema: { name: "camera", settings: [{ key: "field", type: "field/attachment" }] },
}

test("invalid plugin metadata cannot produce an upload archive", () => {
  assert.throws(() => validateSchema(schema, { ...pkg, name: "../camera" }), /safe filename/)
  assert.throws(() => validateSchema({ ...schema, metadata: { svelteMajor: 4 } }, pkg), /Svelte 5/)
  assert.throws(() => validateSchema({ ...schema, schema: { ...schema.schema, settings: [schema.schema.settings[0], schema.schema.settings[0]] } }, pkg), /Duplicate setting key/)
})

test("packaging waits for complete archive and refreshes bundle hash on rebuild", async () => {
  const root = await mkdtemp(join(tmpdir(), "camera-package-test-"))
  try {
    await mkdir(join(root, "dist"))
    await writeFile(join(root, "package.json"), JSON.stringify(pkg))
    await writeFile(join(root, "schema.json"), JSON.stringify(schema))
    let previousArchive
    for (const bundle of ["first build", "changed build"]) {
      await writeFile(join(root, "dist", "plugin.min.js"), bundle)
      const file = await packagePlugin(root)
      const entries = []
      await list({ file, onReadEntry: entry => entries.push(entry.path) })
      assert.deepEqual(entries.sort(), ["package.json", "plugin.min.js", "schema.json"])
      const extracted = join(root, "extracted")
      await mkdir(extracted, { recursive: true })
      await extract({ file, cwd: extracted })
      assert.equal(await readFile(join(extracted, "plugin.min.js"), "utf8"), bundle)
      const metadata = JSON.parse(await readFile(join(extracted, "schema.json"), "utf8"))
      assert.equal(metadata.hash, bundleHash(bundle))
      assert.equal(metadata.version, pkg.version)
      const archive = await readFile(file)
      if (previousArchive) assert(!archive.equals(previousArchive))
      previousArchive = archive
    }
    const file = await packagePlugin(root)
    assert((await readFile(file)).equals(previousArchive), "Identical builds must create identical archives")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
