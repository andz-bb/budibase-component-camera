<script>
  import Component from "../src/Component.svelte"

  let { compact = false, span = 6, label = "Inspection photos", previewHeight = "360" } = $props()
  let field = $state("photos")
  export function changeField(value) {
    field = value
  }
</script>

<Component {field} {label} {compact} {span} {previewHeight} />
