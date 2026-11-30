import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import {
  bigint,
  check,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { creditPackagesTable } from "./credit-packages";

export const creditPackageBonusesTable = pgTable(
  "credit_package_bonuses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    packageId: uuid("package_id")
      .notNull()
      .references(() => creditPackagesTable.id, { onDelete: "cascade" }),
    amountCents: bigint("amount_cents", { mode: "bigint" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check(
      "credit_package_bonuses_amount_positive_check",
      sql`${table.amountCents} > 0`,
    ),
    uniqueIndex("credit_package_bonuses_package_unique").on(table.packageId),
  ],
);

export const insertCreditPackageBonusSchema = createInsertSchema(
  creditPackageBonusesTable,
).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertCreditPackageBonus = z.infer<
  typeof insertCreditPackageBonusSchema
>;
export type CreditPackageBonus = typeof creditPackageBonusesTable.$inferSelect;
