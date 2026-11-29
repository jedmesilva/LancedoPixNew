---
name: Redemption status display
description: Avoid redundant wording and show the user's actual payout request state.
---

For a new or under-review request, show “Resgate solicitado” followed by “Sua solicitação está em análise!” Do not prefix the second line with “Status:” or add payment-method or manual/automated-process explanations.

**Why:** The user clarified that the request heading should say what was requested and the next line should state its current status in plain language.

**How to apply:** Render the actual state for the signed-in user's own request. Use the exact two-line copy for requested and under-review states; use a concise single label for completed or rejected requests.
