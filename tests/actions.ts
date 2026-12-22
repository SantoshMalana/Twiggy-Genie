import { addToCart, addToCartInput } from "../src/services/cart";
import { searchInput, searchRestaurants } from "../src/services/catalogue";
import type { Ctx } from "../src/services/context";

// Short forms that check the input first, exactly as the API and MCP tools do.
export const search = (ctx: Ctx, input: object) => searchRestaurants(ctx, searchInput.parse(input));
export const add = (ctx: Ctx, input: object) => addToCart(ctx, addToCartInput.parse(input));
