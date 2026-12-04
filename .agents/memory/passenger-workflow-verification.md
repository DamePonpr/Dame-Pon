---
name: Passenger workflow verification
description: Safe local browser verification for passenger booking and quote flows.
---

Passenger booking browser scenarios should use the offline web exports and synthetic loopback services in the repository's workflow-verification harness. Treat every quoted fare, category count, and trip in those runs as test data only; the browser must not reach Supabase or external providers.

**Why:** The workflow includes writes and confirmations, so a real remote backend would risk creating actual trips or confusing synthetic commercial terms with approved prices.

**How to apply:** Build only the web fixture bundles with the harness's placeholder environment, restrict browser traffic to loopback fixture ports, and keep remote Supabase verifiers out of the run.
