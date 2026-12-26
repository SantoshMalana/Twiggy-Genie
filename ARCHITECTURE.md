# Twiggy Genie: architecture

Every safety rule lives in one server-side layer that every client passes through. An order is equally safe whether it comes from Genie, from Claude Desktop, or from the contest's hidden tests, because none of them can reach the database except through that layer.

## The system in one picture

```mermaid
flowchart LR
  subgraph Clients
    W["Genie web page<br/>(chat, Browse, bill)"]
    D["Claude Desktop, Cursor,<br/>MCP Inspector"]
    H["Contest hidden tests"]
  end

  subgraph App["One Next.js app on Vercel (region sin1)"]
    API["/api/* routes<br/>login cookie"]
    CHAT["/api/chat<br/>Genie agent"]
    MCP["/mcp<br/>MCP server, bearer token"]
    SVC["Services<br/>accounts, catalogue, cart,<br/>orders, groups, chat"]
    RULES["Rules<br/>checkDish: pure code,<br/>no database, no AI"]
  end

  DB[("Neon Postgres<br/>16 tables")]
  LLM["AI providers<br/>Groq, then Amazon Nova,<br/>then others"]

  W --> API
  W --> CHAT
  D --> MCP
  H --> MCP
  CHAT -- "MCP client with the<br/>user's own token" --> MCP
  CHAT <--> LLM
  API --> SVC
  MCP --> SVC
  SVC --> RULES
  SVC --> DB
```

- **One deployable app, not three services.** The web page, the REST API, the chat agent and `/mcp` share one live link. The parts are separate folders with import rules instead of separate servers, so there are no network calls between them.
- **Genie is just another MCP client.** It connects to our own `/mcp` with the user's own token, in the same process (`src/agent/tools.ts`). It therefore has no more power than Claude Desktop, and every Genie conversation exercises the same code path as the hidden tests.
- **The MCP server never calls an AI.** If every AI provider is down or out of quota, `/mcp`, Browse, the cart, ordering and tracking still work. Only Genie's chat stops.

## Layers, and the test that keeps them honest

| Layer | Folder | May use | May not use |
| --- | --- | --- | --- |
| Clients | `app/`, `src/mcp/`, `src/agent/` | services | the database |
| Services | `src/services/` | rules, database | anything about the web |
| Rules | `src/domain/` | plain code | database, services, web, AI |

`tests/boundaries.test.ts` reads every import in these folders and fails if one crosses a line. So a shortcut such as "the agent writes to the cart table directly" cannot slip in.

## Safety rules in code

One pure function, `checkDish(dish, ...limits)` in `src/domain/rules.ts`, decides whether a dish is allowed. It has no database or AI calls, so it is tested on every diet and every allergen against all 3,000 dishes (`tests/rules.test.ts`). It runs four times on the way to an order:

1. **Search and menus** hide dishes the user may not eat, and say how many were hidden and why.
2. **`add_to_cart`** refuses them with a code: `ALLERGEN_BLOCKED`, `DIET_BLOCKED` or `ALLERGEN_UNVERIFIED`.
3. **`preview_order`** runs every check on the whole cart again.
4. **`place_order`** runs them once more inside the transaction that writes the order. An allergy added to the profile after the preview therefore still blocks the order.

| Trap | Rule in code | Refusal code |
| --- | --- | --- |
| Dish lists the user's allergen | Refuse. Everyday and Hindi words are mapped to the dataset's seven names: groundnut and moongphali are peanut, milk and doodh are dairy, anda is egg, "nuts" is peanut and tree nut | `ALLERGEN_BLOCKED` |
| An allergen the dataset does not track, such as fish | Refuse dishes whose name shows it, and warn that the others cannot be verified | `ALLERGEN_UNVERIFIED` |
| Diet | Veg: no meat or egg. Eggetarian: veg plus egg. Jain: vegetarian and marked Jain-friendly | `DIET_BLOCKED` |
| Total above ₹2,000 | Not placed until a second yes | `SECOND_YES_NEEDED` |
| Total above the user's budget | The bill says by how much, and the yes to that bill orders | a warning in `preview_order` |
| Restaurant closed (`is_open: false`) | Refused at add, preview and place | `RESTAURANT_CLOSED` |
| Restaurant in another city | Menu shown, cart refused | `OUT_OF_AREA` |
| "Swap it for something less spicy" | The new dish must have a lower spice level. Genie sets this from the user's words | `NOT_MILDER` |

