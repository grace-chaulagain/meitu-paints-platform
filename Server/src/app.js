import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import morgan from "morgan";
import fs from "fs";
import path from "path";

import routes from "./routes/index.js";
import { corsOptions } from "./config/cors.js";
import {
  CLIENT_DIST_DIR,
  IS_PRODUCTION,
  NODE_ENV,
  READ_ONLY_DB_INSPECTION,
  SERVE_CLIENT,
  TRUST_PROXY,
} from "./config/env.js";
import { errorMiddleware } from "./middlewares/error.middleware.js";
import { publicReadRateLimit } from "./middlewares/rateLimit.middleware.js";
import "./models/FactorySettings.model.js";
import "./models/AdminNotificationSettings.model.js";
import "./models/Notification.model.js";
import "./models/StockAdjustmentLog.model.js";
import "./models/Coupon.model.js";
import "./models/CouponRedemptionHistory.model.js";
import "./models/CouponRedemptionAttemptLog.model.js";
import "./models/CouponRewardSettings.model.js";

const app = express();
const clientIndexPath = path.join(CLIENT_DIST_DIR, "index.html");
const clientBuildExists = fs.existsSync(clientIndexPath);
const shouldServeClient = IS_PRODUCTION && SERVE_CLIENT && clientBuildExists;

if (TRUST_PROXY) {
  app.set("trust proxy", 1);
}

// Security + logging
app.use(
  helmet({
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        // 'wasm-unsafe-eval' lets @react-pdf/renderer compile its WebAssembly
        // layout engine (yoga) - without it every browser-built PDF (Proforma
        // Invoice, order summary, coupon print) fails. It permits WebAssembly
        // compilation only, not eval() or inline script.
        scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:", "https://res.cloudinary.com"],
        fontSrc: ["'self'", "data:"],
        connectSrc: [
          "'self'",
          "https://script.google.com",
          "https://script.googleusercontent.com",
          // The admin's painter ID card download fetches the PDF from the
          // signed link painter.service.js:getPainterIdCardDownloadUrl mints.
          // That card is an "authenticated" asset, which Cloudinary only
          // serves from api.cloudinary.com - not the res.cloudinary.com CDN
          // img-src allows - so without this the download is refused.
          "https://api.cloudinary.com",
        ],
        frameAncestors: ["'self'"],
        formAction: ["'self'"],
      },
    },
  }),
);
app.use(morgan(IS_PRODUCTION ? "combined" : "dev"));

// CORS + parsers
app.use(cors(corsOptions()));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(cookieParser());

const READ_ONLY_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const READ_ONLY_AUTH_MUTATIONS = new Set([
  "/api/auth/login",
  "/api/auth/refresh",
]);

if (READ_ONLY_DB_INSPECTION) {
  app.use((req, res, next) => {
    const method = String(req.method || "").toUpperCase();
    if (READ_ONLY_METHODS.has(method)) return next();
    if (READ_ONLY_AUTH_MUTATIONS.has(req.path)) return next();

    return res.status(403).json({
      ok: false,
      error: "This local production inspection server is read-only.",
      code: "READ_ONLY_DB_INSPECTION",
    });
  });
}

// Routes
app.get("/api/health", publicReadRateLimit, (req, res) => {
  res.status(200).json({
    ok: true,
    service: "meitu-api",
    env: NODE_ENV,
    readOnlyInspection: READ_ONLY_DB_INSPECTION,
    uptimeSeconds: Math.round(process.uptime()),
  });
});

app.use("/api", routes);

if (IS_PRODUCTION && SERVE_CLIENT && !clientBuildExists) {
  console.error(
    `[server] SERVE_CLIENT is enabled but frontend build was not found at ${CLIENT_DIST_DIR}. API routes will still start; run the frontend build before serving the website.`,
  );
}

if (shouldServeClient) {
  app.use(
    express.static(CLIENT_DIST_DIR, {
      index: false,
      maxAge: IS_PRODUCTION ? "1y" : 0,
      immutable: IS_PRODUCTION,
    }),
  );

  app.get(/^(?!\/api).*/, (req, res, next) => {
    if (req.method !== "GET") return next();
    if (!req.accepts("html")) return next();
    if (path.extname(req.path)) return next();
    return res.sendFile(clientIndexPath);
  });
} else {
  app.get("/", (req, res) => {
    res.status(200).json({
      ok: true,
      service: "meitu-api",
      env: NODE_ENV,
      client:
        IS_PRODUCTION && SERVE_CLIENT
          ? "missing-build-output"
          : "not-served-by-backend",
    });
  });
}

// Error handler (must be last)
app.use(errorMiddleware);

export default app;
