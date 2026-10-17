import express from "express";
import cors from "cors";
import apiRouter from "./routes/index.js";
import webhooksRouter from "./routes/webhooks.js";
import ussdRouter from "./routes/ussd.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { startJobs } from "./jobs/index.js";
import { assertPaymentConfig } from "./lib/paymentConfig.js";

// Fail at boot, not on the first real payment.
assertPaymentConfig();
if (process.env.NODE_ENV === "production" && !process.env.USSD_CALLBACK_TOKEN) {
  console.error("[ussd] USSD_CALLBACK_TOKEN not set: the USSD endpoint accepts any caller-supplied phone number");
}

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3001;

app.use(cors({ origin: process.env.CORS_ORIGIN || "http://localhost:5173" }));

// Request logger
app.use((req, _res, next) => {
  console.log(`${new Date().toISOString()} ${req.method} ${req.url}`);
  next();
});

// Webhooks mount BEFORE express.json() — the handlers need the raw bytes for
// HMAC signature verification. The webhook router attaches its own raw parser.
app.use("/api/v1/webhooks", webhooksRouter);

// USSD router handles its own urlencoded body parser — mount outside json().
app.use("/api/v1/ussd", ussdRouter);

app.use(express.json());

app.use("/api/v1", apiRouter);

app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`Bamboo API running on port ${PORT}`);
  startJobs();
});
