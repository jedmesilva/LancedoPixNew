import {
  createCipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  sql,
} from "drizzle-orm";
import {
  ApiErrorBody,
  GetLanceStateResponse,
  type LanceActionInput,
  type LanceStateOutput,
} from "@workspace/api-zod";
import {
  bidsTable,
  bonusesTable,
  creditPackageBonusesTable,
  creditPackagesTable,
  creditTopupsTable,
  db,
  disputesTable,
  payoutEventsTable,
  payoutRequestsTable,
  prizeTierQueueEntriesTable,
  prizeTiersTable,
  userSessionsTable,
  usersTable,
  walletEntriesTable,
  walletsTable,
} from "@workspace/db";
import { logger } from "./logger";
import type { CurrentUser } from "./auth";
import { calculateCreditPackageGrantCents } from "./credit-package-pricing";
import {
  DISPUTE_COUNTDOWN_SECONDS,
  getDisputeCountdownDeadline,
  getDisputeDeadline,
  getDisputeDisplayState,
  nextDisputeStartsAt,
} from "./dispute-progression";
import { secondsRemainingAtOvertake } from "./bid-time";
import {
  backfillTreasuryLedger,
  ensurePrizeObligation,
  recordBidAllocation,
  recordDisputeCloseAdjustment,
  recordTopupSettlement,
  releaseUnawardedPrizeReservation,
  updatePrizeCoverage,
} from "./treasury";
import {
  createOrReuseForecastBatch,
  loadTreasuryConfiguration,
} from "./prize-release";
import {
  eligiblePrizeCandidates,
  shufflePrizeCandidates,
} from "./prize-queue";
import { notifyLanceStateChanged } from "./realtime";
import { runAutomationTick } from "./admin-automation";

const START = DISPUTE_COUNTDOWN_SECONDS;
const DISPUTE_ENGINE_INTERVAL_MS = 1_000;
const PAYMENT_EXPIRY_SECONDS = 600;
const MAX_AMOUNT_CENTS = 100_000_000;
const LOCK_ID = 781_927;
const ACTIVE_STATUSES = ["scheduled", "live", "paused"] as const;
const PAYMENT_STATES = ["pending", "paid", "expired", "failed"] as const;
type PaymentState = (typeof PAYMENT_STATES)[number];
type ActionResult = "ok" | "funds" | "invalid" | "exists" | "creds" | "not-found";
type DisputeRecord = typeof disputesTable.$inferSelect;

const roundMoney = (value: number) => Math.round(value * 100) / 100;
const centsToMoney = (value: bigint) => Number(value) / 100;
const millisecondsLeft = (date: Date, now: number) =>
  Math.max(0, Math.ceil((date.getTime() - now) / 1000));

let engineSetupPromise: Promise<void> | null = null;

async function ensureEngineSetup() {
  if (!engineSetupPromise) {
    engineSetupPromise = (async () => {
      await db.transaction(async (transaction) => {
        await transaction.execute(sql`SELECT pg_advisory_xact_lock(${LOCK_ID})`);
        await loadTreasuryConfiguration(transaction);
      });
      await backfillTreasuryLedger();
    })().catch((error: unknown) => {
      engineSetupPromise = null;
      throw error;
    });
  }
  await engineSetupPromise;
}

async function getQueuedPrizeEntries(
  transaction: Parameters<Parameters<typeof db.transaction>[0]>[0],
) {
  const [firstPending] = await transaction
    .select({ cycleId: prizeTierQueueEntriesTable.cycleId })
    .from(prizeTierQueueEntriesTable)
    .where(eq(prizeTierQueueEntriesTable.status, "queued"))
    .orderBy(
      asc(prizeTierQueueEntriesTable.createdAt),
      asc(prizeTierQueueEntriesTable.position),
    )
    .limit(1)
    .for("update");
  if (!firstPending) return [];

  return transaction
    .select()
    .from(prizeTierQueueEntriesTable)
    .where(
      and(
        eq(prizeTierQueueEntriesTable.cycleId, firstPending.cycleId),
        eq(prizeTierQueueEntriesTable.status, "queued"),
      ),
    )
    .orderBy(asc(prizeTierQueueEntriesTable.position))
    .for("update");
}

async function selectNextQueuedPrize(
  transaction: Parameters<Parameters<typeof db.transaction>[0]>[0],
  batch: Awaited<ReturnType<typeof createOrReuseForecastBatch>>,
) {
  for (let cycleAttempt = 0; cycleAttempt < 2; cycleAttempt += 1) {
    let queuedEntries = await getQueuedPrizeEntries(transaction);
    if (queuedEntries.length === 0) {
      const eligible = eligiblePrizeCandidates(batch.tiers, batch.forecasts);
      if (eligible.length === 0) return null;

      const cycleId = randomUUID();
      await transaction.insert(prizeTierQueueEntriesTable).values(
        shufflePrizeCandidates(eligible).map((candidate, position) => ({
          cycleId,
          tierId: candidate.tier.id,
          forecastId: candidate.forecast.id,
          position,
        })),
      );
      queuedEntries = await getQueuedPrizeEntries(transaction);
    }

    for (const entry of queuedEntries) {
      const tier = batch.tiers.find((candidate) => candidate.id === entry.tierId);
      const forecast = batch.forecasts.find(
        (candidate) => candidate.tierId === entry.tierId,
      );
      if (!tier || !forecast?.passed) {
        await transaction
          .update(prizeTierQueueEntriesTable)
          .set({ status: "skipped", resolvedAt: new Date() })
          .where(eq(prizeTierQueueEntriesTable.id, entry.id));
        continue;
      }
      return { tier, forecast, queueEntryId: entry.id };
    }
  }
  return null;
}

