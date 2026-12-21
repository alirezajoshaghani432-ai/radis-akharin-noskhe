-- Radis - Database Schema (Phase 6)
-- SQLite for development, mirrors MySQL 8 production structure

PRAGMA foreign_keys = ON;

-- Users (admin + customers)
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  role TEXT NOT NULL DEFAULT 'customer', -- 'admin' | 'customer'
  company TEXT,
  address TEXT,
  city TEXT,
  postal_code TEXT,
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'blocked'
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Categories
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  description TEXT,
  icon TEXT,
  image TEXT,
  parent_id INTEGER,
  sort_order INTEGER DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_linkable INTEGER NOT NULL DEFAULT 1,
  show_in_menu INTEGER NOT NULL DEFAULT 1,
  seo_title TEXT,
  seo_description TEXT,
  seo_keywords TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (parent_id) REFERENCES categories(id)
);

-- Brands
CREATE TABLE IF NOT EXISTS brands (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  logo TEXT,
  description TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Products
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  sku TEXT UNIQUE,
  category_id INTEGER,
  brand_id INTEGER,
  description TEXT,
  short_description TEXT,
  price INTEGER NOT NULL DEFAULT 0,
  discount_price INTEGER,
  stock INTEGER NOT NULL DEFAULT 0,
  image TEXT,
  gallery TEXT, -- JSON array
  specs TEXT,   -- JSON
  seo_title TEXT,
  seo_description TEXT,
  seo_keywords TEXT,
  sort_order INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'inactive'
  featured INTEGER DEFAULT 0,
  views INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (category_id) REFERENCES categories(id),
  FOREIGN KEY (brand_id) REFERENCES brands(id)
);

-- Orders
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_number TEXT UNIQUE NOT NULL,
  user_id INTEGER,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT,
  shipping_address TEXT NOT NULL,
  shipping_city TEXT,
  shipping_postal TEXT,
  notes TEXT,
  subtotal INTEGER NOT NULL,
  shipping_cost INTEGER DEFAULT 0,
  total INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | confirmed | shipping | delivered | cancelled
  torob_clid TEXT,
  payment_status TEXT DEFAULT 'unpaid', -- unpaid | paid
  payment_method TEXT DEFAULT 'cod',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Order Items
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  product_id INTEGER,
  product_name TEXT NOT NULL,
  product_sku TEXT,
  unit_price INTEGER NOT NULL,
  quantity INTEGER NOT NULL,
  total INTEGER NOT NULL,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id)
);

-- Tickets
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_number TEXT UNIQUE NOT NULL,
  user_id INTEGER,
  guest_name TEXT,
  guest_email TEXT,
  guest_phone TEXT,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  priority TEXT DEFAULT 'normal', -- low | normal | high
  status TEXT NOT NULL DEFAULT 'open', -- open | answered | closed
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Ticket Replies
CREATE TABLE IF NOT EXISTS ticket_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL,
  user_id INTEGER,
  is_admin INTEGER DEFAULT 0,
  author_name TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Blog Posts
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  excerpt TEXT,
  content TEXT NOT NULL,
  cover_image TEXT,
  author_id INTEGER,
  category TEXT,
  tags TEXT,
  status TEXT NOT NULL DEFAULT 'published', -- draft | published
  views INTEGER DEFAULT 0,
  seo_title TEXT,
  seo_description TEXT,
  seo_keywords TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (author_id) REFERENCES users(id)
);

-- Comments on blog posts
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  user_id INTEGER,
  author_name TEXT NOT NULL,
  author_email TEXT,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Newsletter
CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  status TEXT DEFAULT 'active', -- active | unsubscribed
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Contact Messages
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  subject TEXT,
  body TEXT NOT NULL,
  status TEXT DEFAULT 'unread', -- unread | read
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Settings (key-value)
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Activity Log
CREATE TABLE IF NOT EXISTS activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  user_name TEXT,
  action TEXT NOT NULL,        -- login, logout, create, update, delete, approve, reject, etc.
  entity_type TEXT,            -- product, order, user, post, comment, ticket, settings
  entity_id INTEGER,
  details TEXT,                -- optional JSON
  ip_address TEXT,
  user_agent TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_brand ON products(brand_id);
CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets(user_id);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
CREATE INDEX IF NOT EXISTS idx_comments_status ON comments(status);
CREATE INDEX IF NOT EXISTS idx_activity_user ON activity_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_activity_entity ON activity_logs(entity_type, entity_id);

-- Phase 8.7 additional indexes for query performance
CREATE INDEX IF NOT EXISTS idx_products_slug ON products(slug);
CREATE INDEX IF NOT EXISTS idx_products_featured ON products(featured);
CREATE INDEX IF NOT EXISTS idx_orders_order_number ON orders(order_number);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_posts_status ON posts(status);
CREATE INDEX IF NOT EXISTS idx_posts_slug ON posts(slug);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_tickets_number ON tickets(ticket_number);
CREATE INDEX IF NOT EXISTS idx_messages_status ON messages(status);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_logs(created_at);

-- =========================================================
-- Site Content Wiring (PROMPT #2) — admin-editable hardcoded content
-- =========================================================

-- Generic "blocks" table: page + section + ordered items.
-- Each item has icon + title + description + optional link/href.
-- Used for: home_features (4 feature cards), home_hero_cats, about_values, footer_links, etc.
CREATE TABLE IF NOT EXISTS site_blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page TEXT NOT NULL,             -- 'home' | 'about' | 'footer' | 'contact'
  section TEXT NOT NULL,          -- 'features' | 'hero_categories' | 'values' | 'quick_links' | 'why_us'
  icon TEXT,                      -- e.g. 'fa-shipping-fast' (FA class name)
  image TEXT,                     -- optional image URL (hero slides / image banners)
  title TEXT NOT NULL,
  description TEXT,
  href TEXT,                      -- optional link target
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_site_blocks_page_section ON site_blocks(page, section, is_active, sort_order);

-- Page-level rich content: one HTML body per (page, section).
-- Used for: about_intro, about_mission, privacy_html, terms_html, etc.
CREATE TABLE IF NOT EXISTS site_pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page TEXT NOT NULL,             -- 'home' | 'about' | 'privacy' | 'terms' | 'contact'
  section TEXT NOT NULL,          -- 'hero' | 'intro' | 'mission' | 'body'
  title TEXT,
  subtitle TEXT,
  body TEXT,                      -- HTML allowed
  seo_title TEXT,
  seo_description TEXT,
  seo_keywords TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(page, section)
);
CREATE INDEX IF NOT EXISTS idx_site_pages_page ON site_pages(page, is_active);

-- =========================================================
-- Phone OTP login (demo/test mode — no real SMS gateway configured yet)
-- =========================================================
CREATE TABLE IF NOT EXISTS otp_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL,
  code TEXT NOT NULL,
  is_used INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at DATETIME NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_codes(phone, is_used, expires_at);


-- Persistent DB-backed image storage (survives Docker container rebuilds & root-owned bind-mounts)
CREATE TABLE IF NOT EXISTS uploaded_files (
  fname TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  data BLOB NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- =====================================================================
-- MP-ADMIN (2026-12-12): additive tables for the multi-purpose admin
-- =====================================================================
CREATE TABLE IF NOT EXISTS discount_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL DEFAULT 'percent',        -- percent | fixed
  value REAL NOT NULL DEFAULT 0,
  min_subtotal REAL NOT NULL DEFAULT 0,
  max_uses INTEGER NOT NULL DEFAULT 0,         -- 0 = unlimited
  used_count INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT,
  ends_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  description TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS banners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  href TEXT,
  image_desktop TEXT,
  image_mobile TEXT,                            -- fallback: image_desktop
  alt TEXT,
  position TEXT NOT NULL DEFAULT 'home_top',    -- home_top | home_mid | home_bottom | sidebar
  priority INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT,
  ends_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  new_tab INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS stock_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  phone TEXT NOT NULL,
  notified INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (product_id, phone)
);

