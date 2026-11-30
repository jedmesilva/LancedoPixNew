import assert from "node:assert/strict";
import test from "node:test";
import { calculateCreditPackageGrantCents } from "./credit-package-pricing";

test("grants package credits plus the linked bonus", () => {
  assert.equal(
    calculateCreditPackageGrantCents(5_000n, 2_000n),
    7_000n,
  );
});

test("grants the package value when there is no bonus", () => {
  assert.equal(calculateCreditPackageGrantCents(1_000n, 0n), 1_000n);
});

test("rejects invalid package amounts", () => {
  assert.throws(
    () => calculateCreditPackageGrantCents(0n, 100n),
    RangeError,
  );
  assert.throws(
    () => calculateCreditPackageGrantCents(1_000n, -1n),
    RangeError,
  );
});