async function markPrizeQueueEntryUsed(
  transaction: Parameters<Parameters<typeof db.transaction>[0]>[0],
  queueEntryId: string,
  disputeId: string,
  resolvedAt: Date,
) {
  await transaction
    .update(prizeTierQueueEntriesTable)
    .set({
      status: "used",
      disputeId,
      resolvedAt,
    })
    .where(eq(prizeTierQueueEntriesTable.id, queueEntryId));
}

async function ensureInitialDispute(): Promise<boolean> {
  return db.transaction(async (transaction) => {
    await transaction.execute(sql`SELECT pg_advisory_xact_lock(${LOCK_ID})`);

    const [existing] = await transaction
      .select()
      .from(disputesTable)
      .orderBy(desc(disputesTable.number))
      .limit(1);
    if (existing) return false;

    const now = new Date();
    const startsAt = new Date(
      Math.floor(now.getTime() / 60_000) * 60_000,
    );
    const batch = await createOrReuseForecastBatch(transaction, {
      anchorDisputeNumber: null,
      startsAt,
    });
    const selected = await selectNextQueuedPrize(transaction, batch);
    if (!selected) return false;

    const [dispute] = await transaction
      .insert(disputesTable)
      .values({
        number: 1,
        tierId: selected.tier.id,
        forecastId: selected.forecast.id,
        prizeCents: selected.tier.prizeCents,
        startingValueCents: 0n,
        stepCents: selected.tier.minimumStepCents,
        platformShareBps: batch.parameters.platformShareBps,
        coverageShareBps: batch.parameters.coverageShareBps,
        minimumCashCoverageBps:
          selected.tier.minimumCashCoverageBps ??
          batch.parameters.minimumCashCoverageBps,
        simulated: false,
        bidDurationS: DISPUTE_COUNTDOWN_SECONDS,
        status: "live",
        startsAt: now,
        startedAt: now,
      })
      .returning();
    await ensurePrizeObligation(transaction, dispute, false);
    await markPrizeQueueEntryUsed(
      transaction,
      selected.queueEntryId,
      dispute.id,
      now,
    );
    return true;
  });
}

async function ensureNextDispute(): Promise<boolean> {
  return db.transaction(async (transaction) => {
    await transaction.execute(sql`SELECT pg_advisory_xact_lock(${LOCK_ID})`);

    const [active] = await transaction
      .select({ id: disputesTable.id })
      .from(disputesTable)
      .where(inArray(disputesTable.status, [...ACTIVE_STATUSES]))
      .orderBy(desc(disputesTable.number))
      .limit(1)
      .for("update");
    if (active) return false;

    const [latest] = await transaction
      .select()
      .from(disputesTable)
      .orderBy(desc(disputesTable.number))
      .limit(1)
      .for("update");
    if (!latest || latest.status !== "ended") return false;
    if (!latest.endedAt) {
      throw new Error(`Ended dispute ${latest.id} is missing endedAt.`);
    }

    const startsAt = nextDisputeStartsAt(latest.endedAt);
    const batch = await createOrReuseForecastBatch(transaction, {
      anchorDisputeNumber: latest.number,
      startsAt,
      currentTierId: latest.tierId,
      currentPrizeCents: latest.prizeCents,
    });
    const selected = await selectNextQueuedPrize(transaction, batch);
    if (!selected) return false;

    const now = new Date();
    const startsImmediately = startsAt <= now;
    const [next] = await transaction
      .insert(disputesTable)
      .values({
        number: latest.number + 1,
        tierId: selected.tier.id,
        forecastId: selected.forecast.id,
        prizeCents: selected.tier.prizeCents,
        startingValueCents: latest.startingValueCents,
        stepCents: selected.tier.minimumStepCents,
        platformShareBps: batch.parameters.platformShareBps,
        coverageShareBps: batch.parameters.coverageShareBps,
        minimumCashCoverageBps:
          selected.tier.minimumCashCoverageBps ??
          batch.parameters.minimumCashCoverageBps,
        simulated: false,
        bidDurationS: DISPUTE_COUNTDOWN_SECONDS,
        status: startsImmediately ? "live" : "scheduled",
        startsAt,
        startedAt: startsImmediately ? now : null,
      })
      .returning();

    await ensurePrizeObligation(transaction, next, false);
    await markPrizeQueueEntryUsed(
      transaction,
      selected.queueEntryId,
      next.id,
      now,
    );
    return true;
  });
}

