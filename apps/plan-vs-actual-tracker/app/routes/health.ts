import { sql } from "drizzle-orm";
import { db } from "../db.server";

export async function loader() {
  try {
    await db.execute(sql`select 1`);
    return Response.json({ status: "ok", database: "reachable" });
  } catch {
    return Response.json(
      { status: "unavailable", database: "unreachable" },
      { status: 503 },
    );
  }
}
