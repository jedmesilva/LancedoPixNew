---
name: Recent-bid visual hierarchy
description: Visual treatment for the live hero, victory card, and recent-bids list.
---

Keep the current leader, circular timer, and dynamic guidance message inside the hero card; place the guidance directly below the current-bid row, not as a separate card. Treat the guidance as secondary helper text using the app's existing `.nt` style, without its own border, box, icon, or bright color. The recent-bids list must include the current bid immediately, including the first accepted bid, and show the latest four unique bids in order. Mark the current row with a crown icon only, without a visible text badge; only describe older rows as superseded. Reduce older rows by rank. Show a related result card after a win, with the prize, bonus, winning bid, and winner.

When an active dispute has no leader yet, show the minimum valid opening bid as the hero value under “Lance inicial,” rather than “Lance atual” or R$ 0,00. Keep the action button explicit that this is the first bid; this is presentation-only.

For user-facing bid copy, use direct factual wording such as “Lance atual”; avoid ranking language and metaphors such as “líder” or “topo.”

Keep the prototype icon beside the “Lance atual” label. Do not add visible caption text such as “restantes” beneath the circular timer; keep timer context screen-reader-only.

Use the primary text color for the current bidder name and ordinary timer digits, not the green accent. Reserve green for status accents and red for timer urgency.

Animate the current-bid highlight whenever a new live bid arrives, whether the leader is the signed-in user or another participant. Do not replay it on initial load, timer updates, or round transitions.

**Why:** The user said hiding the current bid from the recent list makes the first bid disappear until another bid arrives, which makes the sequence confusing. The user also asked for exact recency values rather than estimates such as “há poucos segundos,” corrected the extra timer caption, requested the missing label icon, rejected green on the name and timer, asked for the bid effect on bids from everyone, preferred the minimum opening bid instead of zero, explicitly rejected user-facing ranking language, and on 2026-11-28 specified “Lance inicial” for the no-bid label. On 2026-11-29, the user asked to return the guidance below the bid inside the auction card, then rejected the inset border and requested the app's existing helper-text style. The user specified equal horizontal and vertical spacing in recent-bid cards, then clarified that the horizontal inset still looked too narrow and the current-row crown should use the row's text color rather than green.

**How to apply:** Include the current leader in the server-provided recent-bid list, identify it with only a crown icon in the row's text color rather than the green accent, and do not add a visible status badge. Reconcile snapshots by event identity so the writer and other clients show one row per bid. Use precise elapsed-time labels and make older rows visually subordinate. Keep a visibly generous, equal padding on all four sides of each recent-bid row, including on mobile; avoid narrow horizontal insets or rank-specific one-sided margins. The highlighted row may use a larger but still symmetrical inset. Keep the guidance copy within the hero card beneath the bid/timer row, using the subdued helper-text style already used elsewhere in the app. Keep the hero's label icon; do not add visible text below the timer ring. Keep the bidder and timer dark except for the timer's urgent red state. Emit the highlight only when a same-round live bid increases the leader value; local bid success already emits it directly. In the no-leader state, label the hero “Lance inicial” and derive its value from the minimum bid without changing persisted or accepted bid amounts.