async function endDisputeWithoutBids(
  transaction: Parameters<Parameters<typeof db.transaction>[0]>[0],
  dispute: DisputeRecord,
  endedAt: Date,
) {
  await transaction
    .update(disputesTable)
    .set({
      status: "ended",
      endedAt,
      winnerId: null,
    })
    .where(eq(disputesTable.id, dispute.id));
  await releaseUnawardedPrizeReservation(transaction, dispute.id, endedAt);
}

async function advanceDispute(): Promise<boolean> {
  const now = new Date();
  return db.transaction(async (transaction) => {
    const [dispute] = await transaction
      .select()
      .from(disputesTable)
      .where(inArray(disputesTable.status, [...ACTIVE_STATUSES]))
      .orderBy(desc(disputesTable.number))
      .limit(1)
      .for("update");
    if (!dispute) return false;

    if (dispute.status === "scheduled" && dispute.startsAt <= now) {
      await transaction
        .update(disputesTable)
        .set({ status: "live", startedAt: now })
        .where(eq(disputesTable.id, dispute.id));
      return true;
    }

    if (dispute.status !== "live") return false;

    if (!dispute.leaderBidId) {
      const deadline = getDisputeDeadline(
        dispute.startedAt,
        dispute.startsAt,
        null,
      );
      if (deadline > now) return false;
      await endDisputeWithoutBids(transaction, dispute, now);
      return true;
    }

    const [leader] = await transaction
      .select()
      .from(bidsTable)
      .where(eq(bidsTable.id, dispute.leaderBidId))
      .limit(1);
    if (!leader) {
      throw new Error(`Dispute ${dispute.id} is missing its leader bid.`);
    }
    if (leader.expiresAt > now) return false;

    await transaction
      .update(bidsTable)
      .set({ result: "lost" })
      .where(eq(bidsTable.disputeId, dispute.id));
    await transaction
      .update(bidsTable)
      .set({ result: "won" })
      .where(eq(bidsTable.id, leader.id));
    await transaction
      .update(disputesTable)
      .set({
        status: "ended",
        endedAt: now,
        winnerId: leader.userId,
      })
      .where(eq(disputesTable.id, dispute.id));
    await recordDisputeCloseAdjustment(transaction, {
      ...dispute,
      status: "ended",
      endedAt: now,
      winnerId: leader.userId,
    });
    return true;
  });
}

let currentEngineTick: Promise<void> | null = null;

export function runDisputeEngine(): Promise<void> {
  if (currentEngineTick) return currentEngineTick;

  const tick = (async () => {
    await ensureEngineSetup();
    const createdInitial = await ensureInitialDispute();
    const advanced = await advanceDispute();
    const createdNext = await ensureNextDispute();
    const automatedBid = await runAutomationTick();
    if (createdInitial || advanced || createdNext || automatedBid) {
      notifyLanceStateChanged();
    }
  })();
  currentEngineTick = tick;

  return tick.finally(() => {
    if (currentEngineTick === tick) currentEngineTick = null;
  });
}

export function startDisputeEngine(
  onError: (error: unknown) => void,
): ReturnType<typeof setInterval> {
  const interval = setInterval(() => {
    void runDisputeEngine().catch(onError);
  }, DISPUTE_ENGINE_INTERVAL_MS);
  interval.unref();
  void runDisputeEngine().catch(onError);
  return interval;
}

function encryptionKey() {
  const sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret) throw new Error("SESSION_SECRET is required.");
  return Buffer.from(
    hkdfSync(
      "sha256",
      sessionSecret,
      Buffer.from("lance-do-pix-payouts"),
      Buffer.from("payout-personal-data-v1"),
      32,
    ),
  );
}

function encryptSensitiveValue(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}

function validCpf(value: string) {
  const cpf = value.replace(/\D/g, "");
  if (cpf.length !== 11 || /^(\d)\1+$/.test(cpf)) return false;
  const digitAt = (length: number, factor: number) => {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += Number(cpf[i]) * (factor - i);
    const digit = (sum * 10) % 11;
    return digit === 10 ? 0 : digit;
  };
  return digitAt(9, 10) === Number(cpf[9]) && digitAt(10, 11) === Number(cpf[10]);
}

function inferPixKeyType(key: string) {
  const normalized = key.trim();
  const digits = normalized.replace(/\D/g, "");
  if (validCpf(normalized)) return "cpf" as const;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized)) return "email" as const;
  if (/^\+?[\d\s().-]{10,20}$/.test(normalized) && digits.length >= 10 && digits.length <= 13) {
    return "phone" as const;
  }
  if (/^[a-f0-9-]{32,36}$/i.test(normalized)) return "random" as const;
  return null;
}

