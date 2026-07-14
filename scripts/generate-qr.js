const fs = require("fs");
const path = require("path");
const QRCode = require("qrcode");
const db = require("../db");

// Change this to your real domain when you deploy, e.g. https://order.sizzleandspice.pk
const BASE_URL = process.env.BASE_URL || "http://localhost:3000";

const OUT_DIR = path.join(__dirname, "..", "qrcodes");
if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR);

async function generateAll() {
  const tables = db.prepare("SELECT * FROM restaurant_tables ORDER BY table_number").all();

  for (const t of tables) {
    const url = `${BASE_URL}/order?t=${t.qr_token}`;
    const filePath = path.join(OUT_DIR, `table-${t.table_number}.png`);
    await QRCode.toFile(filePath, url, { width: 500, margin: 2 });
    console.log(`Table ${t.table_number} -> ${url}`);
  }

  console.log(`\nDone. ${tables.length} QR codes written to ${OUT_DIR}`);
}

generateAll();
