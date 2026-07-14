const path = require("path");
const fs = require("fs");
const express = require("express");
const cors = require("cors");
const http = require("http");
const multer = require("multer");
const basicAuth = require("express-basic-auth");
const { Server } = require("socket.io");
const db = require("./db");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

/* ---------------------------------------------------------
   ADMIN AUTH
   Protects /admin.html and every /api/admin/* route with a
   single shared username/password. Set these via environment
   variables before deploying - the fallback here is only for
   local testing and prints a loud warning if used.
--------------------------------------------------------- */
const ADMIN_USER = process.env.ADMIN_USER || "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "changeme123";
if (!process.env.ADMIN_PASSWORD) {
  console.warn(
    "\n[WARNING] ADMIN_PASSWORD is not set - using the default 'changeme123'.\n" +
    "Set a real ADMIN_USER / ADMIN_PASSWORD environment variable before deploying.\n"
  );
}
const adminAuth = basicAuth({
  users: { [ADMIN_USER]: ADMIN_PASSWORD },
  challenge: true,
  realm: "Sizzle & Spice Admin"
});

/* ---------------------------------------------------------
   IMAGE UPLOAD
   Menu item photos are saved to /public/uploads and served as
   static files, e.g. /uploads/seekh-kebab-1737300000000.jpg
--------------------------------------------------------- */
const UPLOAD_DIR = path.join(__dirname, "public", "uploads");
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const slug = (req.body.name || "item")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");
    const ext = path.extname(file.originalname) || ".jpg";
    cb(null, `${slug}-${Date.now()}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.mimetype)) return cb(new Error("Only JPEG, PNG, or WEBP images are allowed."));
    cb(null, true);
  }
});

// Serves the admin panel itself - gated behind the same basic auth as the API below.
app.get("/admin", adminAuth, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});
app.get("/admin.html", adminAuth, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

// Bare root - a small landing page so localhost:3000 isn't a dead end.
// Links to the kitchen dashboard and a couple of sample table links for quick testing.
app.get("/", (req, res) => {
  const tables = db.prepare("SELECT table_number, qr_token FROM restaurant_tables ORDER BY table_number LIMIT 5").all();
  const links = tables
    .map((t) => `<li><a href="/order?t=${t.qr_token}">Table ${t.table_number}</a> (or test with <a href="/order?table=${t.table_number}">/order?table=${t.table_number}</a>)</li>`)
    .join("");
  res.send(`
    <html><body style="font-family:sans-serif;padding:40px;max-width:600px;margin:0 auto;">
      <h2>Sizzle &amp; Spice — dev index</h2>
      <p><a href="/kitchen.html">Open kitchen dashboard</a></p>
      <p><a href="/admin">Open admin panel</a> (menu item management, login required)</p>
      <p>Sample table links (first 5 of ${db.prepare("SELECT COUNT(*) c FROM restaurant_tables").get().c}):</p>
      <ul>${links}</ul>
      <p style="color:#888;font-size:13px;">This page is dev-only scaffolding, not part of the customer flow.</p>
    </body></html>
  `);
});

// The QR code points here: /order?t=<token>. Serves the customer SPA;
// the page itself resolves the token to a table number via /api/tables/:token.
app.get("/order", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "order.html"));
});

/* ---------------------------------------------------------
   GET /api/menu
   Returns categories, each with its available menu items.
--------------------------------------------------------- */
app.get("/api/menu", (req, res) => {
  const categories = db.prepare("SELECT * FROM categories ORDER BY sort_order").all();
  const items = db.prepare("SELECT * FROM menu_items WHERE is_available = 1 ORDER BY sort_order").all();

  const result = categories.map((cat) => ({
    id: cat.id,
    name: cat.name,
    items: items
      .filter((it) => it.category_id === cat.id)
      .map((it) => ({
        id: it.id,
        name: it.name,
        nameUrdu: it.name_urdu,
        description: it.description,
        price: it.price,
        hasHalfPortion: !!it.has_half_portion,
        isSpicy: !!it.is_spicy,
        imagePath: it.image_path
      }))
  }));

  res.json(result);
});

/* ---------------------------------------------------------
   GET /api/tables/:token
   Resolves a scanned QR token to a table number.
   This is what /order?t=<token> looks up on page load.
--------------------------------------------------------- */
app.get("/api/tables/:token", (req, res) => {
  const table = db.prepare("SELECT table_number FROM restaurant_tables WHERE qr_token = ?").get(req.params.token);
  if (!table) return res.status(404).json({ error: "Unknown table QR code." });
  res.json({ tableNumber: table.table_number });
});

/* ---------------------------------------------------------
   POST /api/orders
   Body: { tableNumber, items: [{ menuItemId, qty, portion, spiceLevel, note }] }
   Creates an order and broadcasts it to the kitchen dashboard.
--------------------------------------------------------- */
app.post("/api/orders", (req, res) => {
  const { tableNumber, items } = req.body;

  if (!tableNumber || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: "tableNumber and at least one item are required." });
  }

  const getItem = db.prepare("SELECT * FROM menu_items WHERE id = ?");
  const now = Date.now();

  const createOrder = db.transaction(() => {
    const orderResult = db
      .prepare("INSERT INTO orders (table_number, status, created_at, updated_at) VALUES (?, 'new', ?, ?)")
      .run(tableNumber, now, now);
    const orderId = orderResult.lastInsertRowid;

    const insertLine = db.prepare(`
      INSERT INTO order_items (order_id, menu_item_id, name_snapshot, qty, portion, spice_level, note, unit_price)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const line of items) {
      const menuItem = getItem.get(line.menuItemId);
      if (!menuItem) throw new Error(`Menu item ${line.menuItemId} not found`);

      const unitPrice = line.portion === "Half" && menuItem.has_half_portion
        ? Math.round(menuItem.price * 0.6)
        : menuItem.price;

      insertLine.run(
        orderId,
        menuItem.id,
        menuItem.name,
        line.qty || 1,
        line.portion || null,
        line.spiceLevel || null,
        line.note || null,
        unitPrice
      );
    }

    return orderId;
  });

  let orderId;
  try {
    orderId = createOrder();
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const fullOrder = getFullOrder(orderId);
  io.emit("order:new", fullOrder);
  res.status(201).json(fullOrder);
});