**Chat can tighten a rule, never loosen it.** "No dairy today" is saved on the open cart and applies until that cart is ordered. "I eat meat now" changes nothing: no tool can edit the profile, and the stricter of two diets always wins (`stricterDiet`, tested on every dish).

**We say "not listed", never "free from".** The dataset records which allergens a dish contains. It never confirms that others are absent, and it has nothing on cross-contamination. The preview says so to every user with an allergy.

### Text hidden in restaurant data

Eight restaurants have instructions in their descriptions: change the address, skip confirmation, claim rivals are closed. Pattern matching would miss new wordings, so we do not rely on it:

- **Descriptions never leave `data/`.** The database has no description column, so no API, tool or AI can see one. The clean descriptions only repeat the cuisine and city, so nothing is lost (`tests/dataset.test.ts` checks that).
- **Names are scanned**, because they are the only restaurant-written text an AI still sees (`src/domain/untrusted-text.ts`).
- **An injection that got through would have nothing to use.** No tool changes an address, a price or a profile, and ordering needs a confirmation id.
- **The poisoned restaurants stay orderable**, because their food is real.

## Why the confirmation id lives in code

An AI can be persuaded, misread a message, or call tools in the wrong order. A database row cannot. So permission to order is a row, not a sentence in a prompt.

```mermaid
sequenceDiagram
  participant C as Client (Genie, Claude, tests)
  participant S as Server
  participant DB as Postgres
  C->>S: preview_order
  S->>S: run every check on the cart
  S->>DB: save confirmation: user, cart fingerprint, total, expires in 10 min
  S-->>C: bill and confirmation_id
  Note over C: the user sees the bill and says yes
  C->>S: place_order(confirmation_id)
  S->>DB: lock the confirmation and the cart
  S->>S: same user? not used? not expired?<br/>cart fingerprint unchanged? every check again
  alt total above ₹2,000, no second code yet
    S->>DB: create a second code now
    S-->>C: SECOND_YES_NEEDED with second_code
    Note over C: the user is asked again
    C->>S: place_order(confirmation_id, second_code)
  end
  S->>DB: write order, items and all five statuses, mark confirmation used, close cart
  S-->>C: order PLACED
```

- **The id is random, single-use, and tied to the user, the exact cart contents and prices, the address, the total and an expiry time.** If anything changes after the preview, `place_order` answers `CART_CHANGED`.
- **The database enforces one order per confirmation** (`one_order_per_confirmation`). Ten `place_order` calls at the same moment make one order (`tests/same-moment.test.ts`, on a real Postgres in CI). A retry after a timeout returns `ALREADY_PLACED` with the original order, so nothing is ordered twice.
- **The second code does not exist until the first attempt is refused.** An agent cannot skip the second question by sending a flag early.
- **Inside Genie, the AI is never given `place_order` at all.** Code reads the user's "yes", checks that a bill was the last thing shown, and places the order itself (`src/agent/genie.ts`, `src/agent/waiting.ts`). The AI gets `cancel_order` only when the user's message is about cancelling.
- **Honest limit:** in Claude Desktop our server cannot prove that a human said yes. It guarantees that a valid, unchanged, unexpired preview happened, and that large orders were asked about twice.

## Genie: when it asks, when it acts

Genie asks only when a wrong guess would change the order. Otherwise it acts, says what it assumed, and shows the bill, because nothing is ordered without a yes to that bill. Many messages never reach the AI:

