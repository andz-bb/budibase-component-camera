# Budibase Camera

Take photos or upload images to an attachment field in a Budibase form. The field uses the app’s font, colours and button shape.

Requires **Budibase 3.23.48 or later** with the Svelte 5 plugin runtime. Existing `plugin/camera` bindings and settings carry over.

## Set up

1. Upload the release archive under **Settings → Plugins**.
2. Add **Camera** to a form and select an **Attachment List** column under **Attachment field**.
3. Preview or run the app. Camera access requires HTTPS or localhost, browser permission and, for embedded apps, permission from the parent page.

Leave **Label** blank to show just **Open camera** and **Upload**. **Columns** controls the field width. **Compact layout** reduces button size, spacing and thumbnail size. **Preview height (px)** limits the viewfinder height and defaults to 360.

## Attach photos

Choose **Open camera** → **Take photo**, then **Retake** or **Use photo**. Captures are JPEGs up to 1920 × 1080. Mirroring affects the saved image. **Upload** keeps existing images in their original format.

Select a thumbnail to preview it or use **×** to remove it. **Save the form to persist changes.** Read-only fields still allow previews.

Failed uploads can be retried. Cancelling ignores the result, but the server may still store the file. Resetting or changing fields discards pending work. Budibase can send identical updates for validation and reset, so validation may also clear a pending photo or upload.

## Development

Use Node.js 22 or later and Yarn 1.

```sh
yarn install --frozen-lockfile
yarn test
yarn build
yarn verify:build
```

Install `dist/camera-1.1.0.tar.gz` to [test in Budibase](docs/browser-qa.md). Use `yarn watch` during development. The plugin shares Budibase’s Svelte runtime, so check runtime compatibility before upgrading the pinned compiler.
