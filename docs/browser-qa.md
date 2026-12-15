# Camera 1.0 browser verification

Verified on 7 September 2026 in a real local Budibase app using the built plugin archive and the browser camera. The final persistence and reset checks used a separate Camera 1.0 QA app with one component bound to each attachment field.

## Native appearance

- Checked all eight combinations of **Light, Dark, Nord, and Midnight** with **Inter and Source Sans** in the real builder. Computed field colors, field font, and button font followed the selected settings.
- Confirmed the gallery and open image viewer in the running app with Midnight and Source Sans.
- Compared the camera's primary button with the native Save button: font, background color, and border radius matched.

## Capture, attachments, and persistence

- The editor renders without requesting camera access. The running form enables the camera and image picker.
- Real camera capture, review, retake, composition grid, mirroring, switching cameras, and closing worked. Capturing releases the live preview; Retake restarts it.
- At a 390 px viewport, captured a 129 KB JPEG, selected **Use photo**, and saved it. The form reset cleared both the gallery and status message; reopening the row showed the saved photo.
- PNG upload and Save/reset cleared the new-row gallery, and reopening the row confirmed persistence.
- Repeated upload produced two attachments. Arrow-key navigation reached **2 of 2** in the viewer.
- Removing an attachment, saving, and reopening the row preserved the remaining attachment.
- Resetting while the camera was live removed the video element and closed the viewfinder.
- Read-only fields allowed image preview without editing. Disabled fields prevented editing.
- The viewer displayed uploaded images, and Escape returned focus to the thumbnail.
- Non-image selection was rejected without replacing attachments. A server-rejected image retained its selection for retry; a subsequent PNG upload succeeded.

## Narrow layouts and regressions

A 320 px viewport exposed clipped action buttons. The layout was corrected to stack them, with no horizontal overflow. Camera capture was also exercised at 390 px.

Browser testing found and fixed disabled controls on initial registration, stale success messages after invalid selection, and pending camera/upload work surviving a form reset.

## Follow-up checks on 15 December 2026

Mounted the release bundle in the internal browser with Svelte 5.40.2, Spectrum styles, a canvas video stream and a simulated Budibase form and upload API. These checks used a 320 px wide field.

- Pressing Escape while permission was pending restored focus to **Open camera**. Granting permission afterwards left no live stream.
- Capture and retake released the stream for review. During upload, focus moved to **Cancel**, then to **Retry** on failure. Retrying added the photo once and returned focus to **Open camera**.
- A second capture appended a photo. Right Arrow reached the second preview, Escape returned focus to the first thumbnail, and removing the first photo left the second in place.
- Resetting the live form stopped the stream and cleared the gallery.

The native file chooser stalled in this browser run. Mounted component tests cover late file selections after reset or rebinding, delayed field registration, incomplete batch responses and overlapping uploads. The real device and database checks above are from September.

## Reproduce

1. Run `yarn test`, `yarn build`, and `yarn verify:build`, then install `dist/camera-1.0.0.tar.gz` in Budibase.
2. Create a table with an attachment field and a form with one Camera component bound to it. Configure Save row followed by Reset form.
3. Run the app on localhost or HTTPS. Capture, retake, use a photo, save, and reopen the row. Repeat with image uploads, removal, and reset while the camera is open.
4. Check the field and viewer with all four themes and both fonts, plus read-only/disabled states and 320 px and 390 px viewports.
5. `tests/fixtures/photo-card.png` supplies an upload fixture; `invalid.txt` tests image-only validation. `photo-card.svg` can exercise an installation's SVG upload restrictions.

Automated tests simulate device and form APIs for lifecycle failures and races; the capture, persistence, theme, and layout results above were checked in the browser.