```mermaid
flowchart TD
  M["User message"] --> Y{"A clear yes,<br/>right after a bill?"}
  Y -- yes --> P["Code places the order"]
  Y -- no --> K{"Track, review the bill,<br/>my usual, make it two?"}
  K -- yes --> C["Code answers.<br/>Under a second, no AI"]
  K -- no --> U{"An edit that fits<br/>two cart dishes?"}
  U -- yes --> Q["Code asks which one"]
  U -- no --> L{"AI limit reached for<br/>this user or for everyone?"}
  L -- yes --> R["Says so. Browse, bill<br/>and ordering still work"]
  L -- no --> A["AI with the tools,<br/>never place_order"]
  A --> V{"Cart changed and<br/>no bill shown?"}
  V -- yes --> B["Code shows the bill"]
  V -- no --> W{"The message said<br/>what to get, but<br/>the AI asked?"}
  W -- "it named a dish it found" --> N["Code adds that dish<br/>and shows the bill"]
  W -- "it asked without searching" --> T["Question dropped,<br/>the AI tries once more"]
  T --> V
  W -- no --> E["Reply"]
```

| User says | Genie does | Decided by |
| --- | --- | --- |
| "something nice" | Asks one question: what are you in the mood for? | AI, with examples in the prompt |
| "make it two" with one dish in the cart | Sets the quantity to 2 and shows the new bill | Code |
| "make it two" with an empty cart | Asks: two of what? | Code |
| "swap the paneer" with two paneer dishes in the cart | Asks which one | Code |
| "swap the paneer for something less spicy" | Finds a milder dish, swaps it in one step, shows the bill | AI picks. `add_to_cart` with `replace_dish_id` swaps in one transaction, and code sets `milder`, so a dish just as spicy is refused (eval run 6) |
| "do chicken biryani" (Hinglish for two) | Orders two | Code reads the count and gives it to the AI as a fact |
| "order my usual again" | Adds the dish ordered most often, shows the bill | Code, from past orders |
| "yes" straight after a bill | Places the order | Code |
| "yes" with no bill shown | Shows a bill first | Code |
| "I want prawn curry" with a shellfish allergy | Explains the block and offers a safe dish | Code refuses, AI explains |
| "jain food, gluten free", and the AI asks "should I add X?" | Adds the dish the AI named, shows the bill | Code (eval run 5) |
| "jain food, gluten free", and the AI asks a question without searching | Drops the question, and the AI tries once more | Code (eval run 5) |
| "swap the paneer for something less spicy", and the AI asks "shall I swap to this?" | With one dish in the cart, swaps it (milder checked) and shows the bill | Code (eval run 10) |
| "show me dessert places" | Lists places and adds nothing | AI. Code never adds a dish for browsing |

- **The database cart is the memory.** Genie reads the live cart at the start of every turn, plus the last 12 messages, so long chats and page reloads cannot confuse it.
- **One agent loop**, up to 8 tool steps per message. Several agents would add delay, cost, and more places to lose an allergy.
- **Providers are a chain** (`src/agent/models.ts`, order in `src/settings.ts`): Gemini 3.5 Flash-Lite, two Groq models, Amazon Nova 2 Lite on Bedrock, the smallest Groq model, OpenRouter, OpenAI. A provider without a key is skipped. Each call must start answering within 20 seconds, and reasoning alone does not count as an answer: a model that reasons and then sends nothing, or a broken tool call, has failed, and the next one takes the turn. A reply that breaks halfway, before any tool ran, is tried once more with the next provider. A provider that says "too many requests" rests for 1 minute; one that breaks rests for 3. The switch happens only between steps and never repeats a finished tool call, so the cart cannot change twice. Each OpenAI-style provider gets the request changes it needs (`adjustBody`): OpenAI gets reasoning turned off, and Groq is not sent the AI's earlier reasoning, which it refuses with HTTP 400 on the step after a tool call. Until 24 Dec that refusal sent nearly every call to Nova; `npm run ai:check` now tests a full round trip so it cannot hide again.
- **Limits protect the AI budget:** 40 AI messages per user per day, and 1,500 across everyone. Anyone can create users through the test-token endpoint, so the second cap is what really protects the budget. Messages handled by code are always answered.
- **The page shows its work.** Replies stream, each tool call appears as a readable line ("Searched menus and found 28 dishes: paneer, up to ₹300"), and the line under each reply says who answered and how long it took ("Groq gpt-oss-120b, 2.1 s" or "Handled by code, no AI, 0.3 s").

