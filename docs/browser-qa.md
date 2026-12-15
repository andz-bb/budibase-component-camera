# Camera 1.1 browser checks

## 15 December 2026 · component checks

Ran the built plugin alongside Budibase’s Save button with the app’s Spectrum styles and fonts. A canvas supplied the video stream. The form and upload APIs were simulated.

- **Open camera** matched Save in height, vertical padding, colours, font and corner radius across Light, Dark, Nord and Midnight with both Inter and Source Sans 3.
- At 220 px, the idle buttons stacked and the live controls fitted on one row. At 320 px, three thumbnails fitted on one row.
- Closing during permission released the late stream. Capture stopped the camera, retake restarted it and reset cleared the field.
- A failed upload focused **Retry**. Retrying added the photo once and returned focus to **Open camera**. Arrow keys changed previews and Escape returned focus to the thumbnail.

The native file chooser stalled during this run. Mounted tests covered selection, late picker results, incomplete uploads and resets.

## 7 September 2026 · earlier app checks

The earlier build ran in a local Budibase app with a real camera. Capture, retake, grid, mirror, camera switching, PNG uploads, removal and reset worked. Saving and reopening rows confirmed additions and removals persisted. Checks also covered both fonts in all four themes, disabled and read-only fields, keyboard previews and 320 px and 390 px viewports.

## Before release

1. Install the verified archive in Budibase. Add Camera to a form bound to an Attachment List column. Configure Save row followed by Reset form.
2. On HTTPS or localhost, test allowing and denying camera access, switching cameras, capture, retake and leaving the tab. Confirm the device stops streaming.
3. Upload multiple images, save and reopen the row. Remove one image and repeat. Check retry after a failed upload and reset during capture and upload.
4. Check narrow columns, side labels, compact layout, disabled and read-only fields, keyboard navigation and theme changes.

Upload fixtures are in [tests/fixtures](../tests/fixtures). Use `photo-card.png` for a valid image, `invalid.txt` for a non-image and `photo-card.svg` to check SVG restrictions.