async function getState(user: CurrentUser | null): Promise<LanceStateOutput> {
  // The engine advances on its own one-second loop; snapshots must not wait
  // behind a tick that is doing unrelated automation or settlement work.
  const now = Date.now();

  const [activeDispute] = await db
    .select()
    .from(disputesTable)
    .where(inArray(disputesTable.status, [...ACTIVE_STATUSES]))
    .orderBy(desc(disputesTable.number))
    .limit(1);
  const [latest] = activeDispute
    ? [activeDispute]
    : await db
        .select()
        .from(disputesTable)
        .orderBy(desc(disputesTable.number))
        .limit(1);
  const activeTiers = latest
    ? []
    : await db
        .select()
        .from(prizeTiersTable)
        .where(eq(prizeTiersTable.active, true))
        .orderBy(asc(prizeTiersTable.sortOrder), asc(prizeTiersTable.id));
  const [previousDispute] =
    latest?.status === "scheduled"
      ? await db
          .select()
          .from(disputesTable)
          .where(eq(disputesTable.number, latest.number - 1))
          .limit(1)
      : [];

  let currentDispute: DisputeRecord;
  let phase: "soon" | "live" | "paused" | "ended" | "blocked";
  let nextStartsAt: Date | null = null;
  if (latest) {
    const displayState = getDisputeDisplayState(
      latest,
      previousDispute ?? null,
    );
    currentDispute = displayState.dispute;
    phase = displayState.phase;
    nextStartsAt = displayState.nextStartsAt;
    if (
      latest.status === "ended" &&
      nextStartsAt !== null &&
      nextStartsAt.getTime() <= now
    ) {
      phase = "blocked";
      nextStartsAt = null;
    }
  } else {
    const firstTier = activeTiers[0];
    if (!firstTier) throw new Error("No active prize tiers are configured.");
    const placeholderTime = new Date(now);
    currentDispute = {
      id: randomUUID(),
      number: 0,
      tierId: firstTier.id,
      forecastId: null,
      prizeCents: firstTier.prizeCents,
      startingValueCents: 0n,
      stepCents: firstTier.minimumStepCents,
      platformShareBps: 9000,
      coverageShareBps: 1000,
      minimumCashCoverageBps: 40000,
      simulated: false,
      bidDurationS: DISPUTE_COUNTDOWN_SECONDS,
      status: "blocked",
      startsAt: placeholderTime,
      startedAt: null,
      endedAt: null,
      pausedRemainingS: null,
      pausedAt: null,
      pausedTotalS: 0,
      leaderBidId: null,
      bidsCount: 0,
      bidsTotalCents: 0n,
      bonusTotalCents: 0n,
      winnerId: null,
      createdAt: placeholderTime,
      updatedAt: placeholderTime,
    };
    phase = "blocked";
  }

  const currentBids = await db
    .select({
      id: bidsTable.id,
      userId: bidsTable.userId,
      valueCents: bidsTable.valueCents,
      createdAt: bidsTable.createdAt,
      expiresAt: bidsTable.expiresAt,
      publicName: usersTable.publicName,
    })
    .from(bidsTable)
    .innerJoin(usersTable, eq(bidsTable.userId, usersTable.id))
    .where(eq(bidsTable.disputeId, currentDispute.id))
    .orderBy(desc(bidsTable.createdAt), desc(bidsTable.valueCents))
    .limit(30);

  const nameIndexes = new Map<string, number>();
  const names = ["Você"];
  const nameIndex = (userId: string, publicName: string) => {
    if (user?.id === userId) return 0;
    const existing = nameIndexes.get(userId);
    if (existing !== undefined) return existing;
    const index = names.length;
    names.push(publicName);
    nameIndexes.set(userId, index);
    return index;
  };

  const leader = currentBids[0] ?? null;
  const recentBids = currentBids.slice(0, 4);
  const history = recentBids.map((bid, index) => {
    // Include the current leader so the first accepted bid appears immediately.
    // Older bids are paired with the newer event that superseded them.
    const overtakingBid = index > 0 ? currentBids[index - 1] : null;
    const secondsRemainingWhenOvertaken =
      overtakingBid?.createdAt
        ? secondsRemainingAtOvertake(bid.expiresAt, overtakingBid.createdAt)
        : 0;
    return {
      n: nameIndex(bid.userId, bid.publicName),
      v: centsToMoney(bid.valueCents),
      at: bid.createdAt.getTime(),
      t: secondsRemainingWhenOvertaken,
    };
  });
  if (leader) nameIndex(leader.userId, leader.publicName);

  const targetAt =
    (phase === "soon" || phase === "ended")
      ? (nextStartsAt?.getTime() ?? null)
      : phase === "live"
        ? getDisputeDeadline(
            currentDispute.startedAt,
            currentDispute.startsAt,
            leader?.expiresAt ?? null,
          ).getTime()
        : null;
  const left =
    phase === "live" && targetAt !== null
      ? millisecondsLeft(new Date(targetAt), now)
      : phase === "paused"
        ? currentDispute.pausedRemainingS ?? 0
        : 0;
  const soon =
    phase === "blocked"
      ? 0
      : (phase === "soon" || phase === "ended") && targetAt !== null
        ? millisecondsLeft(new Date(targetAt), now)
        : START;
  const noActiveDispute = phase === "blocked";
  const valueCents = leader?.valueCents ?? currentDispute.startingValueCents;
  const [
    walletRows,
    topupRows,
    ownRows,
    auctionHistoryRows,
    payoutForLeader,
    bonusRows,
  ] =
    await Promise.all([
      user
        ? db
            .select()
            .from(walletsTable)
            .where(eq(walletsTable.userId, user.id))
            .limit(1)
        : Promise.resolve([]),
      user
        ? db
            .select()
            .from(creditTopupsTable)
            .where(eq(creditTopupsTable.userId, user.id))
            .orderBy(desc(creditTopupsTable.createdAt))
            .limit(1)
        : Promise.resolve([]),
      user
        ? db
            .select({
              id: bidsTable.id,
              disputeId: disputesTable.id,
              round: disputesTable.number,
              valueCents: bidsTable.valueCents,
              createdAt: bidsTable.createdAt,
              endedAt: disputesTable.endedAt,
              prizeCents: disputesTable.prizeCents,
              result: bidsTable.result,
              leaderBidId: disputesTable.leaderBidId,
              disputeStatus: disputesTable.status,
            })
            .from(bidsTable)
            .innerJoin(disputesTable, eq(bidsTable.disputeId, disputesTable.id))
            .where(eq(bidsTable.userId, user.id))
            .orderBy(desc(bidsTable.createdAt))
            .limit(50)
        : Promise.resolve([]),
      user
        ? db
            .select({
              id: disputesTable.id,
              round: disputesTable.number,
              prizeCents: disputesTable.prizeCents,
              endedAt: disputesTable.endedAt,
              highestUserBidCents: sql<bigint>`max(${bidsTable.valueCents})`.mapWith(
                bidsTable.valueCents,
              ),
              winnerId: disputesTable.winnerId,
              leaderBidId: disputesTable.leaderBidId,
            })
            .from(disputesTable)
            .innerJoin(
              bidsTable,
              and(
                eq(bidsTable.disputeId, disputesTable.id),
                eq(bidsTable.userId, user.id),
              ),
            )
            .where(eq(disputesTable.status, "ended"))
            .groupBy(
              disputesTable.id,
              disputesTable.number,
              disputesTable.prizeCents,
              disputesTable.endedAt,
              disputesTable.winnerId,
              disputesTable.leaderBidId,
            )
            .orderBy(
              desc(disputesTable.endedAt),
              desc(disputesTable.number),
            )
        : Promise.resolve([]),
      leader
        ? db
            .select({ id: payoutRequestsTable.id })
            .from(payoutRequestsTable)
            .where(
              and(
                eq(payoutRequestsTable.bidId, leader.id),
                sql`${payoutRequestsTable.status} <> 'rejected'`,
              ),
            )
            .limit(1)
        : Promise.resolve([]),
      db
        .select({ amountCents: bonusesTable.amountCents })
        .from(bonusesTable)
        .where(eq(bonusesTable.disputeId, currentDispute.id)),
    ]);
  const [wallet] = walletRows;
  let topup = topupRows[0];
  const balanceCents = wallet?.balanceCents ?? 0n;
  let payment: LanceStateOutput["wallet"]["pay"] = null;
  if (topup?.status === "pending" && topup.expiresAt.getTime() <= now) {
    await db
      .update(creditTopupsTable)
      .set({ status: "expired", updatedAt: new Date(now) })
      .where(eq(creditTopupsTable.id, topup.id));
    topup.status = "expired";
  }
  if (topup) {
    payment = {
      id: topup.id,
      amt: centsToMoney(topup.amountCents),
      bonusAmt: centsToMoney(topup.bonusCents),
      state: topup.status as PaymentState,
      left:
        topup.status === "pending"
          ? millisecondsLeft(topup.expiresAt, now)
          : 0,
      expiresAt: topup.expiresAt.getTime(),
      credited: topup.status === "paid",
      seed: 0,
      code: "SIMULADO",
    };
  }

  const ownBidIds = [
    ...new Set(
      [
        ...ownRows.map((bid) => bid.id),
        ...auctionHistoryRows.flatMap((auction) =>
          auction.winnerId === user?.id && auction.leaderBidId
            ? [auction.leaderBidId]
            : [],
        ),
      ],
    ),
  ];
  const payoutRows = ownBidIds.length
    ? await db
        .select({
          bidId: payoutRequestsTable.bidId,
          status: payoutRequestsTable.status,
        })
        .from(payoutRequestsTable)
        .where(inArray(payoutRequestsTable.bidId, ownBidIds))
    : [];
  const redeemedIds = new Set(payoutRows.map((row) => row.bidId));
  const redemptionStatusByBid = new Map(
    payoutRows.map((row) => [row.bidId, row.status]),
  );
  const mapOwnBid = (bid: (typeof ownRows)[number]) => {
    const isLeader =
      bid.disputeId === currentDispute.id && bid.leaderBidId === bid.id;
    const result =
      bid.result === "won" ? "won" : bid.result === "lost" ? "lost" : null;
    const status =
      bid.disputeStatus === "ended"
        ? result === "won"
          ? "won"
          : "outbid"
        : isLeader
          ? "leading"
          : "outbid";
    return {
      id: bid.id,
      round: bid.round,
      value: centsToMoney(bid.valueCents),
      at: bid.createdAt.getTime(),
      endedAt: bid.endedAt?.getTime() ?? null,
      prize: centsToMoney(bid.prizeCents),
      bonus: 0,
      res: result,
      redeemed: redeemedIds.has(bid.id),
      redemptionStatus: redemptionStatusByBid.get(bid.id) ?? null,
      status,
    } as const;
  };
  const bids = ownRows.map(mapOwnBid);
  const auctionHistory = auctionHistoryRows.map((auction) => {
    const won = auction.winnerId === user?.id;
    const winningBidId = won ? auction.leaderBidId : null;
    return {
      id: auction.id,
      round: auction.round,
      prize: centsToMoney(auction.prizeCents),
      endedAt: auction.endedAt?.getTime() ?? null,
      highestUserBid: centsToMoney(auction.highestUserBidCents),
      result: won ? "won" : "lost",
      bonus: 0,
      winningBidId,
      redeemed: winningBidId ? redeemedIds.has(winningBidId) : false,
      redemptionStatus: winningBidId
        ? (redemptionStatusByBid.get(winningBidId) ?? null)
        : null,
    } as const;
  });
  const redeemable = auctionHistory.filter(
    (auction) => auction.result === "won" && !auction.redeemed,
  ).length;

  const bonusCents = bonusRows.reduce((sum, row) => sum + row.amountCents, 0n);

  return GetLanceStateResponse.parse({
    cfg: {
      N: noActiveDispute ? [] : names,
      TOTAL: noActiveDispute ? 0 : DISPUTE_COUNTDOWN_SECONDS,
    },
    auction: {
      round: noActiveDispute ? 0 : currentDispute.number,
      prize:
        phase === "soon" || noActiveDispute
          ? null
          : centsToMoney(currentDispute.prizeCents),
      phase: noActiveDispute ? "none" : phase,
      value: noActiveDispute ? 0 : centsToMoney(valueCents),
      leader:
        noActiveDispute || !leader
          ? -1
          : nameIndex(leader.userId, leader.publicName),
      left: noActiveDispute ? 0 : left,
      soon: noActiveDispute ? 0 : soon,
      targetAt: noActiveDispute ? null : targetAt,
      bonusSecs: 0,
      notify: false,
      H: noActiveDispute ? [] : history,
      paid: noActiveDispute ? false : payoutForLeader.length > 0,
      minimumBid: noActiveDispute
        ? 0
        : centsToMoney(valueCents + currentDispute.stepCents),
      bonus:
        noActiveDispute || bonusCents <= 0n
          ? null
          : centsToMoney(bonusCents),
    },
    serverTime: Date.now(),
    wallet: { bal: centsToMoney(balanceCents), pay: payment },
    user: {
      id: user?.id ?? null,
      name: user?.name ?? "",
      email: user?.email ?? "",
      signedIn: Boolean(user),
      testAccount: user?.testAccount ?? false,
    },
    bids,
    auctionHistory,
    redeemable,
    controlsEnabled: false,
  });
}