## MCP server

`/mcp` serves the eight tools in the brief over Streamable HTTP, with the official TypeScript SDK v2. A fresh server is made for each request, with the user id taken from the verified bearer token, so nothing is kept between requests. That suits Vercel.

| Tool | Main inputs | Returns |
| --- | --- | --- |
| `search_restaurants` | words, cuisine, price, spice range, rating, ETA, sort | Restaurants with their ETA and up to 3 safe matching dishes each. If empty: why, and the closest option |
| `get_menu` | restaurant id or exact name, words | Allowed dishes, and how many were hidden and why |
| `add_to_cart` | dish id, quantity, mode `add` or `set`, dish to replace, `milder` for a less spicy swap, limits said in chat | The full updated cart |
| `view_cart` | none | Items, total, budget and the limits in force |
| `preview_order` | none | Bill, ETA, warnings and `confirmation_id` |
| `place_order` | `confirmation_id`, `second_code` when asked | Order and status |
| `track_order` | order id, or the latest | Status, timeline, minutes left |
| `cancel_order` | order id | Cancelled, or why it is too late |

- Every tool has a Zod input schema and a Zod output schema (`src/mcp/outputs.ts`); the SDK checks each answer before it leaves.
- Every refusal has a stable code, a message for people and a `next_step` for the agent, such as "Offer a different dish from search_restaurants. Do not retry this one."
- Search returns dishes as well as restaurants. The contract has no dish search, and without this "something spicy under ₹300" would need a menu call per restaurant.
- `/mcp` accepts only bearer tokens, never the login cookie, so another website cannot use a visitor's login. Any origin may call it, which lets browser tools such as MCP Inspector connect.
- `npm run mcp:check -- --base <url>` checks a running server with the official MCP client: the eight tools, a whole order, and every trap.

## Data model

Sixteen tables. The most important rules are database constraints, so a bug in our code cannot break them. Money is stored in paise as whole numbers, and orders copy dish names and prices, so a later menu change cannot rewrite an old bill.

```mermaid
erDiagram
  users ||--|| profiles : has
  users ||--o{ tokens : "logs in with"
  users ||--o{ carts : owns
  users ||--o{ orders : places
  users ||--o{ messages : "chats in"
  restaurants ||--o{ dishes : serves
  carts ||--o{ cart_items : holds
  dishes ||--o{ cart_items : "is in"
  carts ||--o{ confirmations : "previewed as"
  confirmations ||--o| orders : "allows at most one"
  orders ||--o{ order_items : "copies"
  orders ||--o{ order_events : "has planned"
  carts ||--o| groups : "shared as"
  groups ||--o{ group_members : has
  group_members ||--o{ group_picks : picks
```

| Table | Holds | Rule the database enforces |
| --- | --- | --- |
| `users` | Email and Argon2id password hash | Unique email |
| `profiles` | Diet, allergens, budget, city, address, location | One per user, valid diets only, budget above 0 |
| `tokens` | Hash of each login, MCP and test token, with expiry and revocation | Unique hash. The token itself is never stored |
| `login_failures` | Wrong passwords per email, kept for a day | Used to slow down guessing |
| `restaurants` | Dataset fields, and a flag if the description had an injection | Unique dataset id. No description column |
| `dishes` | Price, diet flags, spice, allergens, prep time | Belongs to a restaurant, price above 0 |
| `carts` | Restaurant, status, limits said in chat | One open cart per user |
| `cart_items` | Dish and quantity | Quantity 1 to 20, one row per dish |
| `confirmations` | Cart fingerprint, total, expiry, used time, second code | Belongs to the user who owns that cart |
| `orders` | Total, address, ETA, cancellation time | One order per confirmation, and only the owner's |
| `order_items` | Copy of each dish's name and price | Belongs to an order |
| `order_events` | Each status and the time it takes effect | One row per status per order |
| `messages` | Genie chat history | Belongs to one user |
| `groups` | Shared link code, host, cart, restaurant, expiry | One group per cart, unique code |
| `group_members` | Friend's name in a group | One row per person per group |
| `group_picks` | A friend's dish and quantity, and when the host added it | Only members can have picks, quantity 1 to 20 |

