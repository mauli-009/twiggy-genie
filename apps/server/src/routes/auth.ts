import crypto from "node:crypto";
import { Router } from "express";
import {
  getCityCenter,
  LoginSchema,
  normalizeAllergen,
  SignupSchema,
  UpdateProfileSchema,
} from "@twiggy/shared";
import {
  hashPassword,
  requireAuth,
  signToken,
  toPublicProfile,
  verifyPassword,
} from "../auth/jwt.js";
import { getDb } from "../db/index.js";

export const authRouter = Router();

authRouter.post("/signup", async (req, res) => {
  const parsed = SignupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { code: "VALIDATION_ERROR", message: parsed.error.message } });
    return;
  }

  const db = getDb();
  const email = parsed.data.email.toLowerCase();
  const existing = await db.getUserByEmail(email);
  if (existing) {
    res.status(409).json({ error: { code: "VALIDATION_ERROR", message: "Email already registered." } });
    return;
  }

  const center = getCityCenter(parsed.data.city);
  const user = await db.createUser({
    id: `usr_${crypto.randomBytes(8).toString("hex")}`,
    email,
    password_hash: hashPassword(parsed.data.password),
    name: parsed.data.name,
    city: parsed.data.city,
    address: parsed.data.address ?? center.address,
    lat: center.lat,
    lng: center.lng,
    diet: parsed.data.diet,
    allergens: [...new Set(parsed.data.allergens.map(normalizeAllergen))],
    budget: parsed.data.budget,
    is_eval: false,
    created_at: new Date().toISOString(),
  });

  const pub = toPublicProfile(user);
  const token = signToken(pub);
  res.status(201).json({ token, user: pub });
});

authRouter.post("/login", async (req, res) => {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { code: "VALIDATION_ERROR", message: parsed.error.message } });
    return;
  }

  const db = getDb();
  const user = await db.getUserByEmail(parsed.data.email.toLowerCase());
  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: { code: "UNAUTHORIZED", message: "Invalid email or password." } });
    return;
  }

  const pub = toPublicProfile(user);
  const token = signToken(pub);
  res.json({ token, user: pub });
});

authRouter.get("/me", requireAuth, (req, res) => {
  res.json({ user: req.user });
});

authRouter.patch("/profile", requireAuth, async (req, res) => {
  const parsed = UpdateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { code: "VALIDATION_ERROR", message: parsed.error.message } });
    return;
  }

  const patch: Record<string, unknown> = { ...parsed.data };
  if (parsed.data.city) {
    const center = getCityCenter(parsed.data.city);
    if (parsed.data.lat === undefined) patch.lat = center.lat;
    if (parsed.data.lng === undefined) patch.lng = center.lng;
  }
  if (parsed.data.allergens) {
    patch.allergens = [...new Set(parsed.data.allergens.map(normalizeAllergen))];
  }

  const updated = await getDb().updateUser(req.user!.id, patch);
  if (!updated) {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "User not found." } });
    return;
  }
  res.json({ user: toPublicProfile(updated) });
});
