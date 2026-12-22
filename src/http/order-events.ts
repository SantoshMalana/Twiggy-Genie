import type { Ctx } from "../services/context";
import { trackOrder } from "../services/orders";

const CHECK_EVERY_MS = 3000;
const STOP_AFTER_MS = 280_000; // just under Vercel's limit. The browser then reconnects by itself

/** Sends the order each time its status changes, until it is delivered or cancelled. */
export async function orderEvents(ctx: Ctx, orderId: string, signal: AbortSignal): Promise<Response> {
  const first = await trackOrder(ctx, { order_id: orderId }); // refuses early if it is not theirs
  const encoder = new TextEncoder();
  const started = Date.now();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: unknown) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      try {
        let order = first;
        send(order);
        while (!isOver(order.status) && !signal.aborted && Date.now() - started < STOP_AFTER_MS) {
          await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));
          const latest = await trackOrder({ ...ctx, now: new Date() }, { order_id: orderId });
          if (latest.status !== order.status) send(latest);
          order = latest;
        }
      } catch (error) {
        if (!signal.aborted) console.error(error);
      }
      if (!signal.aborted) controller.close();
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform" },
  });
}

function isOver(status: string): boolean {
  return status === "DELIVERED" || status === "CANCELLED";
}
