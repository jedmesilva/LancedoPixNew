import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { hasValidMercadoPagoWebhookSignature } from "./mercado-pago.js";

const secret = "unit-test-webhook-secret";
const paymentId = "123456789";
const requestId = "request-abc";
const timestamp = "1700000000";

function signatureFor(id: string, request: string, ts: string) {
  return createHmac("sha256", secret)
    .update(`id:${id.toLowerCase()};request-id:${request};ts:${ts};`)
    .digest("hex");
}

test("accepts an authentic Mercado Pago webhook signature", () => {
  const signature = signatureFor(paymentId, requestId, timestamp);
  assert.equal(
    hasValidMercadoPagoWebhookSignature({
      signatureHeader: `ts=${timestamp},v1=${signature}`,
      requestId,
      paymentId,
      secret,
    }),
    true,
  );
});

test("rejects a signature with a different payment ID or request ID", () => {
  const signature = signatureFor(paymentId, requestId, timestamp);
  assert.equal(
    hasValidMercadoPagoWebhookSignature({
      signatureHeader: `ts=${timestamp},v1=${signature}`,
      requestId: "different-request",
      paymentId,
      secret,
    }),
    false,
  );
  assert.equal(
    hasValidMercadoPagoWebhookSignature({
      signatureHeader: `ts=${timestamp},v1=${signature}`,
      requestId,
      paymentId: "987654321",
      secret,
    }),
    false,
  );
});

test("requires both webhook signature and request ID headers", () => {
  const signature = signatureFor(paymentId, requestId, timestamp);
  assert.equal(
    hasValidMercadoPagoWebhookSignature({
      signatureHeader: undefined,
      requestId,
      paymentId,
      secret,
    }),
    false,
  );
  assert.equal(
    hasValidMercadoPagoWebhookSignature({
      signatureHeader: `ts=${timestamp},v1=${signature}`,
      requestId: undefined,
      paymentId,
      secret,
    }),
    false,
  );
});
