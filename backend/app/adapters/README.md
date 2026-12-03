# How adapters work in this repository

Business code depends on the Protocols and Pydantic models in `app/adapters/base.py`. It must obtain
concrete implementations only through `app/adapters/registry.py`; business code must not import a
concrete search, enrichment, channel or notification adapter directly.

## Mock versus real mode

Set `USE_MOCK_ADAPTERS=true` for deterministic local development and tests. The registry returns the
mock implementations and never makes external network calls.

Set `USE_MOCK_ADAPTERS=false` only with the real provider credentials. Real modules are imported lazily,
so unrelated unavailable providers do not break application startup.

## Adapter interfaces

- Search: `SearchSource.search(...)`
- Enrichment: `Enricher.enrich(...)`. Enrichers: `places_contacts` (the phone Google already returned),
  `website_crawler` (the business website and its contact pages, robots.txt respected), `places_details`
  (find-phones: the official Places API Place Details lookup, only when the caller passes `place_id` and no phone
  is known; it uses `GOOGLE_PLACES_API_KEY`) and `web_phone_search` (find-phones: Google results through Serper /
  CSE, built by `registry.get_phone_web_search` with the Super Admin's key, never in mock mode). Google Maps,
  Facebook and Instagram pages are never scraped.
- Channels: `ChannelAdapter.send_template(...)`, `send_text(...)`, `check_connection(...)`, and
  `list_templates(...)`
- Notifications: `Notifier.notify(...)`

## Adding a provider

1. Add a module next to the existing provider modules.
2. Implement the matching Protocol from `app/adapters/base.py`.
3. Register the module and class in `app/adapters/registry.py`.
4. Add provider-specific unit tests that use mock HTTP responses.
5. Document its environment variables without adding secret values.

Missing real adapters must raise a clear `NotImplementedError` naming the task that owns the provider.
