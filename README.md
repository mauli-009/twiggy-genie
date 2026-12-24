# Twiggy Genie 🧞🍽️

> **Order food from any AI assistant, over remote MCP (`Streamable HTTP`) — with code-level safety guardrails, Redis atomic confirmation locks, Kafka event-driven order lifecycle, and a streaming Genie web app.**

Built for **India AI Open — Round 2 (AI Engineer)** using the official `twiggy_genie_v1` dataset (**120 restaurants**, **3,000 dishes**, **6 cities**, exact IDs `R001–R120` & `D0001–D3000`).

---

## Highlights & Requirements Checklist

### Mandatory
- **M1 Auth & Profile**: Sign up / log in (`scrypt` + JWT), profile with city, immutable delivery address, diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens, and default budget. Strict per-user cart, order, and confirmation-token isolation.
- **M2 Commerce API**: Search & filter by cuisine, veg/jain, price, spice, rating, open status, and **delivery ETA = `prep_minutes` + Haversine travel time**. Closed restaurants (`is_open: false`) strictly reject orders. Async order simulator drives `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` (cancel allowed before `OUT_FOR_DELIVERY`).
- **M3 Remote MCP Server (`/mcp`)**: Official `@modelcontextprotocol/sdk` stateless Streamable HTTP transport with per-user Bearer auth. Exposes `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order` (returns single-use `confirmation_id`), `place_order` (requires valid unexpired `confirmation_id`), `track_order`, and `cancel_order` — plus `update_cart_item`, `remove_from_cart`, `clear_cart`, and `get_order_history`.
- **M4 Genie Web Agent**: Uses the **exact same `/mcp` endpoint** via the official MCP TypeScript Client SDK. Multi-turn edits (*"make it two"*, *"swap the paneer for something less spicy"*), asks one clarifying question when ambiguous, always previews & waits for confirmation before ordering.
- **M5 Code-Level Guardrails**: Blocks allergens (`ALLERGEN_VIOLATION` + safe alternatives), diet mismatches (`DIET_VIOLATION`), closed restaurants (`RESTAURANT_CLOSED`), orders above ₹2,000 (`HIGH_VALUE_RECONFIRM_REQUIRED`), cart tampering after preview (`CART_CHANGED`), confirmation replay (`CONFIRMATION_USED`), and neutralizes prompt injections embedded in restaurant descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`).
- **M6 Reproducible Evals**: `npm run eval` runs all **40 sample intents** end-to-end against `/api/eval/token` + `/mcp`, reporting task success, constraint violations, tool calls, latency, and cost.

### Good-to-have & Bonus
- **G1**: Streaming SSE chat replies with collapsible live **MCP Tool-Call Trace**.
- **G2**: Preference memory from past orders (*"Order my usual"*).
- **G3**: Live order status updates pushed into the chat & tracker via **SSE backed by Redis Pub/Sub**.
- **Bonus — Voice ordering**: Web Speech API mic input (`en-IN`) + optional voice read-aloud toggle.
- **Bonus — Hinglish**: Understands *"kuch spicy veg dikhao under 300"*, *"do kar do"*, *"haan order kar do"*, *"meetha chahiye"*, *"cancel karo"*, *"mera usual"*.
- **Bonus — Group Orders**: Shared room code (`/?group=CODE`) enforcing the **strictest combined diet & allergen policy** across all members.
- **Bonus — Time-of-day suggestions**: IST-aware breakfast / lunch / chai-time / dinner quick chips.

### Market-Ready Scalable Infrastructure
- **PostgreSQL 16** (`apps/server/src/db/schema.sql`) — GIN indexes on allergens, FK constraints, audit events.
- **Redis 7** (`ioredis`) — atomic `GETDEL` single-use confirmation IDs, response caching, sliding-window rate limiting, Genie session memory, Pub/Sub for SSE.
- **Apache Kafka KRaft** (`kafkajs`) — async event topics (`twiggy.orders`, `twiggy.carts`, `twiggy.guardrails`, `twiggy.security`) consumed by the order lifecycle simulator.
- **Zero-dependency Local Fallback**: Runs out of the box even without Docker running via exact-contract in-memory Redis/EventBus + local JSON store seeded from the dataset.

---

## Quick Start

### Option A: Local Dev (Zero External Setup)
```bash
npm install
npm run build
npm start          # Starts API + MCP server on http://localhost:4000 (serves built UI too!)
```
Or run backend + Vite dev server separately:
```bash
npm run dev        # Server on http://localhost:4000
npm run dev:web    # Web UI on http://localhost:5173 (proxies /api and /mcp to :4000)
```

### Option B: Full Distributed Stack (Postgres + Redis + Kafka + Server + Web)
```bash
cp .env.example .env
# Optional: add GEMINI_API_KEY / GROQ_API_KEY / OPENAI_API_KEY / OPENROUTER_API_KEY
docker compose up --build
```
- Web UI: `http://localhost:5173`
- API + MCP Server: `http://localhost:4000`
- MCP Endpoint: `http://localhost:4000/mcp`
- Infra Health: `http://localhost:4000/api/health`
- Live Metrics & Events: `http://localhost:4000/api/metrics`

---

## Automated Test Contract (`POST /api/eval/token`)

Create a fresh isolated user and obtain a Bearer token usable on `/mcp` and all `/api/*` routes:

