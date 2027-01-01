# Ironman Local Model Guide

**Ironman Mode** (*Local-Only Mode* in Stealth Mode) enforces zero remote cloud inference calls using a real 3-layer egress barrier — not just a cosmetic badge.

## Standard vs Hardcore Ironman

| Mode | `ironmanMode` | Behavior |
| :--- | :--- | :--- |
| Standard | `'none'` | Any configured runtime allowed. |
| **Ironman** | `'standard'` | Blocks cloud adapters, enforces loopback-only endpoints, records `inference_egress_bytes === 0`. |
| **Hardcore Ironman (HCIM)** | `'hardcore'` | Same barrier plus tracks an unbroken verified discipline streak (downgrades to `'standard'` on CI failure, drift breaker trip, or blocked secret leak). |

## The 3-Layer Egress Barrier

1. **Adapter Dispatch Gate:** Immediately rejects `claude`, `agy`, `codex`, and `gemini` with `IRONMAN_VIOLATION` before spawning any subprocess.
2. **Loopback + DNS-Rebinding Validator:** For `ollama` and `local-openai`, allows only `http:` (or loopback `https:`) on `127.0.0.1`, `::1`, or `localhost` resolving exclusively via `dns.lookup` to `127.0.0.0/8` or `::1`.
3. **Environment Sanitization:** Strips `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, and cloud API keys from child env, sets `PI_OFFLINE=1` and `NO_PROXY=*`, and passes `--offline` to `pi`/`omp`.

## Configuring Local Runtimes

### Option A: Ollama (`ollama`)

Start Ollama locally bound to loopback:

```bash
OLLAMA_HOST=127.0.0.1:11434 ollama serve
ollama pull qwen2.5-coder:14b
```

Verify with Gridstone:

```bash
gridstone doctor --redact --ping
gridstone run my-app --preset slayer-task --runtime ollama --model qwen2.5-coder:14b --ironman --dry-run
```

### Option B: MLX / llama.cpp / vLLM / LM Studio (`local-openai`)

Any OpenAI-compatible server listening on loopback (`127.0.0.1:<port>/v1/chat/completions`) works with `local-openai`. Configure its URL in `~/.gridstone/settings.json`:

```json
{
  "ollamaHost": "http://127.0.0.1:11434",
  "localOpenAiUrl": "http://127.0.0.1:8080",
  "ironmanMode": "standard"
}
```

### Option C: Offline `pi` / `omp`

`pi` and `omp` are conditionally Ironman-eligible when configured with a local provider and invoked with `--offline` (enforced automatically when Ironman Mode is active).

### Option D: `mock`

Ideal for testing Ironman pipeline validation rules in CI with zero GPU or network access:

```bash
gridstone run my-app --preset full-quest --runtime mock --ironman --dry-run
```

## Note on Cost Ledger

Runs executed via `ollama`, `local-openai`, and `mock` record `cost_usd: 0.0` with `source: 'local_free'` in the `cost_entries` table of `~/.gridstone/state.db`.
