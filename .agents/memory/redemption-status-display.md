---
name: Redemption status display
description: Avoid redundant wording and show the user's actual payout request state.
---

Display only one concise redemption-state label at a time. Do not add supporting copy about payment method, manual or automated review, or other process details to the status component.

**Why:** The user said “Resgate solicitado” followed by “Status: Resgate em análise” felt confusing, and clarified that process explanations are not statuses and are not useful in this component.

**How to apply:** Render the actual state for the signed-in user's own request as a single label; never hard-code one status for every redeemed bid.
