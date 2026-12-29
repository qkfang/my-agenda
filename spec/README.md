# Cosmos DB records

| File | Contents |
| --- | --- |
| [agenda-item.schema.json](agenda-item.schema.json) | JSON Schema for every item in the `events` container |
| [agent-input.schema.json](agent-input.schema.json) | JSON Schema of the [email agent's](../src/email-agent) and [spam agent's](../src/spam-agent) structured input, with their search filters |
| [examples/email.json](examples/email.json) | An email item |
| [examples/calendar-event.json](examples/calendar-event.json) | A calendar event item |

- Database `myag`, container `events`, partition key `/type`.
- The `spam` container holds email items of the same shape, pulled from the spam
  (Outlook: Junk Email) folder on request. Nothing reads them into the agenda. The
  [spam agent](../src/spam-agent) adds `agent` with its `Spam` or `Normal` decision.
- The `tasks` container (partition key `/type`) holds the Microsoft To Do tasks of Outlook
  and Hotmail mailboxes, with the same fields and `type` `task`. `data` has `subject`, `list`
  (`id`, `name`), `status`, `isCompleted`, `importance`, `body` (the notes) and, when set, the
  dates `due` and `completed`; see `src/func/src/tasks.ts`.
- The separate `config` container holds mailbox pull status, mailboxes added from the
  Control plane, and the web app's tag colors (`id` `colors`, `/type` `settings`), not
  agenda items; see `src/func/src/mailboxes.ts`, `src/func/src/newMailbox.ts` and
  `src/func/src/colors.ts`.
- The writer is `src/func/src/items.ts`; the reader is `src/web`.
- The `chats` container (partition key `/type`) holds the assistant's saved conversations;
  see `Chat` in `src/func/src/assistant.ts`.
- The `actions` container (partition key `/id`) is the action queue; see `QueuedAction`
  in `src/func/src/queue.ts`.
- A completed action updates the item. Saving a draft adds none, as pulls read only the
  Inbox. Deleting an email, event or task moves its item to the
  `archive` container (partition key `/type`): the same fields, plus `itemId`,
  `archivedFrom` (`events`, `spam` or `tasks`) and `deletedAt`, with `id` made unique for each
  deletion. A pull also archives a saved task that has gone from To Do. Every email leaving
  the `spam` container is archived too, even when it is not spam and so moves to `events`.
  Records archived before `archivedFrom` was added lack it.
- `agent` is added to an email when the [email agent](../src/email-agent) labels it,
  with its decision, reasoning, the label and the hosted agent session. The Function App writes it
  (`src/func/src/actions.ts`); pulls keep it. It stays if you later change the
  email's labels, and a new review replaces it.
- `tags` are the app's own, on items of any container. The Function App writes them
  (`src/func/src/tags.ts`); pulls, actions and moves out of `spam` keep them, and the archive
  keeps those an item had.
- A pull adds `Orphan` to `data.categories` of a saved event that has gone from its
  calendar (`markOrphans` in `src/func/src/items.ts`). Deleting an orphan changes nothing in
  the mailbox.
- Optional fields are left out when the mail service does not return them.
- An item's identity is its mailbox name, type and `sourceId`. Renaming a mailbox
  therefore creates new items.
