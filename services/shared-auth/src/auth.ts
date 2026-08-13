import { betterAuth } from "better-auth";
import { Pool } from "pg";
import { config } from "./config.js";

export const database = new Pool({
  connectionString: config.databaseUrl,
});

export const auth = betterAuth({
  appName: "Take-Home Applications",
  baseURL: config.baseUrl,
  secret: config.secret,
  database,
  emailAndPassword: {
    enabled: true,
    disableSignUp: false,
    minPasswordLength: 8,
  },
  trustedOrigins: config.trustedOrigins,
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
  },
});