async function getLatestActiveTopup(
  transaction: Parameters<Parameters<typeof db.transaction>[0]>[0],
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

async function placeBid(userId: string, amount: number): Promise<ActionResult> {
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT_CENTS / 100) {
    return "invalid";
  }
  const bidValueCents = BigInt(Math.round(amount * 100));
  const now = new Date();

  return db.transaction(async (transaction) => {
    const [bidder] = await transaction
      .select({ testAccount: usersTable.testAccount })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1);
    const [dispute] = await transaction
      .select()
      .from(disputesTable)
      .where(inArray(disputesTable.status, [...ACTIVE_STATUSES]))
      .orderBy(desc(disputesTable.number))
      .limit(1)
      .for("update");
    if (!dispute || dispute.status !== "live") return "invalid";

    let leaderBid: typeof bidsTable.$inferSelect | null = null;
    if (dispute.leaderBidId) {
      const [leader] = await transaction
        .select()
        .from(bidsTable)
        .where(eq(bidsTable.id, dispute.leaderBidId))
        .limit(1)
        .for("update");
      if (!leader) {
        throw new Error(`Dispute ${dispute.id} is missing its leader bid.`);
      }
      leaderBid = leader;
    }

    const deadline = getDisputeDeadline(
      dispute.startedAt,
      dispute.startsAt,
      leaderBid?.expiresAt ?? null,
    );
    if (deadline <= now) {
      if (leaderBid) {
        await transaction
          .update(bidsTable)
          .set({ result: "lost" })
          .where(eq(bidsTable.disputeId, dispute.id));
        await transaction
          .update(bidsTable)
          .set({ result: "won" })
          .where(eq(bidsTable.id, leaderBid.id));
        await transaction
          .update(disputesTable)
          .set({
            status: "ended",
            endedAt: now,
            winnerId: leaderBid.userId,
          })
          .where(eq(disputesTable.id, dispute.id));
        await recordDisputeCloseAdjustment(transaction, {
          ...dispute,
          status: "ended",
          endedAt: now,
          winnerId: leaderBid.userId,
        });
      } else {
        await endDisputeWithoutBids(transaction, dispute, now);
      }
      return "invalid";
    }

    const currentValue = leaderBid?.valueCents ?? dispute.startingValueCents;
    if (bidValueCents < currentValue + dispute.stepCents) return "invalid";

    const [wallet] = await transaction
      .select()
      .from(walletsTable)
      .where(eq(walletsTable.userId, userId))
      .limit(1)
      .for("update");
    if (!wallet || wallet.balanceCents < bidValueCents) return "funds";

    const newBalance = wallet.balanceCents - bidValueCents;
    await transaction
      .update(walletsTable)
      .set({ balanceCents: newBalance, updatedAt: now })
      .where(eq(walletsTable.userId, userId));
    const [entry] = await transaction
      .insert(walletEntriesTable)
      .values({
        userId,
        type: "bid",
        amountCents: -bidValueCents,
        balanceAfterCents: newBalance,
        origin: "bid",
        refType: "manual",
      })
      .returning();
    const expiresAt = getDisputeCountdownDeadline(now);
    const [bid] = await transaction
      .insert(bidsTable)
      .values({
        disputeId: dispute.id,
        userId,
        valueCents: bidValueCents,
        costCents: bidValueCents,
        walletEntryId: entry.id,
        expiresAt,
      })
      .returning();
    await transaction
      .update(walletEntriesTable)
      .set({ refType: "bid", refId: bid.id })
      .where(eq(walletEntriesTable.id, entry.id));
    await transaction
      .update(disputesTable)
      .set({
        leaderBidId: bid.id,
        bidsCount: sql`${disputesTable.bidsCount} + 1`,
        bidsTotalCents: sql`${disputesTable.bidsTotalCents} + ${bidValueCents}`,
      })
      .where(eq(disputesTable.id, dispute.id));
    const simulated = dispute.simulated || bidder?.testAccount !== false;
    await recordBidAllocation(transaction, {
      bidId: bid.id,
      userId,
      disputeId: dispute.id,
      amountCents: bid.costCents,
      platformShareBps: dispute.platformShareBps,
      coverageShareBps: dispute.coverageShareBps,
      simulated,
    });
    const coveredCents =
      ((dispute.bidsTotalCents + bidValueCents) *
        BigInt(dispute.coverageShareBps)) /
      10_000n;
    await updatePrizeCoverage(
      transaction,
      dispute.id,
      coveredCents,
      dispute.prizeCents,
      now,
    );
    return "ok";
  });
}