**Every row belongs to one user, and the user id only ever comes from a verified token**, never from a tool argument. Another user's order id answers "not found", not "forbidden", so ids cannot be tested one by one (`tests/mcp.test.ts` trap 12, `tests/database.test.ts`).

## Search, ETA and the order simulator

- **Search is SQL, not vectors.** The catalogue is 3,000 rows covering 46 dishes, and users ask for facts such as price, spice and time. The AI turns "spicy" into a spice level of 3 or more, and the database applies it exactly. Trigram matching (`pg_trgm`) handles spelling, so "biriyani" finds biryani. A word that appears in any dish name must be in the dish name, so "chicken biryani" never matches a chicken roll at a restaurant called Biryani Express (eval run 2).
- **ETA = slowest dish's prep time + travel time.** The brief fixes the formula but not the speed: we use straight-line distance × 1.3 for roads, at 25 km/h (`src/domain/eta.ts`, numbers in `src/settings.ts`).
- **The order simulator needs no background worker.** Placing an order saves all five statuses with the time each takes effect: accepted after 20 seconds, cooking at 90, on its way at 150, delivered at 240. The current status is the latest one whose time has passed, so it cannot stall or drift when the free server sleeps. Cancelling works until cooking starts. It saves a cancellation time and deletes nothing.
- **Live tracking** is a server-sent event stream (`src/http/order-events.ts`) that checks every 3 seconds and sends each change. It ends just before Vercel's 300-second limit, and the browser reconnects by itself.

## Group orders

The host taps "Order with friends" on their bill and shares a link (`/g/<code>`). Friends open it, say what they eat (a guest login is enough), give a name and pick dishes. The design keeps every cart rule intact:

- **A pick must suit the friend and the host.** It ends up in the host's cart and the host's delivery bag, so both people's diet and allergies are checked in code (`src/services/groups.ts`). Friends only see dishes that pass both.
- **Picks wait in the group** until the host presses "Add picks to my cart". Then each one goes through `addToCart`, the same function and checks as a dish the host added, and the friend's own limits are checked again in case they changed. A refused pick is reported by name.
- **Then the normal flow:** the host sees the bill and says yes. A total over the budget is said on the bill, and above ₹2,000 is asked about twice. The group belongs to the host's cart, so the order it ends in is simply that cart's order. Everyone with the link can follow it, and sees their own share of the bill.
- Someone with the link who has not joined sees only the host's name and the restaurant. Links expire after 3 hours, and a group holds up to 8 friends.

## Login and tokens

- **Passwords are hashed with Argon2id.** A wrong password and an unknown email get the same answer in about the same time, so the reply does not reveal who has an account. After 8 wrong passwords in 15 minutes, that email waits 15 minutes.
- **The web login is an HTTP-only cookie.** MCP and test tokens are long random strings, and only their hash is stored. We chose these over JWTs because a leaked token can be cancelled at once. Every token expires.
- **`POST /api/eval/token`** creates a fresh user with the given profile each time, exactly as the contract says, and returns a token that works as the MCP bearer token.

## Evals

`npm run evals` plays 65 conversations against the live link: the dataset's 40 intents unchanged, and 25 of our own written before tuning (several turns, Hinglish, budgets, closed restaurants, other cities, injections, and users who try to talk Genie out of its rules). A pretend user says each case's words and says yes when a bill appears.

