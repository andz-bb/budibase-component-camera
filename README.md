# Budibase Camera

Capture, review, and attach photos directly in a Budibase form. Version 1.0 replaces the original interface with a responsive camera viewfinder, a review step, and an attachment gallery while keeping existing field bindings and settings compatible.

Requires **Budibase 3.23.48 or newer** with the Svelte 5 plugin runtime. The plugin keeps the name `camera`, so existing `plugin/camera` components continue to resolve after an update.

## Install

1. Download the release archive, or build `dist/camera-1.0.0.tar.gz` using the commands below.
2. In Budibase, open **Settings → Plugins** and upload the `.tar.gz` archive. Updating an existing installation replaces the camera plugin for apps that use it.
3. Add **Camera** inside a form and choose its **Attachment field**. The form must use a data source that supports Budibase attachment uploads.
4. Run or preview the app to use the camera. The builder displays the component without requesting camera access.

Camera access requires HTTPS or localhost and browser permission. An embedded app also needs its parent page to permit camera access. **Choose images** provides a device file picker when a camera is unavailable.

## Taking photos

- Select **Open camera**, then allow access when your browser asks. The component requests video only.
- Use the viewfinder controls to switch cameras, mirror the picture, or display a composition grid. Camera switching depends on the devices available to the browser.
- Select the shutter to capture. Review the result, then choose **Retake** or **Use photo**. The camera is released while you review.
- **Use photo** uploads the capture and adds it to the attachment field. **Choose images** can add several existing images to a multi-attachment field.
- Select a gallery thumbnail for a larger preview. Navigate with the previous/next buttons or arrow keys, open the original file, or close the preview with Escape.
- Remove unwanted attachments with the trash button. **Save or submit the form to persist additions and removals to the row.**

Captures preserve the camera frame's aspect ratio and are encoded as JPEG, fitting within 1920 × 1080 pixels without cropping or upscaling. Mirroring applies to both the live preview and saved capture. Existing image files are uploaded in their original format.

## Settings

| Setting | Key | Behavior |
| --- | --- | --- |
| Attachment field | `field` | The form field receiving photos. Required. |
| Label | `label` | Optional field label. |
| Columns | `span` | Existing form layout setting: `6`, `3`, or `2`. |
| Compact layout | `compact` | Reduces spacing for smaller forms. Defaults to `false`. |
| Preview height (px) | `previewHeight` | Maximum viewfinder height, constrained by the viewport and camera aspect ratio. Defaults to `360`. Existing values remain valid. |

The component respects the form field's disabled and read-only states and displays validation errors. Attachment previews remain available in read-only forms.

## App appearance

The camera uses Budibase's Spectrum buttons and controls. The field and attachment preview inherit the app's theme colors and selected font. Primary buttons follow the app's accent color and button roundness. Change these in the app's **Theme** settings; the plugin has no separate appearance settings.

The standard app themes are **Light**, **Dark**, **Nord**, and **Midnight**. Both **Inter** and **Source Sans** use the font supplied by the app. The live camera image itself retains its natural colors.

## Reliability and limits

The camera closes when you close the viewfinder, capture a photo, reset the form, leave the page, hide the tab, or make the field unavailable. Canceled permission requests release their stream if permission is granted later. Temporary capture URLs are released when discarded, uploaded, or unmounted. Resetting the form also discards a photo under review and ignores pending upload results.

An upload failure retains the capture or file selection for retry. Canceling an upload prevents its result from changing the form; Budibase's upload API does not expose cancellation of a request already sent to the server. Uploaded files may therefore exist in attachment storage even if you cancel or leave a form without saving it.

Image preview support depends on the browser. HEIC/HEIF and other unsupported image formats still offer **Open original**. File size limits, storage permissions, and upload availability are controlled by your Budibase installation.

## Development

Use Node.js 22 or newer and Yarn 1:

```sh
yarn install --frozen-lockfile
yarn test
yarn build
yarn verify:build
```

`yarn watch` rebuilds the archive as source files change. Upload the rebuilt archive in Budibase, or use a local Budibase server configured to watch the plugin directory. Reload the running app if it has not refreshed automatically.

The bundle uses Budibase's shared Svelte runtime and includes its own CSS. Svelte's compiler is pinned to `5.40.2`; upgrading it requires checking that the target Budibase runtime exposes the generated helpers. The build validates plugin metadata, writes the version and bundle hash, and completes the archive before publishing it to disk. Only `plugin.min.js`, `schema.json`, and `package.json` are included.

`yarn test` covers camera readiness, cancellation, encoding, media cleanup, and archive consistency. It also compiles and mounts the real Svelte component in Happy DOM, with simulated Budibase and device APIs, to exercise initial field registration, field/step changes, capture/review/upload, permission and upload failures, cancellation, disposal, and inherited theme colors and fonts. `yarn verify:build` independently extracts the release archive, verifies its contents, version, and bundle hash, and loads it against the expected Svelte globals to check component registration.

Before a release, test the archive in a real Budibase form: permission allowed/denied, capture and retake, mirror and camera switching, multiple image selection, upload retry, attachment removal, form submission and reload, read-only/disabled fields, a narrow viewport, and leaving the camera open while changing tabs. Check the field and attachment preview in all four standard themes with both fonts. Browser tests should confirm both the interface and that the device stops streaming when expected.
