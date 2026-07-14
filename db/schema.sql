-- Categories (BBQ, Karahi, Biryani, Drinks, Desserts)
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- Menu items
CREATE TABLE IF NOT EXISTS menu_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  name TEXT NOT NULL,
  name_urdu TEXT,
  description TEXT,
  price INTEGER NOT NULL,          -- price in Rs for "full" portion
  has_half_portion INTEGER NOT NULL DEFAULT 0,  -- 0/1 boolean
  is_spicy INTEGER NOT NULL DEFAULT 0,           -- 0/1 boolean, controls whether spice level is asked
  is_available INTEGER NOT NULL DEFAULT 1,       -- restaurant can 86 an item without deleting it
  sort_order INTEGER NOT NULL DEFAULT 0,
  image_path TEXT                                 -- e.g. /uploads/seekh-kebab-172930.jpg, NULL if no photo yet
);

-- Physical tables in the restaurant, each with its own QR token
CREATE TABLE IF NOT EXISTS restaurant_tables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_number INTEGER NOT NULL UNIQUE,
  qr_token TEXT NOT NULL UNIQUE   -- random token embedded in the QR code URL, harder to guess/spoof than a raw number
);

-- Orders
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',  -- new -> preparing -> ready -> served
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Line items within an order
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  menu_item_id INTEGER NOT NULL REFERENCES menu_items(id),
  name_snapshot TEXT NOT NULL,   -- name at time of order, so later menu edits don't rewrite history
  qty INTEGER NOT NULL DEFAULT 1,
  portion TEXT,                  -- 'Half' | 'Full' | NULL
  spice_level TEXT,               -- 'Mild' | 'Medium' | 'Hot' | NULL
  note TEXT,
  unit_price INTEGER NOT NULL
);
