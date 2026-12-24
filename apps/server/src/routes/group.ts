import { Router } from "express";
import { requireAuth } from "../auth/jwt.js";
import { getDb } from "../db/index.js";
import { DomainError } from "../services/commerce.js";
import {
  addGroupOrderItem,
  createGroupOrder,
  joinGroupOrder,
} from "../services/groupOrder.js";

export const groupRouter = Router();
groupRouter.use(requireAuth);

groupRouter.post("/", async (req, res) => {
  try {
    const room = await createGroupOrder(req.user!);
    res.status(201).json(room);
  } catch (err) {
    res.status(500).json({ error: { code: "INTERNAL_ERROR", message: String(err) } });
  }
});

groupRouter.get("/:code", async (req, res) => {
  const room = await getDb().getGroupOrder(req.params.code);
  if (!room) {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Group order not found." } });
    return;
  }
  res.json(room);
});

groupRouter.post("/:code/join", async (req, res) => {
  try {
    res.json(await joinGroupOrder(req.params.code, req.user!));
  } catch (err) {
    if (err instanceof DomainError) {
      res.status(err.status).json({ error: err.shape });
      return;
    }
    res.status(500).json({ error: { code: "INTERNAL_ERROR", message: String(err) } });
  }
});

groupRouter.post("/:code/items", async (req, res) => {
  try {
    const { dish_id, quantity } = req.body ?? {};
    res.json(await addGroupOrderItem(req.params.code, req.user!, String(dish_id ?? ""), Number(quantity ?? 1)));
  } catch (err) {
    if (err instanceof DomainError) {
      res.status(err.status).json({ error: err.shape });
      return;
    }
    res.status(500).json({ error: { code: "INTERNAL_ERROR", message: String(err) } });
  }
});