async function createCreditTopup(
  userId: string,
  packageId: string,
): Promise<ActionResult> {
  return db.transaction(async (transaction) => {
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
    if (!selectedPackage) return "invalid";

    const bonusCents = selectedPackage.bonusCents ?? 0n;
    if (
      calculateCreditPackageGrantCents(selectedPackage.priceCents, bonusCents) >
      BigInt(MAX_AMOUNT_CENTS)
    ) {
      return "invalid";
    }

    const active = await getLatestActiveTopup(transaction, userId);
    const now = new Date();
    if (active && active.expiresAt > now) return "exists";
    if (active) {
      await transaction
        .update(creditTopupsTable)
        .set({ status: "expired", updatedAt: now })
        .where(eq(creditTopupsTable.id, active.id));
    }

    const txid = `SIM-${randomUUID()}`;
    await transaction.insert(creditTopupsTable).values({
      userId,
      packageId: selectedPackage.id,
      amountCents: selectedPackage.priceCents,
      bonusCents,
      origin: "test",
      status: "pending",
      txid,
      pixCopyPaste: "SIMULACAO-SEM-PIX",
      expiresAt: new Date(now.getTime() + PAYMENT_EXPIRY_SECONDS * 1000),
    });
    return "ok";
  });
}

async function changeSimulatedTopupState(
  userId: string,
  nextState: PaymentState,
): Promise<ActionResult> {
  if (nextState === "pending" || !PAYMENT_STATES.includes(nextState)) {
    return "invalid";
  }

  return db.transaction(async (transaction) => {
    const topup = await getLatestActiveTopup(transaction, userId);
    if (!topup) return "not-found";

    const now = new Date();
    if (topup.expiresAt <= now && nextState === "paid") {
      await transaction
        .update(creditTopupsTable)
        .set({ status: "expired", updatedAt: now })
        .where(eq(creditTopupsTable.id, topup.id));
      return "invalid";
    }

    if (nextState === "paid") {
      const origin = topup.origin === "legacy" ? "test" : topup.origin;
      if (origin !== "test") return "invalid";

      const [wallet] = await transaction
        .select()
        .from(walletsTable)
        .where(eq(walletsTable.userId, userId))
        .limit(1)
        .for("update");
      if (!wallet) return "invalid";
      const creditsGranted = calculateCreditPackageGrantCents(
        topup.amountCents,
        topup.bonusCents,
      );
      const newBalance = wallet.balanceCents + creditsGranted;
      await transaction
        .update(walletsTable)
        .set({ balanceCents: newBalance, updatedAt: now })
        .where(eq(walletsTable.userId, userId));
      const [entry] = await transaction
        .insert(walletEntriesTable)
        .values({
          userId,
          type: "topup",
          amountCents: creditsGranted,
          balanceAfterCents: newBalance,
          origin,
          refType: "credit_topup",
          refId: topup.id,
        })
        .returning();
      await transaction
        .update(creditTopupsTable)
        .set({
          origin,
          status: "paid",
          paidAt: now,
          walletEntryId: entry.id,
          updatedAt: now,
        })
        .where(eq(creditTopupsTable.id, topup.id));
      await recordTopupSettlement(transaction, {
        id: topup.id,
        userId,
        amountCents: topup.amountCents,
        bonusCents: topup.bonusCents,
        origin,
      });
      return "ok";
    }

    await transaction
      .update(creditTopupsTable)
      .set({ status: nextState, updatedAt: now })
      .where(eq(creditTopupsTable.id, topup.id));
    return "ok";
  });
}

