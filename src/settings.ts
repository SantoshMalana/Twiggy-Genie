/** Every number we chose ourselves lives here, so it is easy to find and change. */
export const settings = {
  eta: {
    roadFactor: 1.3, // roads are longer than a straight line
    speedKmh: 25, // a delivery rider in city traffic
  },
  order: {
    highValuePaise: 2_000_00, // the brief: ask again above ₹2,000
    confirmationMinutes: 10,
    maxQuantity: 20, // also enforced by the database
    // Seconds after ordering when each status starts. A demo delivery takes 4 minutes.
    timelineSeconds: {
      PLACED: 0,
      ACCEPTED: 20,
      PREPARING: 90, // cancelling is possible until here
      OUT_FOR_DELIVERY: 150,
      DELIVERED: 240,
    },
  },
  tokenDays: { login: 7, mcp: 60, eval: 7 },
  login: {
    maxFailures: 8, // wrong passwords for one email...
    windowMinutes: 15, // ...within this time, then that email waits this long
  },
  group: {
    hours: 3, // a group link stops working after this
    maxMembers: 8, // friends, not counting the host
    nameLength: 30,
  },
  search: {
    defaultLimit: 5,
    maxLimit: 10,
    dishesPerRestaurant: 3,
    wordSimilarity: 0.5, // "biriyani" still finds "biryani"
  },
  agent: {
    maxSteps: 8, // most rounds of tool use in one reply
    messagesPerDay: 40, // per user, so one visitor cannot use up the free quota
    // Across everyone. Anyone can make new users, so this is what really protects
    // the AI budget. One eval run sends about 150 messages.
    messagesPerDayForEveryone: 1500,
    maxMessageLength: 500,
    historyMessages: 12, // how much of the chat the AI sees again
    firstWordTimeoutMs: 20_000, // then we try the next provider
    rateLimitedRestMs: 60_000, // a provider that said "too many requests" usually recovers within a minute
    restMs: 3 * 60_000, // how long a failed provider is left alone
    // Tried in this order. A provider without a key in .env is skipped.
    models: [
      { provider: "gemini", model: "gemini-3.5-flash-lite" },
      { provider: "groq", model: "openai/gpt-oss-120b" },
      { provider: "groq", model: "qwen/qwen3.8-27b" },
      { provider: "bedrock", model: "global.amazon.nova-2-lite-v1:0" }, // paid, but steadier than the smallest free one
      // Free, but it sent broken tool calls in run 9 (a limit of 20, empty fields, bad JSON), so it comes after Nova.
      { provider: "groq", model: "openai/gpt-oss-20b" },
      { provider: "openrouter", model: "openrouter/free" },
      { provider: "openai", model: "gpt-6-luna" },
    ],
  },
} as const;
