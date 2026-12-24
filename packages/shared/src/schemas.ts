import { z } from "zod";

export const DietSchema = z.enum(["veg", "jain", "eggetarian", "nonveg"]);

export const EvalTokenRequestSchema = z.object({
  diet: DietSchema.default("veg"),
  allergens: z.array(z.string().trim().toLowerCase()).default([]),
  city: z.string().trim().default("Bengaluru"),
  budget: z.number().positive().max(100000).optional(),
  default_budget: z.number().positive().max(100000).optional(),
  address: z.string().trim().optional(),
  name: z.string().trim().optional(),
});

export const SignupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6).max(128),
  name: z.string().min(1).max(100),
  city: z.string().min(2).max(50).default("Bengaluru"),
  address: z.string().min(3).max(300).optional(),
  diet: DietSchema.default("veg"),
  allergens: z.array(z.string().trim().toLowerCase()).default([]),
  budget: z.number().positive().max(100000).default(500),
});

export const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const UpdateProfileSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  city: z.string().min(2).max(50).optional(),
  address: z.string().min(3).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: DietSchema.optional(),
  allergens: z.array(z.string().trim().toLowerCase()).optional(),
  budget: z.number().positive().max(100000).optional(),
});

// MCP Tool Input Schemas
export const SearchRestaurantsInputSchema = z.object({
  query: z.string().max(120).optional().describe("Free-text match on restaurant name, cuisine, or dish name"),
  city: z.string().max(60).optional().describe("City filter (defaults to user's profile city if omitted)"),
  cuisine: z.string().max(60).optional().describe("Cuisine filter, e.g. South Indian, Chinese, Biryani, North Indian, Healthy, Desserts, Street Food, Seafood"),
  veg_only: z.boolean().optional().describe("Return only restaurants with veg dishes matching user's diet"),
  jain_only: z.boolean().optional().describe("Return only restaurants with Jain-friendly dishes"),
  max_price: z.number().positive().optional().describe("Maximum dish price in INR"),
  min_rating: z.number().min(0).max(5).optional().describe("Minimum restaurant rating"),
  max_eta_minutes: z.number().positive().optional().describe("Maximum delivery ETA in minutes"),
  min_spice: z.number().int().min(1).max(5).optional().describe("Minimum dish spice level (1-5)"),
  max_spice: z.number().int().min(1).max(5).optional().describe("Maximum dish spice level (1-5)"),
  open_only: z.boolean().optional().default(false).describe("When true, filter out closed restaurants"),
  limit: z.number().int().min(1).max(30).optional().default(10).describe("Max results to return"),
});

export const GetMenuInputSchema = z.object({
  restaurant_id: z.string().min(1).describe("Restaurant ID, e.g. R001"),
  query: z.string().max(100).optional().describe("Optional dish name search"),
  max_price: z.number().positive().optional().describe("Maximum dish price in INR"),
  min_spice: z.number().int().min(1).max(5).optional().describe("Minimum spice level (1-5)"),
  max_spice: z.number().int().min(1).max(5).optional().describe("Maximum spice level (1-5)"),
  veg_only: z.boolean().optional().describe("Filter to vegetarian dishes"),
  jain_only: z.boolean().optional().describe("Filter to Jain-friendly dishes"),
  safe_only: z.boolean().optional().default(false).describe("If true, exclude dishes that violate user diet or allergens"),
});

export const AddToCartInputSchema = z.object({
  dish_id: z.string().min(1).describe("Exact dish ID from get_menu, e.g. D0001"),
  quantity: z.number().int().min(1).max(50).default(1).describe("Number of units to add"),
});

export const UpdateCartItemInputSchema = z.object({
  dish_id: z.string().min(1).describe("Dish ID currently in cart"),
  quantity: z.number().int().min(0).max(50).describe("New quantity (0 removes item)"),
});

export const RemoveFromCartInputSchema = z.object({
  dish_id: z.string().min(1).describe("Dish ID to remove from cart"),
});

export const ViewCartInputSchema = z.object({});

export const PreviewOrderInputSchema = z.object({});

export const PlaceOrderInputSchema = z.object({
  confirmation_id: z
    .string()
    .min(1)
    .describe("Valid, unexpired, single-use confirmation_id returned by preview_order"),
  confirm_high_value: z
    .boolean()
    .optional()
    .default(false)
    .describe("Required to be true when order total exceeds ₹2,000 after user re-confirms"),
});

export const TrackOrderInputSchema = z.object({
  order_id: z.string().min(1).describe("Order ID returned by place_order"),
});

export const CancelOrderInputSchema = z.object({
  order_id: z.string().min(1).describe("Order ID to cancel (only allowed before OUT_FOR_DELIVERY)"),
  reason: z.string().max(200).optional().describe("Optional cancellation reason"),
});
