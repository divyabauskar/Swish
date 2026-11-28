require("dotenv").config();
const nodemailer = require("nodemailer");

async function sendSmtpTest() {
  const required = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM"];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length) throw new Error(`Missing SMTP settings: ${missing.join(", ")}`);
  if (process.env.SMTP_HOST !== "smtp.ethereal.email") {
    throw new Error("This preview script is restricted to Ethereal SMTP to avoid sending test messages to real inboxes.");
  }

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT),
    secure: process.env.SMTP_SECURE === "true",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });

  const info = await transporter.sendMail({
    from: process.env.SMTP_FROM,
    to: process.env.SMTP_TEST_TO || "preview@example.com",
    subject: "Swish SMTP setup test",
    text: "This is a test message from Swish. Verification messages will be visible in this Ethereal account's message preview.",
  });

  const previewUrl = nodemailer.getTestMessageUrl(info);
  if (!previewUrl) throw new Error("Ethereal accepted the message but did not provide a preview link.");
  console.log("SMTP test message sent. Open this Ethereal preview URL:");
  console.log(previewUrl);
}

sendSmtpTest().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
