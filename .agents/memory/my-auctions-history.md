---
name: My auctions history
description: Product rule for the user's “Meus leilões” list.
---

“Meus leilões” is historical: include only disputes that have ended, never the active or upcoming dispute. The API must provide this history separately from active-dispute bid state.

**Why:** The user explicitly said the list should contain only auctions already disputed and that the backend must enforce this because the list is history.

**How to apply:** Filter history by the ended dispute status in the backend. Keep any active bid information in a separate response field for live participation behavior, and make the account history view consume only the ended-history field.
