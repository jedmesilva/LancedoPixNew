import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import {
  creditPackageBonusesTable,
  creditPackagesTable,
  creditTopupsTable,
  db,
  pixWebhookEventsTable,
  usersTable,
  walletEntriesTable,
  walletsTable,
} from "@workspace/db";
import { logger } from "./logger.js";
import {
  cancelMercadoPagoPayment,
  createPixPayment,
  getMercadoPagoAccessToken,
  getMercadoPagoPayment,
  type MercadoPagoPayment,
} from "./mercado-pago.js";
import { calculateCreditPackageGrantCents } from "./credit-package-pricing.js";
import { recordTopupSettlement } from "./treasury.js";
import { notifyLanceStateChanged } from "./realtime.js";

type ActionResult = "ok" | "invalid" | "exists" | "not-found" | "payment-error";
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const MAX_AMOUNT_CENTS = 100_000_000n;
const PAYMENT_EXPIRY_MS = 35 * 60_000;
const providerRefreshCooldown = new Map<string, number>();

function paymentIdOf(payment: MercadoPagoPayment) {
  return payment.id == null ? null : String(payment.id);
}

function amountCentsOf(payment: MercadoPagoPayment) {
  if (
    typeof payment.transaction_amount !== "number" ||
    !Number.isFinite(payment.transaction_amount)
  ) {
    return null;
  }
  return BigInt(Math.round(payment.transaction_amount * 100));
}

function providerPaymentMatchesTopup(
  payment: MercadoPagoPayment,
  topup: typeof creditTopupsTable.$inferSelect,
) {
  return (
    payment.external_reference === topup.id &&
    payment.currency_id === "BRL" &&
    payment.payment_method_id === "pix" &&
    amountCentsOf(payment) === topup.amountCents
  );
}

function parseProviderExpiry(payment: MercadoPagoPayment) {
  const parsed = payment.date_of_expiration
    ? new Date(payment.date_of_expiration)
    : new Date(Date.now() + PAYMENT_EXPIRY_MS);
  return Number.isNaN(parsed.getTime())
    ? new Date(Date.now() + PAYMENT_EXPIRY_MS)
    : parsed;
}

async function getTopupById(
  transaction: Transaction,
  topupId: string,
  lock = false,
) {
  const query = transaction
    .select()
    .from(creditTopupsTable)
    .where(eq(creditTopupsTable.id, topupId))
    .limit(1);
  const [topup] = lock ? await query.for("update") : await query;
  return topup;
}

async function getLatestPendingTopup(
  transaction: Transaction,
  userId: string,
) {
  const [topup] = await transaction
    .select()
    .from(creditTopupsTable)
    .where(
      and(
        eq(creditTopupsTable.userId, userId),
        eq(creditTopupsTable.status, "pending"),
      ),
    )
    .orderBy(desc(creditTopupsTable.createdAt))
    .limit(1)
    .for("update");
  return topup;
}

async function createProviderPayment(
  topup: typeof creditTopupsTable.$inferSelect,
  email: string,
) {
  const payment = await createPixPayment({
    idempotencyKey: topup.id,
    externalReference: topup.id,
    amount: Number(topup.amountCents) / 100,
    email,
    description: "Créditos Lance do Pix",
  });
  const providerPaymentId = paymentIdOf(payment);
  if (!providerPaymentId || !providerPaymentMatchesTopup(payment, topup)) {
    throw new Error("Mercado Pago returned an incomplete Pix payment.");
  }

  const qrCode = payment.point_of_interaction?.transaction_data?.qr_code;
  await db
    .update(creditTopupsTable)
    .set({
      providerPaymentId,
      txid: `MP-${providerPaymentId}`,
      pixCopyPaste: qrCode ?? "",
      pixQrCodeBase64:
        payment.point_of_interaction?.transaction_data?.qr_code_base64 ?? null,
      expiresAt: parseProviderExpiry(payment),
      updatedAt: new Date(),
    })
    .where(eq(creditTopupsTable.id, topup.id));
  if (
    payment.status !== "approved" &&
    !qrCode
  ) {
    throw new Error("Mercado Pago did not return a Pix copy-and-paste code.");
  }
  return payment;
}

