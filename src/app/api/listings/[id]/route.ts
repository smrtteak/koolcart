import { ownsListing } from "@/lib/commerce";
import { errorResponse, sellerAuth } from "@/lib/http";
import { HAGGLE_STYLES, type HaggleStyle } from "@/lib/haggle";
import { mutate } from "@/lib/store";

// Quick edits from the seller dashboard (stock +/-, haggling style, price and floor), and delete. Sellers can only touch their own listings.
export async function PATCH(req: Request, ctx: RouteContext<"/api/listings/[id]">) {
  const auth = sellerAuth(req);
  if ("denied" in auth) return auth.denied;
  try {
    const { id } = await ctx.params;
    const { stockDelta, haggleStyle, price, floorPrice } = (await req.json()) as {
      stockDelta?: number;
      haggleStyle?: string;
      price?: number;
      floorPrice?: number;
    };
    const cents = (n: unknown, name: string) => {
      if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number`);
      return Math.round(n * 100) / 100;
    };
    if (haggleStyle !== undefined && !HAGGLE_STYLES.includes(haggleStyle as HaggleStyle)) {
      throw new Error(`haggleStyle must be one of ${HAGGLE_STYLES.join(", ")}`);
    }
    const listing = await mutate((db) => {
      const l = db.listings.find((x) => x.id === id);
      if (!l || !ownsListing(l, auth.name)) throw new Error("Listing not found in your shop");
      if (stockDelta !== undefined) l.stock = Math.max(0, l.stock + Math.trunc(stockDelta));
      if (haggleStyle !== undefined) l.haggleStyle = haggleStyle as HaggleStyle;
      const nextPrice = price !== undefined ? cents(price, "price") : l.price;
      const nextFloor = floorPrice !== undefined ? cents(floorPrice, "floorPrice") : l.floorPrice;
      if (nextFloor > nextPrice) throw new Error("Your lowest price can't be above the price tag");
      l.price = nextPrice;
      l.floorPrice = nextFloor;
      return l;
    });
    return Response.json({ listing });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/listings/[id]">) {
  const auth = sellerAuth(req);
  if ("denied" in auth) return auth.denied;
  try {
    const { id } = await ctx.params;
    await mutate((db) => {
      const l = db.listings.find((x) => x.id === id);
      if (!l || !ownsListing(l, auth.name)) throw new Error("Listing not found in your shop");
      db.listings = db.listings.filter((x) => x.id !== id);
    });
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
