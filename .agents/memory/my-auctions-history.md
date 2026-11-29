---
name: My auctions history
description: Product rule for the user's “Meus leilões” list.
---

“Meus leilões” is historical: include only disputes that have ended, never the active or upcoming dispute. The API must return one auction/dispute summary per completed auction the user participated in, not a list of bid records. It can use the user's bids to establish participation and summarize their result, but the response entity is the auction.

**Why:** The user explicitly said the list should contain only auctions already disputed and that the backend must enforce this because the list is history. They also clarified that the API should return auctions the user participated in, not bids.

**How to apply:** Query ended disputes joined to the signed-in user's bids, summarize one record per dispute, and return those records in a dedicated history field. Keep active bid information separate for live participation behavior, and make the account history view consume only the auction summaries.