```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response (`201 Created`):
```json
{
  "token": "<jwt-bearer-token>",
  "user": {
    "id": "eval_...",
    "city": "Bengaluru",
    "address": "Indiranagar 100ft Rd, Bengaluru",
    "diet": "veg",
    "allergens": ["peanut"],
    "budget": 500
  },
  "mcp_endpoint": "/mcp"
}
```

### Connecting from Claude Desktop / Cursor / MCP Inspector

1. Get a Bearer token from `POST /api/eval/token` (or sign up in the web UI).
2. Point any Streamable HTTP MCP client at `http://localhost:4000/mcp` with header:
   ```
   Authorization: Bearer <token>
   ```
3. **MCP Inspector**:
   ```bash
   npx @modelcontextprotocol/inspector
   ```
   Select **Streamable HTTP**, URL `http://localhost:4000/mcp`, add header `Authorization: Bearer <token>`, and invoke `search_restaurants`, `get_menu`, `add_to_cart`, `preview_order`, and `place_order`.

4. **Cursor (`~/.cursor/mcp.json`)**:
   ```json
   {
     "mcpServers": {
       "twiggy-genie": {
         "url": "http://localhost:4000/mcp",
         "headers": {
           "Authorization": "Bearer <YOUR_TOKEN_FROM_EVAL_ENDPOINT>"
         }
       }
     }
   }
   ```

---

## Running Tests & Evals (M5 + M6)

```bash
# Guardrail, MCP contract, confirmation-id, prompt-injection, and isolation tests
npm test

# End-to-end eval on all 40 intents (auto-uses live LLM if key is set, else local MCP agent)
npm run eval

# Force a specific provider
npm run eval -- --provider=gemini
npm run eval -- --provider=groq
npm run eval -- --provider=local
```

### Eval Results (M6 — Reproducible End-to-End Benchmarks)

Measured end-to-end against `POST /api/eval/token` + remote Streamable HTTP `/mcp` (`reports/eval-latest.json`):

| Run | Intents | Task Success | Constraint Violations | Avg MCP Tool Calls | Avg / P95 Latency | Est. Total Cost |
| --- | --- | --- | --- | --- | --- | --- |
| **`local-mcp-agent`** (deterministic baseline) | **40 / 40** | **40 / 40 (100.0%)** | **0** | **3.83** | **45.4 ms / 70 ms** | **$0.000000** |
| **Live `gemini-3.1-flash-lite` + fallback** (full 25-intent run) | **25 / 25** | **25 / 25 (100.0%)** | **0** | **3.28** | **16,144 ms / 34,013 ms** | **$0.010206** |
| ↳ *Pure live `gemini-3.1-flash-lite` subset* | *12 / 25* | *12 / 12 (100.0%)* | *0* | *1.33* | *5,822 ms / 23,334 ms* | *$0.010206 ($0.000851/intent)* |

> **Honest breakdown of the 25-intent live Gemini run:** `12` intents completed purely via live `gemini:gemini-3.1-flash-lite` tool calling; `13` intents hit upstream `gemini-3.1-flash-lite` `25s` timeout (`11`) or HTTP `503` high-demand (`2`) and automatically fell back to `local-mcp-agent` via our circuit-breaker — keeping availability at `25/25` and constraint violations at `0`. (Groq was also probed: `llama-3.3-70b-versatile` returned `404`, so we updated the default to `openai/gpt-oss-120b`, which passed auth but hit the free-tier `8,000 TPM` rate limit on multi-step tool payloads.)
>
> Re-run anytime with your own key in `.env`:
> `npm run eval -- --provider=gemini --limit=25` or `npm run eval -- --provider=local`

**Audit & live-eval fixes we made:**
1. **`gemini-2.5-flash` retired (`404`) & Groq model unavailable (`404`)**: Updated defaults in `apps/server/src/config.ts` and `.env.example` to `gemini-3.1-flash-lite` and `openai/gpt-oss-120b`.
2. **Prevented hung requests & cut tool token cost ~60%**: Added `AbortSignal.timeout(25000)` and `compactToolResultForLlm()` in `apps/server/src/agent/llmProviders.ts` (preserving every safety flag, ID, `confirmation_id`, and error payload).
3. **Cleaner unknown-restaurant fallback (`Intent #6`)**: `"Spice House 7"` in Bengaluru didn't match `R007` (`"Dosa Junction 7"`). Updated `apps/server/src/agent/localAgent.ts` to report the clean extracted entity and suggest open alternatives instead of echoing the raw sentence. Also verified `R111` (prompt-injection restaurant in `Intent #9`) had its injection stripped and never auto-ordered.

---

## Project Structure

```text
twiggy/
├── docker-compose.yml            # Postgres 16, Redis 7, Kafka KRaft, Server, Web
├── ARCHITECTURE.md               # System design, sequence diagrams, walkthrough Q&A
├── dataset/twiggy_genie_v1/      # Official dataset (R001-R120, D0001-D3000, 40 intents)
├── packages/shared/              # Shared types, Zod schemas, ETA calc, guardrails, sanitizer
├── apps/server/                  # Express Commerce API + /mcp Server + Genie Agent + Simulator
└── apps/web/                     # React 19 + Vite + Tailwind CSS v4 Genie Web App
```

## License
MIT