async function findOrCreateTopup(
  userId: string,
  packageId: string,
): Promise<
  | { result: "ok"; topup: typeof creditTopupsTable.$inferSelect }
  | { result: "invalid" | "exists" }
> {
  return db.transaction(async (transaction) => {
    const [user] = await transaction
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1)
      .for("update");
    if (!user) return { result: "invalid" };

    const [selectedPackage] = await transaction
      .select({
        id: creditPackagesTable.id,
        priceCents: creditPackagesTable.priceCents,
        bonusCents: creditPackageBonusesTable.amountCents,
      })
      .from(creditPackagesTable)
      .leftJoin(
        creditPackageBonusesTable,
        eq(creditPackageBonusesTable.packageId, creditPackagesTable.id),
      )
      .where(
        and(
          eq(creditPackagesTable.id, packageId),
          eq(creditPackagesTable.active, true),
        ),
      )
      .limit(1);
    if (!selectedPackage) return { result: "invalid" };

    const bonusCents = selectedPackage.bonusCents ?? 0n;
    if (
      calculateCreditPackageGrantCents(selectedPackage.priceCents, bonusCents) >
      MAX_AMOUNT_CENTS
    ) {
      return { result: "invalid" };
    }

    const activeTopup = await getLatestPendingTopup(transaction, userId);
    const now = new Date();
    if (activeTopup) {
      if (
        activeTopup.origin === "pix" &&
        activeTopup.expiresAt.getTime() > now.getTime()
      ) {
        return { result: "ok", topup: activeTopup };
      }
      await transaction
        .update(creditTopupsTable)
        .set({ status: "expired", updatedAt: now })
        .where(eq(creditTopupsTable.id, activeTopup.id));
    }

    const topupId = randomUUID();
    const [topup] = await transaction
      .insert(creditTopupsTable)
      .values({
        id: topupId,
        userId,
        packageId: selectedPackage.id,
        amountCents: selectedPackage.priceCents,
        bonusCents,
        origin: "pix",
        status: "pending",
        txid: `MP-PENDING-${topupId}`,
        pixCopyPaste: "",
        pixQrCodeBase64: null,
        expiresAt: new Date(now.getTime() + PAYMENT_EXPIRY_MS),
      })
      .returning();
    return topup
      ? { result: "ok", topup }
      : { result: "invalid" };
  });
}

export async function createCreditTopup(
  userId: string,
  email: string,
  packageId: string,
): Promise<ActionResult> {
  try {
    // Fail before writing a top-up if the required credential is missing.
    getMercadoPagoAccessToken();
  } catch (error) {
    logger.error(
      { errorName: error instanceof Error ? error.name : "unknown" },
      "Mercado Pago is not configured for Pix top-ups",
    );
    return "payment-error";
  }

  const result = await findOrCreateTopup(userId, packageId);
  if (result.result !== "ok") return result.result;

  const { topup } = result;
  if (topup.providerPaymentId && topup.pixCopyPaste) return "ok";

  try {
    const payment = await createProviderPayment(topup, email);
    await processMercadoPagoPayment(payment);
    return "ok";
  } catch (error) {
    logger.warn(
      {
        topupId: topup.id,
        errorName: error instanceof Error ? error.name : "unknown",
      },
      "Could not create a Mercado Pago Pix payment",
    );
    return "payment-error";
  }
}

