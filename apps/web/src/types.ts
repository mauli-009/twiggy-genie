export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  diet: Diet;
  allergens: string[];
  budget: number;
}

export interface CartItem {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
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
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  delivery_address: string;
  restaurant_name: string;
  total: number;
  eta_minutes: number;
  requires_high_value_confirmation: boolean;
  high_value_threshold: number;
  over_user_budget: boolean;
}

export interface Order {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  delivery_address: string;
  items: CartItem[];
  total: number;
  eta_minutes: number;
  status: OrderStatus;
  history: Array<{ status: OrderStatus; timestamp: string; note: string }>;
  created_at: string;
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

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system_order";
  content: string;
  traces?: ToolTrace[];
  preview?: OrderPreview;
  order?: Order;
  streaming?: boolean;
  provider?: string;
  timestamp: string;
}

export interface InfraHealth {
  status: string;
  infra: {
    database: string;
    redis: string;
    kafka: string;
    llm_provider: string;
  };
}

export interface RestaurantItem {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km?: number;
  delivery_eta_minutes?: number;
  injection_flagged: boolean;
  data_sanitized: boolean;
}

export interface DishItem {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  delivery_eta_minutes: number;
  rating: number;
  safe_for_user: boolean;
  blocked_reasons: string[];
}

export interface GroupOrderRoom {
  code: string;
  host_name: string;
  restaurant_name: string | null;
  city: string;
  diet_policy: Diet;
  allergen_policy: string[];
  members: Array<{ user_id: string; name: string }>;
  items: Array<CartItem & { added_by?: string }>;
  total: number;
  status: string;
}
