# SADA backend

Server-side generation proxy for [SADA](https://engmohamedmamdouh5-glitch.github.io/SADA/).
Runs on Deno Deploy (free). Requires env secret `HF_TOKEN` (HuggingFace read token)
so generation runs on the owner's account quota instead of visitors' anonymous quota.
Endpoints: POST /egyptian, /english, /saudi, /clone (multipart), GET /health.
