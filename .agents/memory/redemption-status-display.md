---
name: Redemption status display
description: Avoid redundant wording and show the user's actual payout request state.
---

Display one current redemption state at a time, followed by a distinct explanation or next step. Do not stack a general “request sent” heading above a second line that repeats the status.

**Why:** The user said “Resgate solicitado” followed by “Status: Resgate em análise” felt confusing, and asked how request statuses are usually presented.

**How to apply:** Render the actual state for the signed-in user's own request; keep the supporting sentence about what happens next, and never hard-code one status for every redeemed bid.
