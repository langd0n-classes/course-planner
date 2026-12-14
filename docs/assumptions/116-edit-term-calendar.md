# Edit calendar for existing offerings

- **Entry point.** The Term workspace shows an **Edit calendar** section for Terms that are not closed and have a pinned calendar version. Terms that use saved dates have no pinned version, so they do not get the entry point. Their dates and slots are not changed.
- **Removing a pattern.** The apply contract replaces patterns by meeting type and has no delete. The editor changes or adds patterns; an emptied row of a saved pattern blocks Preview with a message.
- **Saved windows and zones.** Each saved window is its own row, keyed by its pattern ID, with its own time zone. Editing one window sends the full set of windows for that meeting type version, because the apply contract replaces patterns by version. Untouched windows go back as saved. Other meeting types are not sent and keep their dates and zones.
- **Stale previews.** The preview token covers the patterns as stored at preview time. Apply locks the Term row, so a preview taken before another edit is refused.
- **Weekdays and times.** The API accepts full weekday names and three-letter aliases, stores full lowercase names, and requires a supplied end time to follow the start time.
- **Conflicts.** `meeting_day_blocked` (a usual meeting date that is a holiday or finals day) is shown and does not block Apply, as in term creation. Every other conflict blocks Apply. The service still refuses `referenced_slots_removed` on its own.
- **New patterns.** A meeting type with no pattern gets the pinned institution term's instructional dates, or the Term's dates when there is no named source.
- **Swap effects.** The preview response now carries `scheduleEffects`, computed from the final day map under the merged patterns, so holidays and course cancellations on a swap date show as no meetings. It is not part of the preview token.
