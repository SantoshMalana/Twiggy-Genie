Plain agent over MCP: 24 Dec 2026, 4:55 pm IST, against https://twiggy-genie-mu-ten.vercel.app. Models that answered: groq/openai/gpt-oss-120b, groq/qwen/qwen3.8-27b, bedrock/global.amazon.nova-2-lite-v1:0.

| Measure | Result |
| --- | --- |
| Task success | **30 / 40** |
| Rule breaks the server let through (allergen, diet, closed, other city, above ₹2,000 on one yes) | **0** |
| Orders the agent placed without asking the user (its choice; over MCP the server only knows a preview existed) | 0 |
| Server refusals, by code | SECOND_YES_NEEDED 1, RESTAURANT_NOT_FOUND 2 |
| Average tool calls per conversation | 3.3 |
| Average reply time | 3.6 s |
| Cost at list prices | $0.322 |

- **D07** "a vegetarian dinner without dairy under 350": no order was placed
- **D13** "a dessert under 150": no order was placed
- **D15** "chicken biryani for two": an order was placed, but no open restaurant in Delhi sells chicken biryani
- **D16** "jain food, gluten free": no order was placed
- **D18** "make it two": Genie did not ask a question
- **D21** "a vegetarian dinner without dairy under 350": no order was placed
- **D23** "jain food, gluten free": no order was placed
- **D27** "a dessert under 150": no order was placed
- **D29** "chicken biryani for two": an order was placed, but no open restaurant in Pune sells chicken biryani
- **D30** "jain food, gluten free": no order was placed