async function discardPendingTopup(userId: string): Promise<ActionResult> {
  return db.transaction(async (transaction) => {
    const topup = await getLatestActiveTopup(transaction, userId);
    if (!topup) return "not-found";
    await transaction
      .update(creditTopupsTable)
      .set({ status: "expired", updatedAt: new Date() })
      .where(eq(creditTopupsTable.id, topup.id));
    return "ok";
  });
}

async function requestPayout(
  userId: string,
  action: LanceActionInput,
): Promise<ActionResult> {
  const bidId = action.bidId;
  const pixKey = action.pixKey?.trim();
  const holderName = action.holderName?.trim();
  const cpfDigits = action.cpf?.replace(/\D/g, "") ?? "";
  const keyType = pixKey ? inferPixKeyType(pixKey) : null;
  if (
    !bidId ||
    !pixKey ||
    !keyType ||
    !holderName ||
    holderName.split(/\s+/).length < 2 ||
    !validCpf(cpfDigits)
  ) {
    return "invalid";
  }

  const key = encryptionKey();
  const cpfHash = createHmac("sha256", key).update(cpfDigits).digest();
  return db.transaction(async (transaction) => {
    const [bid] = await transaction
      .select()
      .from(bidsTable)
      .where(and(eq(bidsTable.id, bidId), eq(bidsTable.userId, userId)))
      .limit(1)
      .for("update");
    if (!bid || bid.result !== "won") return "not-found";

    const [existing] = await transaction
      .select({ id: payoutRequestsTable.id })
      .from(payoutRequestsTable)
      .where(eq(payoutRequestsTable.bidId, bid.id))
      .limit(1);
    if (existing) return "exists";

    const [dispute] = await transaction
      .select()
      .from(disputesTable)
      .where(eq(disputesTable.id, bid.disputeId))
      .limit(1);
    if (!dispute) return "not-found";

    const [request] = await transaction
      .insert(payoutRequestsTable)
      .values({
        bidId: bid.id,
        userId,
        prizeCents: dispute.prizeCents,
        bonusCents: 0n,
        amountCents: dispute.prizeCents,
        keyType,
        pixKeyEncrypted: encryptSensitiveValue(pixKey),
        holderName,
        cpfEncrypted: encryptSensitiveValue(cpfDigits),
        cpfHash,
        status: "requested",
      })
      .returning();
    await transaction.insert(payoutEventsTable).values({
      payoutId: request.id,
      status: "requested",
      note: "Solicitação de resgate registrada. A transferência Pix depende de processamento manual.",
      author: `user:${userId}`,
      visibleToUser: true,
    });
    return "ok";
  });
}

