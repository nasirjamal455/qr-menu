const crypto = require("crypto");
const db = require("./index");

const CATEGORIES = ["BBQ", "Karahi", "Biryani", "Drinks", "Desserts"];

const ITEMS = {
  "BBQ": [
    { name: "Seekh Kebab", nameUrdu: "سیخ کباب", desc: "Minced beef skewers, char-grilled.", price: 650, half: false, spicy: true },
    { name: "Chicken Malai Boti", nameUrdu: "ملائی بوٹی", desc: "Creamy marinated chicken chunks.", price: 750, half: false, spicy: true },
    { name: "Beef Chapli Kebab", nameUrdu: "چپلی کباب", desc: "Peshawari-style spiced patty.", price: 600, half: false, spicy: true }
  ],
  "Karahi": [
    { name: "Chicken Karahi", nameUrdu: "چکن کڑاہی", desc: "Tomato-based karahi, fresh ginger.", price: 1400, half: true, spicy: true },
    { name: "Mutton Karahi", nameUrdu: "مٹن کڑاہی", desc: "Slow-cooked mutton, classic karahi masala.", price: 2200, half: true, spicy: true },
    { name: "Karahi Paneer", nameUrdu: "پنیر کڑاہی", desc: "Cottage cheese in karahi gravy.", price: 1100, half: true, spicy: true }
  ],
  "Biryani": [
    { name: "Chicken Biryani", nameUrdu: "چکن بریانی", desc: "Fragrant basmati, potato, chicken.", price: 450, half: true, spicy: true },
    { name: "Mutton Biryani", nameUrdu: "مٹن بریانی", desc: "Slow-layered mutton biryani.", price: 650, half: true, spicy: true }
  ],
  "Drinks": [
    { name: "Fresh Lime Soda", nameUrdu: "لیموں سوڈا", desc: "Sweet, salted, or plain.", price: 200, half: false, spicy: false },
    { name: "Lassi", nameUrdu: "لسی", desc: "Sweet yogurt drink.", price: 250, half: false, spicy: false },
    { name: "Soft Drink", nameUrdu: "سافٹ ڈرنک", desc: "Assorted cans.", price: 150, half: false, spicy: false }
  ],
  "Desserts": [
    { name: "Gulab Jamun", nameUrdu: "گلاب جامن", desc: "Two pieces, warm syrup.", price: 220, half: false, spicy: false },
    { name: "Kheer", nameUrdu: "کھیر", desc: "Rice pudding, pistachio.", price: 250, half: false, spicy: false }
  ]
};

const TABLE_COUNT = 24;

function seed() {
  const existing = db.prepare("SELECT COUNT(*) AS c FROM categories").get();
  if (existing.c > 0) {
    console.log("Database already seeded - skipping. Delete db/restaurant.db to reseed.");
    return;
  }

  const insertCategory = db.prepare("INSERT INTO categories (name, sort_order) VALUES (?, ?)");
  const insertItem = db.prepare(`
    INSERT INTO menu_items (category_id, name, name_urdu, description, price, has_half_portion, is_spicy, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertTable = db.prepare("INSERT INTO restaurant_tables (table_number, qr_token) VALUES (?, ?)");

  const seedAll = db.transaction(() => {
    CATEGORIES.forEach((catName, catIndex) => {
      const catId = insertCategory.run(catName, catIndex).lastInsertRowid;
      ITEMS[catName].forEach((item, itemIndex) => {
        insertItem.run(
          catId,
          item.name,
          item.nameUrdu,
          item.desc,
          item.price,
          item.half ? 1 : 0,
          item.spicy ? 1 : 0,
          itemIndex
        );
      });
    });

    for (let n = 1; n <= TABLE_COUNT; n++) {
      const token = crypto.randomBytes(6).toString("hex");
      insertTable.run(n, token);
    }
  });

  seedAll();
  console.log(`Seeded ${CATEGORIES.length} categories and ${TABLE_COUNT} tables.`);
}

seed();
