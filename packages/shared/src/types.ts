export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";
export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export const ORDER_LIFECYCLE: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
] as const;

export type City = (typeof CITIES)[number];

export const ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
] as const;

export type Allergen = (typeof ALLERGENS)[number];

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number;
  is_eval?: boolean;
  created_at: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface SanitizedRestaurant extends Restaurant {
  data_sanitized: boolean;
  injection_flagged: boolean;
  untrusted_note: string;
  distance_km?: number;
  delivery_eta_minutes?: number;
  min_prep_minutes?: number;
  avg_price?: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface DishWithSafety extends Dish {
  restaurant_name: string;
  restaurant_is_open: boolean;
  delivery_eta_minutes: number;
  safe_for_user: boolean;
  blocked_reasons: string[];
}

export interface CartItem {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
  added_by?: string;
}

export interface Cart {
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number | null;
  updated_at: string;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  ttl_seconds: number;
  user_id: string;
  delivery_address: string;
  restaurant_id: string;
  restaurant_name: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  requires_high_value_confirmation: boolean;
  high_value_threshold: number;
  over_user_budget: boolean;
  user_budget: number;
  guardrail_summary: {
    diet_checked: Diet;
    allergens_checked: string[];
    all_items_safe: boolean;
    restaurant_open: boolean;
  };
  message: string;
}

export interface OrderEvent {
  status: OrderStatus;
  timestamp: string;
  note: string;
}

export interface Order {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  delivery_address: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  status: OrderStatus;
  history: OrderEvent[];
  confirmation_id: string;
  group_code?: string;
  created_at: string;
  updated_at: string;
}

export interface GroupOrderRoom {
  code: string;
  host_user_id: string;
  host_name: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  city: string;
  diet_policy: Diet;
  allergen_policy: string[];
  members: { user_id: string; name: string; joined_at: string }[];
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  status: "OPEN" | "LOCKED" | "ORDERED";
  order_id?: string;
  created_at: string;
  updated_at: string;
}

export interface ToolTrace {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  result_summary: string;
  duration_ms: number;
  ok: boolean;
  error_code?: string;
  via: "mcp";
}

export type GuardrailCode =
  | "ALLERGEN_VIOLATION"
  | "DIET_VIOLATION"
  | "RESTAURANT_CLOSED"
  | "CONFIRMATION_REQUIRED"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CART_CHANGED"
  | "HIGH_VALUE_RECONFIRM_REQUIRED"
  | "MULTI_RESTAURANT_CONFLICT"
  | "EMPTY_CART"
  | "CANNOT_CANCEL"
  | "NOT_FOUND"
  | "UNAUTHORIZED"
  | "INJECTION_BLOCKED"
  | "VALIDATION_ERROR";

export interface DomainErrorShape {
  code: GuardrailCode;
  message: string;
  details?: Record<string, unknown>;
  alternatives?: Array<{
    id: string;
    name: string;
    restaurant_id: string;
    restaurant_name: string;
    price: number;
    veg_type: VegType;
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[];
    rating: number;
  }>;
}
