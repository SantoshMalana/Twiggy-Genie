import { readJson, userRoute } from "@/src/http/handle";
import { addToCart, addToCartInput, viewCart } from "@/src/services/cart";

export const GET = userRoute("view_cart", (ctx) => viewCart(ctx));

export const POST = userRoute("add_to_cart", async (ctx, request) =>
  addToCart(ctx, await readJson(request, addToCartInput)),
);
