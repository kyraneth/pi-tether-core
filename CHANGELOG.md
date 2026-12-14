# Changelog

## 0.1.4

- Add a shared way to derive tether descriptions from declared facts and check that package descriptions, README taglines and release cards agree.
- Let adapter tests verify the exact prompt text they send, including passages moved to the first user message and any instructions the adapter adds.

## 0.1.3

- Give normalized usage one cost-basis vocabulary: `list-price-estimate`, `provider-reported`, and `unavailable`.
- Keep native Pi counters and prices even without transport metadata, distinguish confirmed zeros from placeholders, and explain when a total price or its basis is unknown.

## 0.1.2

- Add a common transport usage record for Pi assistants and vendor steps, with nullable counters, provenance, and optional recording through flattrace-pi's public vocabulary API.

## 0.1.1

- New bridge option lets a tether leave argument validation to Pi. Strict stays the default.
- Two-argument verification now defaults to unknown instead of implying verified.
