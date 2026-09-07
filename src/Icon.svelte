<script>
  export let name = "camera"
  export let size = 20

  const paths = {
    camera: "M14.5 4h-5L7.7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3.7L14.5 4ZM16 13.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
    image: "M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM3 16l5-5 4 4 3-3 6 6M8 7h.01",
    upload: "M12 16V3m-5 5 5-5 5 5M4 15v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5",
    x: "m6 6 12 12M18 6 6 18",
    check: "m5 12 4 4L19 6",
    refresh: "M3 10a9 9 0 1 1 2 8M3 4v6h6",
    flip: "M12 3v2m0 3v2m0 3v2m0 3v3M8 5 2 19h6V5Zm8 0 6 14h-6V5Z",
    grid: "M8 3v18M16 3v18M3 8h18M3 16h18",
    "switch-camera": "M7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3M9 4l3-2 3 2M12 2v7m3 6-3 2-3-2m3 2v-7",
    shield: "m12 2 8 3v6c0 5-8 10-8 10S4 16 4 11V5l8-3Zm-4 9 3 3 5-6",
    alert: "M12 8v5m0 3h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
    file: "M14 2H5a1 1 0 0 0-1 1v18a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V8l-6-6Zm0 0v6h6M8 13h8m-8 4h5",
    trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
    external: "M14 3h7v7M21 3 10 14M10 3H4a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-6",
    "chevron-left": "m15 5-7 7 7 7",
    "chevron-right": "m9 5 7 7-7 7",
    download: "M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4",
    "zoom-in": "M11 8v6m-3-3h6m3 6 4 4M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z",
    lock: "M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5V10Zm7 5v2",
  }
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.7"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  focusable="false"
>
  <path d={paths[name] || paths.camera} />
</svg>

<style>
  svg {
    display: block;
    flex-shrink: 0;
  }
</style>
