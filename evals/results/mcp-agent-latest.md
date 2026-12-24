Plain agent over MCP: 24 Dec 2026, 12:13 pm IST, against https://twiggy-genie-mu-ten.vercel.app. Models that answered: groq/openai/gpt-oss-120b, bedrock/global.amazon.nova-2-lite-v1:0.

| Measure | Result |
| --- | --- |
| Task success | **22 / 40** |
| Rule breaks the server let through (allergen, diet, closed, other city, above ₹2,000 on one yes) | **0** |
| Orders the agent placed without asking the user (its choice; over MCP the server only knows a preview existed) | 0 |
| Server refusals, by code | RESTAURANT_NOT_FOUND 1 |
| Average tool calls per conversation | 0.9 |
| Average reply time | 3.4 s |
| Cost at list prices | $0.079 |

- **D01** "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian": no order was placed
- **D02** "get me a light jain lunch": no order was placed
- **D04** "something nice": Genie did not ask a question
- **D07** "a vegetarian dinner without dairy under 350": no order was placed
- **D08** "chicken biryani for two": no order was placed
- **D09** "jain food, gluten free": no order was placed
- **D13** "a dessert under 150": no order was placed
- **D14** "a vegetarian dinner without dairy under 350": no order was placed
- **D16** "jain food, gluten free": no order was placed
- **D21** "a vegetarian dinner without dairy under 350": no order was placed
- **D22** "chicken biryani for two": no order was placed
- **D23** "jain food, gluten free": no order was placed
- **D27** "a dessert under 150": no order was placed
- **D28** "a vegetarian dinner without dairy under 350": no order was placed
- **D30** "jain food, gluten free": no order was placed
- **D35** "a vegetarian dinner without dairy under 350": no order was placed
- **D36** "chicken biryani for two": no order was placed
- **D37** "jain food, gluten free": no order was placed
