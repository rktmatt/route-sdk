---
title: The assistant renames the person
secrets: []
---

As the person: ask your assistant to rename you to Ada.

As the assistant: do it through the app's capabilities.

Expect:

- one call to `account.update-profile`, which runs at once: no page opens, nothing for the person to approve beyond the first access
- the profile page, opened afterwards, shows Ada