-- =====================================================================
--  V4 (2026-12-12): orders high-volume / warehouse / CRM / finance /
--  roles / tasks / jobs / torob-logs. Runtime migration in
--  dist/db/migrations-v4.js keeps older DBs compatible (additive only).
-- =====================================================================
CREATE TABLE IF NOT EXISTS order_status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  from_status TEXT, to_status TEXT NOT NULL,
  note TEXT, user_name TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS order_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  note TEXT NOT NULL, user_name TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  delta INTEGER NOT NULL, stock_after INTEGER,
  reason TEXT NOT NULL, ref_type TEXT, ref_id INTEGER,
  user_name TEXT, note TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS customer_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER, phone TEXT,
  note TEXT NOT NULL, user_name TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'operational',
  title TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0,
  note TEXT, spent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS refunds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  amount REAL NOT NULL DEFAULT 0, reason TEXT,
  status TEXT NOT NULL DEFAULT 'requested',
  requested_by TEXT, handled_by TEXT, note TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, description TEXT,
  assigned_to TEXT, assigned_by TEXT,
  priority TEXT DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'open',
  due_at DATETIME, done_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT,
  entity_type TEXT, entity_id INTEGER,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL, payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  result TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  started_at DATETIME, finished_at DATETIME
);
CREATE TABLE IF NOT EXISTS admin_roles (
  role_key TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  sections TEXT NOT NULL DEFAULT '',
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS torob_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mode TEXT, slug TEXT, status INTEGER,
  ua TEXT, error TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- SMS Campaigns (2026-12-20): additive, IF NOT EXISTS
CREATE TABLE IF NOT EXISTS sms_campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'marketing',        -- marketing (تبلیغاتی) | service (خدماتی/تراکنشی)
  body TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT '{}',           -- JSON: {groups[], filters{}, manual_phones}
  product_id INTEGER,
  discount_code TEXT,
  status TEXT NOT NULL DEFAULT 'draft',          -- draft|scheduled|sending|paused|completed|cancelled|failed
  send_mode TEXT NOT NULL DEFAULT 'now',         -- now | scheduled
  scheduled_at DATETIME,
  sender TEXT,
  total_recipients INTEGER NOT NULL DEFAULT 0,
  sent_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  sms_parts_total INTEGER NOT NULL DEFAULT 0,
  est_cost INTEGER NOT NULL DEFAULT 0,
  final_cost INTEGER NOT NULL DEFAULT 0,
  groups_label TEXT DEFAULT '',
  excluded_info TEXT DEFAULT '',                 -- JSON آمار حذف‌شده‌ها هنگام تأیید
  confirm_count INTEGER,
  pause_until DATETIME,                          -- back-off بعد از خطای نرخ/شبکه سرویس‌دهنده
  retries INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_by INTEGER,
  created_by_name TEXT,
  confirmed_at DATETIME,
  started_at DATETIME,
  finished_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sms_campaign_recipients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL,
  user_id INTEGER,
  phone TEXT NOT NULL,
  name TEXT DEFAULT '',
  city TEXT DEFAULT '',
  filled_text TEXT DEFAULT '',                   -- متن نهایی با متغیرهای همان مخاطب
  sms_parts INTEGER NOT NULL DEFAULT 1,
  est_cost INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',        -- pending|sent|failed|skipped|invalid|opted_out
  detail TEXT DEFAULT '',                        -- پاسخ واقعی سرویس‌دهنده / علت خطا
  sent_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (campaign_id, phone)
);
CREATE TABLE IF NOT EXISTS sms_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'marketing',
  body TEXT NOT NULL,
  is_seed INTEGER NOT NULL DEFAULT 0,            -- 1 = قالب پیش‌فرض سیستم
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sms_contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL UNIQUE,
  name TEXT DEFAULT '',
  tag TEXT DEFAULT '',                           -- دسته‌بندی آزاد مخاطب
  marketing_optin INTEGER NOT NULL DEFAULT 0,    -- رضایت دریافت پیامک تبلیغاتی
  optout_at DATETIME,                            -- زمان ثبت درخواست لغو دریافت
  source TEXT NOT NULL DEFAULT 'manual',         -- manual|import|user
  user_id INTEGER,
  note TEXT DEFAULT '',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
