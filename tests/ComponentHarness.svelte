<script>
  import Component from "../src/Component.svelte"

  let field = $state("photos")
  export function changeField(value) {
    field = value
  }
</script>

<Component {field} label="Inspection photos" />
