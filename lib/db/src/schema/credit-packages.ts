import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";

export const creditPackagesTable = pgTable(
  "credit_packages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    priceCents: bigint("price_cents", { mode: "bigint" }).notNull(),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    tag: text("tag"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check("credit_packages_price_positive_check", sql`${table.priceCents} > 0`),
    uniqueIndex("credit_packages_code_unique").on(table.code),
    index("credit_packages_active_order_idx").on(
      table.active,
      table.sortOrder,
      table.priceCents,
    ),
  ],
);

export const insertCreditPackageSchema = createInsertSchema(
  creditPackagesTable,
).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertCreditPackage = z.infer<typeof insertCreditPackageSchema>;
export type CreditPackage = typeof creditPackagesTable.$inferSelect;
