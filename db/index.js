const path = require("path");
const fs = require("fs");
const Database = require("better-sqlite3");

const DB_PATH = path.join(__dirname, "restaurant.db");
const SCHEMA_PATH = path.join(__dirname, "schema.sql");

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");

// Apply schema every boot - CREATE TABLE IF NOT EXISTS makes this safe to re-run
const schema = fs.readFileSync(SCHEMA_PATH, "utf8");
db.exec(schema);

// Lightweight migration: add columns introduced after the initial CREATE TABLE
// (CREATE TABLE IF NOT EXISTS won't retrofit columns onto an existing table).
const menuItemColumns = db.prepare("PRAGMA table_info(menu_items)").all().map((c) => c.name);
if (!menuItemColumns.includes("image_path")) {
  db.exec("ALTER TABLE menu_items ADD COLUMN image_path TEXT");
  console.log("Migrated: added image_path column to menu_items");
}

module.exports = db;
