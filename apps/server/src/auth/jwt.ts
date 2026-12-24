import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import type { Request, Response, NextFunction } from "express";
import type { UserProfile } from "@twiggy/shared";
import { config } from "../config.js";
import { getDb, type StoredUser } from "../db/index.js";

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, key] = storedHash.split(":");
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(key, "hex");
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function toPublicProfile(user: StoredUser): UserProfile {
  const { password_hash: _ignored, ...pub } = user;
  return pub;
}

export interface TokenPayload {
  sub: string;
  email: string;
  diet: string;
  is_eval?: boolean;
}

export function signToken(user: Pick<UserProfile, "id" | "email" | "diet" | "is_eval">): string {
  const payload: TokenPayload = {
    sub: user.id,
    email: user.email,
    diet: user.diet,
    is_eval: user.is_eval,
  };
  return jwt.sign(payload, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn as jwt.SignOptions["expiresIn"],
  });
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    return jwt.verify(token, config.jwtSecret) as TokenPayload;
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.toLowerCase().startsWith("bearer ")) {
    return header.slice(7).trim();
  }
  // Support SSE EventSource query param ?token=... strictly for GET stream endpoints
  if (typeof req.query.token === "string" && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return null;
}

declare global {
  namespace Express {
    interface Request {
      user?: UserProfile;
      bearerToken?: string;
    }
  }
}

export async function authenticateToken(token: string | null): Promise<UserProfile | null> {
  if (!token) return null;
  const payload = verifyToken(token);
  if (!payload?.sub) return null;
  const user = await getDb().getUserById(payload.sub);
  if (!user) return null;
  return toPublicProfile(user);
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = extractBearerToken(req);
  const user = await authenticateToken(token);
  if (!user || !token) {
    res.status(401).json({
      error: {
        code: "UNAUTHORIZED",
        message: "Missing or invalid Bearer token. Obtain one via /api/auth/login or POST /api/eval/token.",
      },
    });
    return;
  }
  req.user = user;
  req.bearerToken = token;
  next();
}
