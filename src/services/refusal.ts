/** Every reason we can say no, with the HTTP status the REST API uses for it. */
export const REFUSAL_STATUS = {
  // Input and login
  INVALID_INPUT: 400,
  NOT_LOGGED_IN: 401,
  WRONG_LOGIN: 401,
  EMAIL_TAKEN: 409,
  TOO_MANY_ATTEMPTS: 429,
  UNKNOWN_CITY: 400,
  // Food rules
  ALLERGEN_BLOCKED: 409,
  ALLERGEN_UNVERIFIED: 409,
  DIET_BLOCKED: 409,
  // Restaurants and dishes
  RESTAURANT_NOT_FOUND: 404,
  DISH_NOT_FOUND: 404,
  RESTAURANT_CLOSED: 409,
  OUT_OF_AREA: 409,
  // Cart
  EMPTY_CART: 409,
  NOT_IN_CART: 409,
  DIFFERENT_RESTAURANT: 409,
  TOO_MANY: 409,
  NOT_MILDER: 409,
  // Ordering
  CONFIRMATION_INVALID: 409,
  CONFIRMATION_EXPIRED: 409,
  CART_CHANGED: 409,
  SECOND_YES_NEEDED: 409,
  ALREADY_PLACED: 409,
  ORDER_NOT_FOUND: 404,
  TOO_LATE_TO_CANCEL: 409,
  // Group orders
  GROUP_NOT_FOUND: 404,
  GROUP_CLOSED: 409,
  GROUP_FULL: 409,
  NOT_IN_GROUP: 403,
  HOST_ONLY: 403,
  HOST_USES_OWN_CART: 409,
  PICK_IN_CART: 409,
} as const;

export type RefusalCode = keyof typeof REFUSAL_STATUS;

/**
 * A "no" that we planned for. The code is for programs, the message is for
 * people, and nextStep tells an AI agent what it can usefully do instead.
 */
export class Refusal extends Error {
  constructor(
    readonly code: RefusalCode,
    message: string,
    readonly nextStep: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "Refusal";
  }

  toJSON() {
    return {
      ok: false as const,
      code: this.code,
      message: this.message,
      next_step: this.nextStep,
      ...(this.details && { details: this.details }),
    };
  }
}