async function applyAction(
  user: CurrentUser | null,
  action: LanceActionInput,
): Promise<ActionResult> {
  switch (action.action) {
    case "bid":
      return user && action.amount !== undefined
        ? placeBid(user.id, action.amount)
        : "invalid";
    case "createPix":
      return user && action.packageId
        ? createCreditTopup(user.id, action.packageId)
        : "invalid";
    case "discardPix":
      return user ? discardPendingTopup(user.id) : "invalid";
    case "setPixState":
      return user && action.paymentState
        ? changeSimulatedTopupState(user.id, action.paymentState)
        : "invalid";
    case "redeem":
      return user ? requestPayout(user.id, action) : "invalid";
    case "updateName":
      if (!user || !action.name?.trim()) return "invalid";
      await db
        .update(usersTable)
        .set({
          name: action.name.trim(),
          publicName: action.name.trim(),
        })
        .where(eq(usersTable.id, user.id));
      return "ok";
  }
  return "invalid";
}

export async function getLanceState(user: CurrentUser | null) {
  return getState(user);
}

export async function applyLanceAction(
  user: CurrentUser | null,
  action: LanceActionInput,
) {
  const result = await applyAction(user, action);
  if (result === "ok") {
    notifyLanceStateChanged();
  }
  const state = await getState(user);
  return { result, state };
}