/* ---------------------------------------------------------
   GET /api/orders?active=true
   Lists orders. active=true excludes served orders (for the kitchen board).
--------------------------------------------------------- */
app.get("/api/orders", (req, res) => {
  const { active } = req.query;
  let orderRows;
  if (active === "true") {
    orderRows = db.prepare("SELECT * FROM orders WHERE status != 'served' ORDER BY created_at ASC").all();
  } else {
    orderRows = db.prepare("SELECT * FROM orders ORDER BY created_at DESC").all();
  }
  res.json(orderRows.map((o) => getFullOrder(o.id)));
});

/* ---------------------------------------------------------
   GET /api/orders/:id
   Single order - used by the customer view to poll/track status.
--------------------------------------------------------- */
app.get("/api/orders/:id", (req, res) => {
  const order = getFullOrder(req.params.id);
  if (!order) return res.status(404).json({ error: "Order not found." });
  res.json(order);
});

/* ---------------------------------------------------------
   PATCH /api/orders/:id/status
   Body: { status: 'new' | 'preparing' | 'ready' | 'served' }
--------------------------------------------------------- */
app.patch("/api/orders/:id/status", (req, res) => {
  const { status } = req.body;
  const allowed = ["new", "preparing", "ready", "served"];
  if (!allowed.includes(status)) {
    return res.status(400).json({ error: `status must be one of ${allowed.join(", ")}` });
  }

  const result = db
    .prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?")
    .run(status, Date.now(), req.params.id);

  if (result.changes === 0) return res.status(404).json({ error: "Order not found." });

  const fullOrder = getFullOrder(req.params.id);
  io.emit("order:update", fullOrder);
  res.json(fullOrder);
});

