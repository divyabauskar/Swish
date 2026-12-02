require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { MongoClient } = require("mongodb");
const { STORY_UPLOAD_DIR } = require("../config/storyConfig");
const { createGridFsStoryStorage } = require("../services/storyStorageGridFs");
const { detectMediaSignature } = require("../services/storyStorage");

(async () => {
  if (!process.env.MONGO_URL) throw new Error("MONGO_URL is not set in backend/.env");
  const client = new MongoClient(process.env.MONGO_URL);
  await client.connect();
  const db = client.db("Swish");
  const storage = createGridFsStoryStorage(() => db);

  let names = [];
  try {
    names = await fs.promises.readdir(STORY_UPLOAD_DIR);
  } catch {
    console.log(`No local story folder found at ${STORY_UPLOAD_DIR}. Nothing to migrate.`);
  }

  let uploaded = 0;
  let skipped = 0;
  let failed = 0;
  for (const name of names) {
    const full = path.join(STORY_UPLOAD_DIR, name);
    try {
      if (!(await fs.promises.stat(full)).isFile()) continue;
      try {
        await storage.statMedia(name);
        skipped += 1;
        continue;
      } catch {
        // not in GridFS yet -> upload it
      }
      const buffer = await fs.promises.readFile(full);
      const mimeType = detectMediaSignature(buffer)?.mimeType || null;
      await storage.saveWithKey(name, mimeType, buffer);
      uploaded += 1;
      console.log(`uploaded  ${name}`);
    } catch (err) {
      failed += 1;
      console.error(`failed    ${name}: ${err.message}`);
    }
  }

  console.log(`\nDone. uploaded=${uploaded} already-there=${skipped} failed=${failed}`);
  await client.close();
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
