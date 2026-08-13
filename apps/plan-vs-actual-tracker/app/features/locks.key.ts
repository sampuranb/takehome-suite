import { createHash } from "node:crypto";

export function monthGuardKey(authUserId: string, databaseMonth: string): bigint {
  const material = `plan-vs-actual/month/v1\0${Buffer.byteLength(authUserId)}\0${authUserId}\0${databaseMonth}`;
  return createHash("sha256").update(material).digest().readBigInt64BE(0);
}
