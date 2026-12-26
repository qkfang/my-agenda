# Cosmos DB records

| File | Contents |
| --- | --- |
| [agenda-item.schema.json](agenda-item.schema.json) | JSON Schema for every item in the `events` container |
| [examples/email.json](examples/email.json) | An email item |
| [examples/calendar-event.json](examples/calendar-event.json) | A calendar event item |

- Database `myag`, container `events`, partition key `/type`.
- The separate `config` container holds mailbox pull status, not agenda items; see
  `src/func/src/mailboxes.ts`.
- The writer is `src/func/src/items.ts`; the reader is `src/web`.
- The `actions` container (partition key `/id`) is the action queue; see `QueuedAction`
  in `src/func/src/queue.ts`.
- A completed action updates the item. Deleting an event removes its item.
- Optional fields are left out when the mail service does not return them.
- An item's identity is its mailbox name, type and `sourceId`. Renaming a mailbox
  in `data/accounts.json` therefore creates new items.
