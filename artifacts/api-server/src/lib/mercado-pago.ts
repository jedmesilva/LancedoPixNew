import { createHmac, timingSafeEqual } from "node:crypto";
import { logger } from "./logger.js";

const API_BASE_URL = "https://api.mercadopago.com";
const WEBHOOK_PATH = "/api/payments/mercadopago/webhook";

export type MercadoPagoPayment = {
  id?: string | number;
  status?: string;
  status_detail?: string;
  external_reference?: string | null;
  transaction_amount?: number;
  currency_id?: string;
  payment_method_id?: string;
  date_approved?: string | null;
  date_of_expiration?: string | null;
  point_of_interaction?: {
    transaction_data?: {
      qr_code?: string;
      qr_code_base64?: string;
    };
  };
};

export class MercadoPagoApiError extends Error {
  constructor(
    message: string,
    readonly statusCode?: number,
  ) {
    super(message);
    this.name = "MercadoPagoApiError";
  }
}

export function getMercadoPagoAccessToken() {
  const token = process.env.MERCADO_PAGO_ACCESS_TOKEN?.trim();
  if (!token) {
    throw new MercadoPagoApiError(
      "MERCADO_PAGO_ACCESS_TOKEN is not configured.",
    );
  }
  return token;
}

export function getMercadoPagoWebhookUrl() {
  const configuredUrl = process.env.MERCADO_PAGO_WEBHOOK_URL?.trim();
  const domain =
    configuredUrl ??
    process.env.REPLIT_DOMAINS?.split(",")
      .map((value) => value.trim())
      .find(Boolean);
  if (!domain) return undefined;

  let url: URL;
  try {
    url = new URL(
      domain.includes("://") ? domain : `https://${domain}`,
    );
  } catch {
    throw new MercadoPagoApiError("Mercado Pago webhook URL is invalid.");
  }
  if (url.protocol !== "https:") {
    throw new MercadoPagoApiError(
      "Mercado Pago webhook URL must use HTTPS.",
    );
  }
  url.pathname = WEBHOOK_PATH;
  url.search = "";
  url.hash = "";
  return url.toString();
}

async function requestPayment(
  path: string,
  options: {
    method?: "GET" | "POST" | "PUT";
    body?: Record<string, unknown>;
    idempotencyKey?: string;
  } = {},
): Promise<MercadoPagoPayment> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${getMercadoPagoAccessToken()}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  if (options.idempotencyKey) {
    headers["X-Idempotency-Key"] = options.idempotencyKey;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? "GET",
      headers,
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      signal: AbortSignal.timeout(8_000),
    });
  } catch (error) {
    logger.warn(
      { errorName: error instanceof Error ? error.name : "unknown" },
      "Mercado Pago request could not be completed",
    );
    throw new MercadoPagoApiError("Mercado Pago request failed.");
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok || !body || typeof body !== "object") {
    logger.warn(
      { statusCode: response.status },
      "Mercado Pago returned an unsuccessful response",
    );
    throw new MercadoPagoApiError(
      "Mercado Pago request failed.",
      response.status,
    );
  }
  return body as MercadoPagoPayment;
}

export async function createPixPayment(input: {
  idempotencyKey: string;
  externalReference: string;
  amount: number;
  email: string;
  description: string;
}) {
  const expiresAt = new Date(Date.now() + 35 * 60_000).toISOString();
  const notificationUrl = getMercadoPagoWebhookUrl();
  return requestPayment("/v1/payments", {
    method: "POST",
    idempotencyKey: input.idempotencyKey,
    body: {
      transaction_amount: input.amount,
      description: input.description,
      payment_method_id: "pix",
      external_reference: input.externalReference,
      date_of_expiration: expiresAt,
      ...(notificationUrl ? { notification_url: notificationUrl } : {}),
      payer: { email: input.email },
    },
  });
}

export async function getMercadoPagoPayment(paymentId: string) {
  return requestPayment(`/v1/payments/${encodeURIComponent(paymentId)}`);
}

export async function cancelMercadoPagoPayment(paymentId: string) {
  return requestPayment(`/v1/payments/${encodeURIComponent(paymentId)}`, {
    method: "PUT",
    body: { status: "cancelled" },
  });
}

export function hasValidMercadoPagoWebhookSignature(input: {
  signatureHeader: string | undefined;
  requestId: string | undefined;
  paymentId: string;
  secret: string;
}) {
  if (!input.signatureHeader || !input.requestId) return false;

  const values = new Map<string, string>();
  for (const part of input.signatureHeader.split(",")) {
    const separator = part.indexOf("=");
    if (separator < 1) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key && value) values.set(key, value);
  }
  const timestamp = values.get("ts");
  const signature = values.get("v1");
  if (!timestamp || !signature || !/^[a-f0-9]{64}$/i.test(signature)) {
    return false;
  }

  const manifest =
    `id:${input.paymentId.toLowerCase()};` +
    `request-id:${input.requestId};` +
    `ts:${timestamp};`;
  const expected = createHmac("sha256", input.secret)
    .update(manifest)
    .digest();
  const received = Buffer.from(signature, "hex");
  return (
    received.length === expected.length &&
    timingSafeEqual(received, expected)
  );
}