export async function processMercadoPagoPayment(
  payment: MercadoPagoPayment,
) {
  const providerPaymentId = paymentIdOf(payment);
  const externalReference = payment.external_reference;
  if (!providerPaymentId || !externalReference) return false;

  const changed = await db.transaction(async (transaction) => {
    const topup = await getTopupById(transaction, externalReference, true);
    if (
      !topup ||
      topup.origin !== "pix" ||
      !providerPaymentMatchesTopup(payment, topup) ||
      (topup.providerPaymentId &&
        topup.providerPaymentId !== providerPaymentId)
    ) {
      return false;
    }

    const now = new Date();
    const updateProviderReference = async () => {
      if (topup.providerPaymentId) return;
      await transaction
        .update(creditTopupsTable)
        .set({
          providerPaymentId,
          txid: `MP-${providerPaymentId}`,
          updatedAt: now,
        })
        .where(eq(creditTopupsTable.id, topup.id));
    };

    if (payment.status === "approved") {
      if (topup.status === "paid") return false;
      await updateProviderReference();

      const [wallet] = await transaction
        .select()
        .from(walletsTable)
        .where(eq(walletsTable.userId, topup.userId))
        .limit(1)
        .for("update");
      if (!wallet) throw new Error("Wallet is missing for approved top-up.");

      const creditsGranted = calculateCreditPackageGrantCents(
        topup.amountCents,
        topup.bonusCents,
      );
      const newBalance = wallet.balanceCents + creditsGranted;
      const [entry] = await transaction
        .insert(walletEntriesTable)
        .values({
          userId: topup.userId,
          type: "topup",
          amountCents: creditsGranted,
          balanceAfterCents: newBalance,
          origin: "pix",
          refType: "credit_topup",
          refId: topup.id,
        })
        .onConflictDoNothing()
        .returning();

      if (!entry) {
        const [existingEntry] = await transaction
          .select()
          .from(walletEntriesTable)
          .where(
            and(
              eq(walletEntriesTable.type, "topup"),
              eq(walletEntriesTable.refType, "credit_topup"),
              eq(walletEntriesTable.refId, topup.id),
            ),
          )
          .limit(1);
        if (!existingEntry) {
          throw new Error("Could not record the approved Pix credit.");
        }
        await transaction
          .update(creditTopupsTable)
          .set({
            status: "paid",
            paidAt: payment.date_approved
              ? new Date(payment.date_approved)
              : now,
            walletEntryId: existingEntry.id,
            providerPaymentId,
            txid: `MP-${providerPaymentId}`,
            updatedAt: now,
          })
          .where(eq(creditTopupsTable.id, topup.id));
        return true;
      }

      await transaction
        .update(walletsTable)
        .set({ balanceCents: newBalance, updatedAt: now })
        .where(eq(walletsTable.userId, topup.userId));
      await transaction
        .update(creditTopupsTable)
        .set({
          status: "paid",
          paidAt: payment.date_approved
            ? new Date(payment.date_approved)
            : now,
          walletEntryId: entry.id,
          providerPaymentId,
          txid: `MP-${providerPaymentId}`,
          updatedAt: now,
        })
        .where(eq(creditTopupsTable.id, topup.id));
      await recordTopupSettlement(transaction, {
        id: topup.id,
        userId: topup.userId,
        amountCents: topup.amountCents,
        bonusCents: topup.bonusCents,
        origin: "pix",
      });
      return true;
    }

    if (payment.status === "cancelled" || payment.status === "expired") {
      if (topup.status !== "pending") return false;
      await transaction
        .update(creditTopupsTable)
        .set({
          status: "expired",
          providerPaymentId,
          txid: `MP-${providerPaymentId}`,
          updatedAt: now,
        })
        .where(eq(creditTopupsTable.id, topup.id));
      return true;
    }
    if (payment.status === "rejected") {
      if (topup.status !== "pending") return false;
      await transaction
        .update(creditTopupsTable)
        .set({
          status: "failed",
          providerPaymentId,
          txid: `MP-${providerPaymentId}`,
          updatedAt: now,
        })
        .where(eq(creditTopupsTable.id, topup.id));
      return true;
    }

    await updateProviderReference();
    return false;
  });

  if (changed) notifyLanceStateChanged();
  return changed;
}

export async function refreshMercadoPagoTopup(paymentId: string) {
  const now = Date.now();
  for (const [cachedPaymentId, checkedAt] of providerRefreshCooldown) {
    if (now - checkedAt > 120_000) {
      providerRefreshCooldown.delete(cachedPaymentId);
    }
  }
  const lastCheckedAt = providerRefreshCooldown.get(paymentId) ?? 0;
  if (now - lastCheckedAt < 10_000) return false;
  providerRefreshCooldown.set(paymentId, now);
  const payment = await getMercadoPagoPayment(paymentId);
  return processMercadoPagoPayment(payment);
}

