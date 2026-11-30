export function calculateCreditPackageGrantCents(
  priceCents: bigint,
  bonusCents: bigint,
): bigint {
  if (priceCents <= 0n || bonusCents < 0n) {
    throw new RangeError("Credit package values must be nonnegative and price must be positive.");
  }
  return priceCents + bonusCents;
}