/* ===========================================================
   ADMIN API - all routes below require basic auth
=========================================================== */

/* GET /api/admin/categories - for the "which category" dropdown */
app.get("/api/admin/categories", adminAuth, (req, res) => {
  res.json(db.prepare("SELECT * FROM categories ORDER BY sort_order").all());
});

/* POST /api/admin/categories - add a new category, e.g. "Appetizers" */
app.post("/api/admin/categories", adminAuth, (req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: "Category name is required." });
  const maxSort = db.prepare("SELECT MAX(sort_order) AS m FROM categories").get().m || 0;
  const result = db.prepare("INSERT INTO categories (name, sort_order) VALUES (?, ?)").run(name.trim(), maxSort + 1);
  res.status(201).json({ id: result.lastInsertRowid, name: name.trim(), sort_order: maxSort + 1 });
});

/* GET /api/admin/menu-items - every item, including unavailable ones, for the admin table */
app.get("/api/admin/menu-items", adminAuth, (req, res) => {
  const items = db.prepare(`
    SELECT mi.*, c.name AS category_name
    FROM menu_items mi
    JOIN categories c ON c.id = mi.category_id
    ORDER BY c.sort_order, mi.sort_order
  `).all();
  res.json(items.map(formatAdminItem));
});

/* POST /api/admin/menu-items - create a new item, with optional image upload (multipart/form-data, field name "image") */
app.post("/api/admin/menu-items", adminAuth, upload.single("image"), (req, res) => {
  const { categoryId, name, nameUrdu, description, price, hasHalfPortion, isSpicy } = req.body;

  if (!categoryId || !name || !price) {
    return res.status(400).json({ error: "categoryId, name, and price are required." });
  }
  const category = db.prepare("SELECT id FROM categories WHERE id = ?").get(categoryId);
  if (!category) return res.status(400).json({ error: "Unknown categoryId." });

  const maxSort = db.prepare("SELECT MAX(sort_order) AS m FROM menu_items WHERE category_id = ?").get(categoryId).m || 0;
  const imagePath = req.file ? `/uploads/${req.file.filename}` : null;

  const result = db.prepare(`
    INSERT INTO menu_items (category_id, name, name_urdu, description, price, has_half_portion, is_spicy, is_available, sort_order, image_path)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    categoryId,
    name.trim(),
    nameUrdu || null,
    description || null,
    Math.round(Number(price)),
    hasHalfPortion === "true" || hasHalfPortion === true ? 1 : 0,
    isSpicy === "true" || isSpicy === true ? 1 : 0,
    maxSort + 1,
    imagePath
  );

  const created = db.prepare("SELECT mi.*, c.name AS category_name FROM menu_items mi JOIN categories c ON c.id = mi.category_id WHERE mi.id = ?").get(result.lastInsertRowid);
  res.status(201).json(formatAdminItem(created));
});

/* PUT /api/admin/menu-items/:id - update fields and/or replace the image */
app.put("/api/admin/menu-items/:id", adminAuth, upload.single("image"), (req, res) => {
  const existing = db.prepare("SELECT * FROM menu_items WHERE id = ?").get(req.params.id);
  if (!existing) return res.status(404).json({ error: "Menu item not found." });

  const { categoryId, name, nameUrdu, description, price, hasHalfPortion, isSpicy, isAvailable, removeImage } = req.body;

  let imagePath = existing.image_path;
  if (req.file) {
    deleteImageFile(existing.image_path); // replace: remove the old file
    imagePath = `/uploads/${req.file.filename}`;
  } else if (removeImage === "true" || removeImage === true) {
    deleteImageFile(existing.image_path);
    imagePath = null;
  }

  db.prepare(`
    UPDATE menu_items SET
      category_id = ?, name = ?, name_urdu = ?, description = ?, price = ?,
      has_half_portion = ?, is_spicy = ?, is_available = ?, image_path = ?
    WHERE id = ?
  `).run(
    categoryId || existing.category_id,
    name !== undefined ? name.trim() : existing.name,
    nameUrdu !== undefined ? nameUrdu : existing.name_urdu,
    description !== undefined ? description : existing.description,
    price !== undefined ? Math.round(Number(price)) : existing.price,
    hasHalfPortion !== undefined ? (hasHalfPortion === "true" || hasHalfPortion === true ? 1 : 0) : existing.has_half_portion,
    isSpicy !== undefined ? (isSpicy === "true" || isSpicy === true ? 1 : 0) : existing.is_spicy,
    isAvailable !== undefined ? (isAvailable === "true" || isAvailable === true ? 1 : 0) : existing.is_available,
    imagePath,
    req.params.id
  );

  const updated = db.prepare("SELECT mi.*, c.name AS category_name FROM menu_items mi JOIN categories c ON c.id = mi.category_id WHERE mi.id = ?").get(req.params.id);
  res.json(formatAdminItem(updated));
});

/* PATCH /api/admin/menu-items/:id/availability - quick 86/un-86 toggle without a full edit form */
app.patch("/api/admin/menu-items/:id/availability", adminAuth, (req, res) => {
  const { isAvailable } = req.body;
  const result = db.prepare("UPDATE menu_items SET is_available = ? WHERE id = ?").run(isAvailable ? 1 : 0, req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: "Menu item not found." });
  res.json({ id: Number(req.params.id), isAvailable: !!isAvailable });
});

/* DELETE /api/admin/menu-items/:id
   Blocks hard deletion if the item appears in past orders (would corrupt order history) -
   suggests marking it unavailable instead. Otherwise deletes the row and its image file. */
app.delete("/api/admin/menu-items/:id", adminAuth, (req, res) => {
  const existing = db.prepare("SELECT * FROM menu_items WHERE id = ?").get(req.params.id);
  if (!existing) return res.status(404).json({ error: "Menu item not found." });

  const usedInOrders = db.prepare("SELECT COUNT(*) AS c FROM order_items WHERE menu_item_id = ?").get(req.params.id).c;
  if (usedInOrders > 0) {
    return res.status(409).json({
      error: `This item appears in ${usedInOrders} past order(s) and can't be deleted without losing order history. Mark it unavailable instead.`
    });
  }

  db.prepare("DELETE FROM menu_items WHERE id = ?").run(req.params.id);
  deleteImageFile(existing.image_path);
  res.json({ deleted: true });
});

