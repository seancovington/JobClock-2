import { writeFileSync } from "node:fs";

const required = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "ADMIN_PASSCODE"];
const missing = required.filter((name) => !process.env[name]);

if (missing.length) {
  throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
}

const config = `export const SUPABASE_URL = ${JSON.stringify(process.env.SUPABASE_URL)};
export const SUPABASE_ANON_KEY = ${JSON.stringify(process.env.SUPABASE_ANON_KEY)};
export const ADMIN_PASSCODE = ${JSON.stringify(process.env.ADMIN_PASSCODE)};
`;

writeFileSync("src/config.js", config);
