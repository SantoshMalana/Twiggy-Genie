# Twiggy Genie

Order food from any AI assistant, over MCP. Built for India AI Open 2026, Round 2 (AI Engineer, Build).

> Work in progress. This file is updated as each part is finished.

## Status

| Part | State |
| --- | --- |
| Dataset loading and database tables | Done |
| Safety rules: allergens and diet | Done |
| Login, profiles, test-token endpoint | Not started |
| Commerce API and order simulator | Not started |
| MCP server | Not started |
| Genie web chat | Not started |
| Evals | Not started |

## Run it

You need Node.js 22 or newer.

```bash
npm install
npm test
```

The tests use an in-memory Postgres, so they need no accounts or keys.

To load a real database:

1. Create a free Postgres project on Neon and copy its connection string.
2. Copy `.env.example` to `.env` and paste the string after `DATABASE_URL=`.
3. Run:

```bash
npm run db:migrate
npm run db:seed
```

## Where things are

| Path | What it does |
| --- | --- |
| `data/` | The contest dataset, unchanged |
| `src/domain/dataset.ts` | Loads the files and checks their shape |
| `src/domain/rules.ts` | Decides whether a dish is allowed. The most important file |
| `src/domain/allergens.ts` | Turns words like "groundnuts" into the dataset's allergen names |
| `src/domain/untrusted-text.ts` | Why restaurant descriptions never leave `data/` |
| `src/domain/eta.ts` | Distance and delivery time |
| `src/settings.ts` | Every number we chose ourselves, in one place |
| `src/db/schema.ts` | The 12 tables and the rules Postgres enforces |
| `src/db/seed.ts` | Loads the dataset into the database |

## Assumptions

- **Opening hours are shown but not enforced.** The dataset README says `is_open` decides.
- **Totals are the sum of dish prices.** The dataset has no delivery fees or taxes.
- **Listed allergens are trusted.** The dataset never verifies that an allergen is absent, so we say "not listed" and never "free from".
- **Travel time** is straight-line distance × 1.3, at 25 km/h. The brief does not give a speed.
- **Users with a city but no address** are placed at the average position of that city's restaurants.

## AI usage log

| Date | Tool | What it was used for |
| --- | --- | --- |
| 22 Dec 2026 | Claude | Architecture, dataset analysis, and first version of the database, safety rules and tests |
