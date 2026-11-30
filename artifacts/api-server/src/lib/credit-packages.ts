import { asc, eq } from "drizzle-orm";
import {
  creditPackageBonusesTable,
  creditPackagesTable,
  db,
} from "@workspace/db";

function centsAsSafeNumber(cents: bigint): number {
  const value = Number(cents);
  if (!Number.isSafeInteger(value)) {
    throw new Error("Credit package value exceeds the API's safe integer range.");
  }
  return value;
}

export async function listActiveCreditPackages() {
  const rows = await db
    .select({
      id: creditPackagesTable.id,
      priceCents: creditPackagesTable.priceCents,
      bonusCents: creditPackageBonusesTable.amountCents,
      tag: creditPackagesTable.tag,
      sortOrder: creditPackagesTable.sortOrder,
    })
    .from(creditPackagesTable)
    .leftJoin(
      creditPackageBonusesTable,
      eq(creditPackageBonusesTable.packageId, creditPackagesTable.id),
    )
    .where(eq(creditPackagesTable.active, true))
    .orderBy(asc(creditPackagesTable.sortOrder), asc(creditPackagesTable.priceCents));

  return rows.map((row) => ({
    id: row.id,
    priceCents: centsAsSafeNumber(row.priceCents),
    bonusCents: centsAsSafeNumber(row.bonusCents ?? 0n),
    tag: row.tag,
    sortOrder: row.sortOrder,
  }));
}
