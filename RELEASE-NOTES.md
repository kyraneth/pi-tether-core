# pi-tether-core 0.1.4

This update is for people who build Pi tethers. You can now describe how your adapter handles Pi's system prompt, tools and history in one place. Core can turn those facts into a short description and check that your npm description, README tagline and release card agree.

Tests can also check what your adapter sends: whether it keeps Pi's prompt unchanged, moves pieces of it without losing text, or adds its own instructions. A client can still add context after it receives the request; this check does not see inside the client.

**Upgrading from 0.1.3:** Existing imports, runtime behavior and usage reporting are unchanged. To use the new checks, see [the description guide](https://github.com/kyraneth/pi-tether-core/blob/v0.1.4/docs/DETAILS.md#derive-and-check-adapter-descriptions). There is nothing to configure in Pi if you only use a tether.
