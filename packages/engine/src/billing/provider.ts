/**
 * Everything the platform needs from a payment provider. Stripe is the planned implementation (D8) but
 * no live call is made anywhere in this repository: the real adapter is a stub that refuses to run.
 * Card data never reaches DdotsMail; only the provider's customer and subscription ids are stored.
 */
export type BillingEvent =
  | {
      type: 'subscription.activated';
      customerId: string;
      subscriptionId: string;
      planCode: string;
      periodStart: Date;
      periodEnd: Date;
    }
  | { type: 'subscription.renewed'; subscriptionId: string; periodStart: Date; periodEnd: Date }
  | { type: 'subscription.canceled'; subscriptionId: string }
  | { type: 'payment.failed'; subscriptionId: string }
  | {
      type: 'invoice.paid';
      subscriptionId: string;
      providerInvoiceId: string;
      amountMinor: number;
      currency: string;
      periodStart: Date;
    };

export interface BillingProvider {
  readonly name: string;
  createCustomer(input: { organizationId: string; email: string }): Promise<{ customerId: string }>;
  /** Returns a hosted URL where the customer pays; the activation arrives later as a webhook event. */
  startCheckout(input: {
    customerId: string;
    planCode: string;
    successUrl: string;
    cancelUrl: string;
  }): Promise<{ url: string }>;
  cancelSubscription(subscriptionId: string): Promise<void>;
  /** Verifies the provider's signature on the raw body and returns a normalized event. Throws on a bad signature. */
  parseWebhook(rawBody: string, signatureHeader: string): BillingEvent;
}

export class BillingNotConfiguredError extends Error {
  constructor() {
    super('No billing provider is configured');
  }
}

/** Placeholder for the Stripe adapter: every method refuses, so nothing can call Stripe by accident. */
export class StripeBillingProvider implements BillingProvider {
  readonly name = 'stripe';
  createCustomer(): never {
    throw new BillingNotConfiguredError();
  }
  startCheckout(): never {
    throw new BillingNotConfiguredError();
  }
  cancelSubscription(): never {
    throw new BillingNotConfiguredError();
  }
  parseWebhook(): never {
    throw new BillingNotConfiguredError();
  }
}
