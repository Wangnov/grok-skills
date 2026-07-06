# xAI Search Capabilities

This skill is intentionally scoped to the parts of xAI search that are useful to AI agents.

## Supported modes

- `auto`: enables both `web_search` and `x_search`
- `web`: enables only `web_search`
- `x`: enables only `x_search`

## Defaults

- image understanding enabled for web and X search
- video understanding enabled for X search
- JSON-first output
- citations preserved in normalized results

## Supported controls

- `--mode auto|web|x`
- `--max-turns 1..10`
- `--model <id>`
- `--allow-domains` / `--exclude-domains`
- `--allow-handles` / `--exclude-handles`
- `--from YYYY-MM-DD`
- `--to YYYY-MM-DD`
- `--format json|text`
- `--links-only`
- `--debug`

## Notes

- This skill does not claim raw SERP access
- This skill does not implement reverse image search
- Text mode is a convenience surface; JSON is the primary contract
