import { createHash } from "node:crypto";
import { Router, type IRouter, type Request } from "express";
import {
  getMercadoPagoPayment,
  hasValidMercadoPagoWebhookSignature,
} from "../lib/mercado-pago.js";
import {
  getWebhookEventForProcessing,
  markWebhookEventFailed,
  markWebhookEventProcessed,
  processMercadoPagoPayment,
} from "../lib/credit-topups.js";

const router: IRouter = Router();

function asString(value: unknown) {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function getNotificationData(req: Request) {
  const body =
    req.body && typeof req.body === "object"
      ? (req.body as Record<string, unknown>)
      : {};
  const data =
    body.data && typeof body.data === "object"
      ? (body.data as Record<string, unknown>)
      : {};
  const paymentId =
    asString(data.id) ??
    asString(req.query["data.id"]) ??
    asString(req.query.id);
  const type =
    asString(body.type) ??
    asString(req.query.type) ??
    asString(req.query.topic) ??
    "unknown";
  const action = asString(body.action)?.slice(0, 100) ?? null;
  const requestId = req.get("x-request-id") ?? undefined;
  return {
    paymentId,
    type: type.slice(0, 80),
    action,
    requestId: requestId?.slice(0, 200),
  };
}

router.get("/payments/mercadopago/webhook", (_req, res): void => {
  res.status(200).json({ ready: true });
});

router.post(
  "/payments/mercadopago/webhook",
  async (req, res): Promise<void> => {
    const notification = getNotificationData(req);
    if (!notification.paymentId) {
      res.status(200).json({ received: true, ignored: true });
      return;
    }
    if (!/^\d{1,32}$/.test(notification.paymentId)) {
      res.status(400).json({ error: "Invalid payment ID." });
      return;
    }

    const webhookSecret = process.env.MERCADO_PAGO_WEBHOOK_SECRET?.trim();
    if (
      webhookSecret &&
      !hasValidMercadoPagoWebhookSignature({
        signatureHeader: req.get("x-signature"),
        requestId: notification.requestId,
        paymentId: notification.paymentId,
        secret: webhookSecret,
      })
    ) {
      req.log.warn("Rejected Mercado Pago webhook with invalid signature");
      res.status(401).json({ error: "Invalid webhook signature." });
      return;
    }

    const eventId = createHash("sha256")
      .update(
        [
          notification.type,
          notification.action ?? "",
          notification.paymentId,
          notification.requestId ?? "",
        ].join(":"),
      )
      .digest("hex");
    const shouldProcess = await getWebhookEventForProcessing(
      eventId,
      notification.type,
      {
        action: notification.action,
        paymentId: notification.paymentId,
      },
    );
    if (!shouldProcess) {
      res.status(200).json({ received: true, duplicate: true });
      return;
    }

    try {
      const payment = await getMercadoPagoPayment(notification.paymentId);
      await processMercadoPagoPayment(payment);
      await markWebhookEventProcessed(eventId);
      res.status(200).json({ received: true });
    } catch (error) {
      await markWebhookEventFailed(
        eventId,
        error instanceof Error ? error.name : "unknown",
      );
      req.log.warn(
        { eventId, errorName: error instanceof Error ? error.name : "unknown" },
        "Could not process Mercado Pago webhook",
      );
      res.status(503).json({ error: "Webhook processing will be retried." });
    }
  },
);

export default router;