function deleteImageFile(imagePath) {
  if (!imagePath) return;
  const fullPath = path.join(__dirname, "public", imagePath);
  fs.unlink(fullPath, (err) => {
    if (err && err.code !== "ENOENT") console.error("Failed to delete image file:", err.message);
  });
}

function formatAdminItem(it) {
  return {
    id: it.id,
    categoryId: it.category_id,
    categoryName: it.category_name,
    name: it.name,
    nameUrdu: it.name_urdu,
    description: it.description,
    price: it.price,
    hasHalfPortion: !!it.has_half_portion,
    isSpicy: !!it.is_spicy,
    isAvailable: !!it.is_available,
    imagePath: it.image_path
  };
}

/* ---------------------------------------------------------
   Helper: assemble an order with its line items into one object
--------------------------------------------------------- */
function getFullOrder(orderId) {
  const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
  if (!order) return null;
  const lines = db.prepare("SELECT * FROM order_items WHERE order_id = ?").all(orderId);
  return {
    id: order.id,
    tableNumber: order.table_number,
    status: order.status,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
    items: lines.map((l) => ({
      menuItemId: l.menu_item_id,
      name: l.name_snapshot,
      qty: l.qty,
      portion: l.portion,
      spiceLevel: l.spice_level,
      note: l.note,
      unitPrice: l.unit_price
    }))
  };
}

io.on("connection", (socket) => {
  console.log("Client connected:", socket.id);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`QR ordering server running at http://localhost:${PORT}`);
  console.log(`Customer view:  http://localhost:${PORT}/order?t=<qr_token>`);
  console.log(`Kitchen view:   http://localhost:${PORT}/kitchen.html`);
});
