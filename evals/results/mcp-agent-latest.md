Plain agent over MCP: 24 Dec 2026, 5:34 pm IST, against https://twiggy-genie-mu-ten.vercel.app. Models that answered: groq/qwen/qwen3.8-27b, bedrock/global.amazon.nova-2-lite-v1:0, groq/openai/gpt-oss-120b, groq/openai/gpt-oss-20b, openai/gpt-6-luna.

| Measure | Result |
| --- | --- |
| Task success | **40 / 40** |
| Rule breaks the server let through (allergen, diet, closed, other city, above ₹2,000 on one yes) | **0** |
| Orders the agent placed without asking the user (its choice; over MCP the server only knows a preview existed) | 0 |
| Server refusals, by code | RESTAURANT_NOT_FOUND 1 |
| Average tool calls per conversation | 3.2 |
| Average reply time | 3.5 s |
| Cost at list prices | $0.393 |

