import json from "@rollup/plugin-json"
import terser from "@rollup/plugin-terser"
import svelte from "rollup-plugin-svelte"
import { readFile } from "node:fs/promises"
import { packagePlugin, validateSchema } from "./scripts/build-utils.mjs"

// Budibase supplies these modules. Keep the compiler pinned to the host runtime
// so generated components do not require newer, unavailable internal helpers.
const svelteGlobals = {
  svelte: "svelte",
  "svelte/store": "svelteStore",
  "svelte/internal/client": "svelteInternal",
  "svelte/internal/disclose-version": "svelteInternal",
  "svelte/internal/flags/legacy": "svelteInternal",
  "svelte/transition": "svelteTransition",
  "svelte/animate": "svelteAnimate",
  "svelte/motion": "svelteMotion",
  "svelte/easing": "svelteEasing",
  "svelte/events": "svelteEvents",
}

export default {
  input: "index.js",
  external: id => id === "svelte" || id.startsWith("svelte/"),
  output: {
    sourcemap: process.env.ROLLUP_WATCH ? "inline" : false,
    format: "iife",
    file: "dist/plugin.min.js",
    name: "plugin",
    globals: id => {
      if (!svelteGlobals[id]) {
        throw new Error(`Budibase does not expose the Svelte module: ${id}`)
      }
      return svelteGlobals[id]
    },
  },
  plugins: [
    {
      name: "budibase-package",
      async buildStart() {
        for (const file of ["schema.json", "package.json"]) {
          this.addWatchFile(file)
        }
        const schema = JSON.parse(await readFile("schema.json", "utf8"))
        const pkg = JSON.parse(await readFile("package.json", "utf8"))
        validateSchema(schema, pkg)
      },
      // A single awaited hook orders schema/version/hash writes before archiving.
      // tar's file API resolves only after the archive has finished writing.
      async writeBundle() {
        await packagePlugin()
      },
    },
    svelte({
      emitCss: false,
    }),
    json(),
    terser(),
  ],
}
