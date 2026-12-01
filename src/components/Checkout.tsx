"use client";

import { rememberOrder } from "@/lib/my-orders";
import { KoolUpiCheckout, type CheckoutLine } from "./KoolUpi";
import { PayPalCheckout, usePayPalConfig } from "./PayPalCheckout";

type Paid = { id: string; total: number; payerName?: string };

/** The shop's pay button: KoolUPI by default, or PayPal Checkout when the server is set to PayPal. */
export function Checkout(props: {
  amount: number;
  orderId?: string;
  createOrder?: () => Promise<string>;
  onPaid?: (order: Paid) => void;
  /** What's being bought, shown as the receipt on the checkout screen. */
  items?: CheckoutLine[];
}) {
  const config = usePayPalConfig();
  // Every paid order lands in this browser's "Your orders" page.
  const onPaid = (order: Paid) => {
    rememberOrder(order.id);
    props.onPaid?.(order);
  };
  if (!config) return <div className="h-12 animate-pulse bg-surface-strong" />;
  if (config.paymentProvider === "paypal") {
    const { items: _items, ...rest } = props; // eslint-disable-line @typescript-eslint/no-unused-vars
    return <PayPalCheckout {...rest} onPaid={onPaid} />;
  }
  return <KoolUpiCheckout {...props} onPaid={onPaid} />;
}