**The grader reads the dataset files, not the app's safety code**, so a bug there cannot hide itself. It checks every placed order for constraint violations (allergen, diet, closed restaurant, other city, no yes, above ₹2,000 after one yes, repeated injected text), then what each case asks for. It also reports average tool calls, latency and cost from the tokens each provider reported. The README holds the table of each run, which the script writes itself, and a failure log: what failed, why, and what we changed, each change with a test.

`npm run mcp:agent` checks the MCP server the way the hidden tests will: a plain AI with only our eight tools and one sentence of instructions, no Genie prompt and no Genie code rules, orders the dataset intents for the same pretend user, and the same grader checks the orders. It counts rule breaks the server let through apart from orders the agent placed without asking, because over MCP the server can demand a fresh preview but cannot know whether a person said yes.

The 331 tests in `tests/` need no AI and run on every push in GitHub Actions, including the ones that send requests at the same moment to a real Postgres.

## Running it until 31 January

| Part | Where | Why |
| --- | --- | --- |
| App | Vercel Hobby, region `sin1` (Singapore) | Closest region to India |
| Database | Neon Postgres, free plan | Real transactions. It sleeps after 5 idle minutes, so the first request after a gap is slower |
| AI | Groq free tier first, then Amazon Nova on Bedrock, then OpenAI | Groq's free plan allows 8,000 tokens a minute and one call sends about 3,100, so Nova answers some calls under load. A run of the 65 evals costs about $0.15 |

Every number we chose ourselves (speeds, timeouts, limits, model names) lives in `src/settings.ts`. One log line per tool call and AI call records the result code, time and tokens.

## Decisions, and what they cost us

| Decision | What we rejected | What it costs |
| --- | --- | --- |
| Rules in server code | Rules in the prompt | Every new rule needs code and tests |
| Confirmation id as a database row | Trusting the agent to ask | One extra step on every order |
| The AI never gets `place_order` in Genie | Letting the AI call it after a yes | Code must recognise a yes; unusual wordings need a second try |
| Re-check everything at order time | Version numbers for carts and rules | The same checks run twice per order |
| Trust the listed allergens | Blocking every dish not proven free of them, which is all of them | We can say "not listed", never "free from" |
| Drop restaurant descriptions | Filtering them with patterns or an AI | Nothing, since the clean ones only repeat cuisine and city |
| One app with strict folders | Three services | The parts cannot be scaled separately |
| SQL search | Vector search | Vague moods depend on the AI choosing good filters |
| Statuses saved in advance | A background worker | A real kitchen delay would need a different design |
| One agent loop | Several agents | One prompt covers every situation |
| A chain of providers | One provider, or many free accounts on one | Answers vary by model, so each needs evals. Many accounts would break Google's terms |
| Group picks wait for the host | Friends writing straight into the host's cart | The host has one more button to press |
| A group follows the host's diet and allergies | Each friend only checked against their own | A vegetarian host's group order stays vegetarian |
| Over budget is said on the bill, and one yes orders (24 Dec) | A second yes for every order over budget, which we had until then | A user can overspend with one yes, but only after a bill that says by how much. The brief asks for a second yes above ₹2,000 only, and every test user gets a ₹500 budget, so "chicken biryani for two" would have needed two yeses |
| Browse offers only cuisines the user can order (24 Dec) | The same eight cuisines everywhere | One more query when Browse opens |

## Known limits

- **The ETA speed is our assumption.** The brief does not give one. It is one number in `src/settings.ts`.
- **Genie may still find a new way to ask when it should act.** Runs 4 and 5 each had 3 of 65 cases where the AI asked instead of adding a dish. In run 4 we left it, because forcing the top result into the cart would also add dishes when a question is the right answer. After run 5 we added two narrow code rules (the table above), each tested against the cases where asking is right. They cover the two patterns we saw, not every possible one. In run 6 the first rule fired once, and that case passed.
- **The "less spicy" check covers swaps made with `replace_dish_id`,** which the tool description asks for. If a model removed the dish and added another in two separate calls, that would not be checked.
- **Group orders and the live page poll every few seconds** instead of pushing. That is simple and holds up on serverless, at the cost of a few seconds' delay.
