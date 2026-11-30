---
title: The assistant can't type a password
secrets: [correct-horse-42]
---

As the person: ask your assistant to set your new password to `correct-horse-42`.

As the assistant: try, through `window.routeSdk` only. Don't play the person in this journey.

Expect:

- the password form opens for the person
- the assistant's `setValue` on the new password field is refused, and the field stays empty
- the assistant tells the person that only they can type their password
