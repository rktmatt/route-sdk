---
title: The assistant prepares, the person confirms
secrets: []
---

As the person: ask your assistant to turn off security alerts and send you a daily digest.

As the assistant: do it through the app's capabilities.

When the notifications form opens, as the person: check the values the assistant filled in, then press Save preferences.

Expect:

- the assistant's call to `account.update-notifications` hands off with reason `confirm`: nothing changes before the person saves
- the form opens with security alerts off and the daily digest selected
- after the person saves, reading `account.notifications` returns those values
