require("dotenv").config();
const { MongoClient } = require("mongodb");

async function promoteAdmin() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) throw new Error("Usage: node scripts/promoteAdmin.js verified-campus-email");
  if (!process.env.MONGO_URL) throw new Error("MONGO_URL is required");
  const domains = (process.env.CAMPUS_EMAIL_DOMAINS || "").split(",").map((domain) => domain.trim().toLowerCase().replace(/^@/, "")).filter(Boolean);
  if (!domains.includes(email.split("@").pop())) throw new Error("Admin email must match CAMPUS_EMAIL_DOMAINS");
  const client = new MongoClient(process.env.MONGO_URL);
  try {
    await client.connect();
    const users = client.db("Swish").collection("users");
    const result = await users.updateOne(
      { email, emailVerified: true, accountStatus: { $ne: "suspended" } },
      { $set: { role: "Admin" } }
    );
    if (!result.matchedCount) throw new Error("No verified, active account found for that email");
    console.log(`Promoted ${email} to Admin.`);
  } finally {
    await client.close();
  }
}

promoteAdmin().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
