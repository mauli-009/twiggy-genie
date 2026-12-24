import crypto from "node:crypto";
import { Router } from "express";
import { EvalTokenRequestSchema, getCityCenter, normalizeAllergen } from "@twiggy/shared";
import { hashPassword, signToken, toPublicProfile } from "../auth/jwt.js";
import { getDb } from "../db/index.js";

export const evalRouter = Router();

/**
 * REQUIRED CONTRACT:
 * POST /api/eval/token with JSON profile:
 *   {"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500}
 * Creates a fresh isolated user with that profile and returns {"token": "...", "user": {...}}
 * usable immediately as the MCP Bearer token on /mcp and REST APIs.
 */
evalRouter.post("/token", async (req, res) => {
  const parsed = EvalTokenRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: { code: "VALIDATION_ERROR", message: parsed.error.message },
    });
    return;
  }

  const { diet, allergens, city, budget, default_budget, address, name } = parsed.data;
  const center = getCityCenter(city);
  const uid = `eval_${crypto.randomBytes(8).toString("hex")}`;

  const created = await getDb().createUser({
    id: uid,
    email: `${uid}@eval.twiggy.local`,
    password_hash: hashPassword(crypto.randomBytes(16).toString("hex")),
    name: name ?? `Eval User (${diet})`,
    city,
    address: address ?? center.address,
    lat: center.lat,
    lng: center.lng,
    diet,
    allergens: [...new Set(allergens.map(normalizeAllergen))],
    budget: budget ?? default_budget ?? 500,
    is_eval: true,
    created_at: new Date().toISOString(),
  });

  const user = toPublicProfile(created);
  const token = signToken(user);

  res.status(201).json({
    token,
    user,
    mcp_endpoint: "/mcp",
  });
});
