# Run a weekly maintenance audit

Save this as `.github/workflows/weekly-maintenance.yml` on your default branch.
It requests an audit every Monday at 08:17 UTC. To try it immediately, open
**Actions → Weekly maintenance audit → Run workflow**.

```yaml
name: Weekly maintenance audit
on:
  schedule:
    - cron: '17 8 * * 1'
  workflow_dispatch:

permissions:
  contents: read

jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: brunnojob/reporelief@4a5c2e79672fcd17991ff5f3fbc0edaedf84a2a4 # v1.1.0
        id: audit
      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: maintenance-plan
          path: ${{ steps.audit.outputs.report }}
          if-no-files-found: error
```

Checkout uses GitHub's built-in token. You don't need to configure an API key or
install dependencies. The audit runs offline after setup and reads your repository
configuration. Findings are advisory.

Open the completed run and download **maintenance-plan** under **Artifacts**.
Review `maintenance.md` for private paths or snippets before sharing it.