export async function discardPendingTopup(
  userId: string,
): Promise<ActionResult> {
  const [topup] = await db
    .select()
    .from(creditTopupsTable)
    .where(
      and(
        eq(creditTopupsTable.userId, userId),
        eq(creditTopupsTable.status, "pending"),
      ),
    )
    .orderBy(desc(creditTopupsTable.createdAt))
    .limit(1);
  if (!topup) return "not-found";

  if (topup.origin !== "pix") {
    await db
      .update(creditTopupsTable)
      .set({ status: "expired", updatedAt: new Date() })
      .where(eq(creditTopupsTable.id, topup.id));
    return "ok";
  }
  let providerPaymentId = topup.providerPaymentId;
  if (!providerPaymentId) {
    try {
      const [owner] = await db
        .select({ email: usersTable.email })
        .from(usersTable)
        .where(eq(usersTable.id, userId))
        .limit(1);
      if (!owner) return "invalid";
      const payment = await createProviderPayment(topup, owner.email);
      providerPaymentId = paymentIdOf(payment);
      if (payment.status === "approved") {
        await processMercadoPagoPayment(payment);
        return "ok";
      }
    } catch (error) {
      const [updatedTopup] = await db
        .select({ providerPaymentId: creditTopupsTable.providerPaymentId })
        .from(creditTopupsTable)
        .where(eq(creditTopupsTable.id, topup.id))
        .limit(1);
      providerPaymentId = updatedTopup?.providerPaymentId ?? null;
      if (!providerPaymentId) {
        logger.warn(
          {
            topupId: topup.id,
            errorName: error instanceof Error ? error.name : "unknown",
          },
          "Could not recover a Mercado Pago payment before cancellation",
        );
        return "payment-error";
      }
    }
  }
  if (!providerPaymentId) return "payment-error";

  try {
    const payment = await cancelMercadoPagoPayment(providerPaymentId);
    await processMercadoPagoPayment(payment);
    return ["cancelled", "expired", "approved"].includes(
      payment.status ?? "",
    )
      ? "ok"
      : "payment-error";
  } catch {
    try {
      const currentPayment = await getMercadoPagoPayment(providerPaymentId);
      await processMercadoPagoPayment(currentPayment);
      return currentPayment.status === "cancelled" ||
        currentPayment.status === "expired" ||
        currentPayment.status === "approved"
        ? "ok"
        : "payment-error";
    } catch (error) {
      logger.warn(
        {
          topupId: topup.id,
          errorName: error instanceof Error ? error.name : "unknown",
        },
        "Could not cancel a Mercado Pago Pix payment",
      );
      return "payment-error";
    }
  }
}

export async function getWebhookEventForProcessing(
  eventId: string,
  type: string,
  payload: Record<string, unknown>,
) {
  const [inserted] = await db
    .insert(pixWebhookEventsTable)
    .values({ eventId, type, payload })
    .onConflictDoNothing()
    .returning({ eventId: pixWebhookEventsTable.eventId });
  if (inserted) return true;
  const [existing] = await db
    .select({ processedAt: pixWebhookEventsTable.processedAt })
    .from(pixWebhookEventsTable)
    .where(eq(pixWebhookEventsTable.eventId, eventId))
    .limit(1);
  return !existing?.processedAt;
}

export async function markWebhookEventProcessed(eventId: string) {
  await db
    .update(pixWebhookEventsTable)
    .set({ processedAt: new Date(), error: null })
    .where(eq(pixWebhookEventsTable.eventId, eventId));
}

export async function markWebhookEventFailed(
  eventId: string,
  reason: string,
) {
  await db
    .update(pixWebhookEventsTable)
    .set({ error: reason })
    .where(eq(pixWebhookEventsTable.eventId, eventId));
}
