# Sizzle & Spice — QR Table Ordering

A working QR-code table ordering system: customers scan a code at their table,
browse the menu, place an order, and the kitchen sees it live on a dashboard.

## Stack
- **Backend**: Node.js + Express
- **Database**: SQLite (via `better-sqlite3`) — a single file, no separate DB server to install
- **Real-time**: Socket.io (kitchen dashboard updates instantly, no polling)
- **QR codes**: generated as real PNG files with the `qrcode` package

## 1. Install

```bash
npm install
```

## 2. Seed the database (menu items + 24 tables)

```bash
npm run seed
```

This creates `db/restaurant.db` with the BBQ/Karahi/Biryani/Drinks/Desserts menu
and 24 tables, each with its own random QR token. Running it again is safe — it
skips reseeding if data already exists. To start fresh, delete `db/restaurant.db`
(and the `-shm`/`-wal` files next to it) and reseed.

## 3. Generate QR codes

```bash
npm run generate-qr
```

Writes one PNG per table into `/qrcodes`, each encoding a URL like:
`http://localhost:3000/order?t=<random_token>`

Print these and stick one on each table. Before printing for real use, set the
`BASE_URL` environment variable to wherever you deploy this (see step 6):

```bash
BASE_URL=https://order.yourrestaurant.com npm run generate-qr
```

## 4. Admin panel (manage menu items)

Before running the server, set an admin username/password as environment
variables — otherwise it falls back to `admin` / `changeme123`, which is fine
for local testing but **must** be changed before deploying anywhere public:

```bash
export ADMIN_USER=youradminname
export ADMIN_PASSWORD=a-real-password
```

Once the server is running, open **http://localhost:3000/admin** and log in
with those credentials (a browser login prompt, not a form). From there you can:

- **Add items** — name, Urdu name, description, price, half-portion/spice-level
  toggles, and an optional photo (JPEG/PNG/WEBP, up to 5MB)
- **Edit items** — change any field, replace or remove the photo
- **Toggle availability** — instantly hide/show an item on the customer menu
  without deleting it (the standard way to "86" a dish that's run out)
- **Delete items** — blocked with a clear error if the item appears in past
  orders, so you can't accidentally corrupt order history; use the
  availability toggle instead for items you might bring back
- **Add categories** — e.g. "Appetizers" or "Specials"

Uploaded photos are saved to `public/uploads/` and automatically shown on the
customer menu next to that item.

## 5. Run the server

```bash
npm start
```

Then open:
- **Kitchen dashboard**: http://localhost:3000/kitchen.html — put this on a tablet or PC in the kitchen
- **Customer view**: use one of the generated QR codes, or open `http://localhost:3000/order?table=7` directly for testing (bypasses the QR token, table 7 for example)

## 6. How it fits together

```
Customer's phone (order.html)
   │  scans QR -> GET /api/tables/:token -> resolves table number
   │  GET /api/menu -> shows categories/items
   │  POST /api/orders -> places order
   ▼
Express server (server.js) ── SQLite (db/restaurant.db)
   │
   │  io.emit("order:new" / "order:update")
   ▼
Kitchen dashboard (kitchen.html) — updates instantly via Socket.io, no refresh needed
```

Database tables: `categories`, `menu_items`, `restaurant_tables`, `orders`, `order_items`.
See `db/schema.sql` for the full structure — it's intentionally normalized (not
a JSON blob) so you can later build reporting, "most ordered dish," etc. directly
with SQL.

## 7. Moving to production

This runs great locally for testing. Before opening it to real customers on
real WiFi:

1. **Swap SQLite for Postgres** once you expect concurrent writes from many
   tables at once. `better-sqlite3` handles this scale fine for one restaurant,
   but Postgres is the safer default for production. The `db/schema.sql` file
   translates almost directly — the SQL is nearly identical.
2. **Deploy the server** somewhere it's reachable from the restaurant's WiFi/internet
   (Render, Railway, Fly.io, or a small VPS are common cheap options).
3. **Set `BASE_URL`** to your real domain before generating the final QR codes.
4. **Add authentication** to the kitchen dashboard — right now anyone with the
   URL can see and update orders. A simple password gate or staff login is enough
   to start.
5. **Add a thermal printer fallback** if your kitchen staff want a paper ticket
   as well as the screen (ESC/POS libraries like `node-thermal-printer` integrate
   cleanly with the `order:new` event already firing in `server.js`).
6. **Payments**: this build assumes pay-at-table (cash or card on delivery),
   which matches how most restaurants in Pakistan operate. If you want online
   payment, JazzCash/EasyPaisa have merchant APIs you'd add as an extra step
   before `POST /api/orders`, or as a "mark as paid" action in the kitchen/waiter view.

## 8. Useful things to customize next

- **Waiter call button**: add a `POST /api/tables/:token/call-waiter` endpoint
  and a matching Socket.io event, for customers who'd rather not self-order.
- **Order history / analytics**: since `order_items` is normalized, a query like
  "top 5 dishes this week" is a simple `GROUP BY menu_item_id` — no extra
  tooling needed.
