// Built-in demo: a fictional online-store project ("souq") plus its schema.
// Opens instantly on first visit, no network needed.

import { buildCodeCity, buildSchemaCity } from "./build-city";
import type { CityModel, FileMetrics } from "./types";

// path | loc | functions | classes | churn | imports (comma-separated, "@/" = src/)
const DEMO_FILES = `
src/main.tsx|24|1|0|2|@/app/App,@/app/providers
src/app/App.tsx|88|3|0|9|@/app/router,@/app/providers,@/components/layout/Shell
src/app/router.tsx|142|4|0|14|@/pages/Home,@/pages/Product,@/pages/Cart,@/pages/Checkout,@/pages/Orders,@/pages/Admin,@/pages/Login
src/app/providers.tsx|61|3|0|4|@/lib/auth/session,@/lib/api/client,@/store/cart
src/pages/Home.tsx|176|6|0|7|@/components/product/ProductGrid,@/components/ui/Hero,@/lib/api/products
src/pages/Product.tsx|244|9|0|11|@/components/product/Gallery,@/components/product/Reviews,@/lib/api/products,@/store/cart
src/pages/Cart.tsx|198|8|0|16|@/store/cart,@/components/cart/CartLine,@/lib/pricing
src/pages/Checkout.tsx|1180|47|2|38|@/store/cart,@/lib/pricing,@/lib/api/orders,@/lib/api/payments,@/lib/validation,@/components/ui/Form,@/components/ui/Modal,@/lib/auth/session,@/lib/analytics
src/pages/Orders.tsx|231|7|0|5|@/lib/api/orders,@/components/ui/Table
src/pages/Login.tsx|134|5|0|3|@/lib/auth/session,@/components/ui/Form
src/pages/Admin.tsx|612|22|1|19|@/lib/api/products,@/lib/api/orders,@/components/ui/Table,@/components/ui/Modal,@/lib/auth/permissions
src/components/layout/Shell.tsx|97|3|0|4|@/components/layout/Header,@/components/layout/Footer
src/components/layout/Header.tsx|156|6|0|8|@/store/cart,@/lib/auth/session,@/components/ui/Button
src/components/layout/Footer.tsx|48|1|0|1|
src/components/product/ProductGrid.tsx|121|4|0|4|@/components/product/ProductCard
src/components/product/ProductCard.tsx|89|3|0|6|@/components/ui/Button,@/lib/pricing,@/store/cart
src/components/product/Gallery.tsx|143|6|0|3|
src/components/product/Reviews.tsx|205|8|0|5|@/lib/api/products,@/components/ui/Form
src/components/cart/CartLine.tsx|102|4|0|7|@/store/cart,@/lib/pricing,@/components/ui/Button
src/components/ui/Button.tsx|54|2|0|2|
src/components/ui/Form.tsx|318|14|0|9|@/lib/validation
src/components/ui/Modal.tsx|112|5|0|3|
src/components/ui/Table.tsx|267|11|0|6|
src/components/ui/Hero.tsx|72|2|0|2|
src/store/cart.ts|386|21|0|27|@/lib/pricing,@/lib/api/client,@/lib/storage
src/lib/pricing.ts|462|24|0|31|@/lib/currency
src/lib/currency.ts|88|5|0|2|
src/lib/validation.ts|244|18|0|6|
src/lib/storage.ts|67|5|0|1|
src/lib/analytics.ts|133|9|1|4|@/lib/api/client
src/lib/api/client.ts|298|15|1|12|@/lib/auth/session
src/lib/api/products.ts|176|11|0|8|@/lib/api/client
src/lib/api/orders.ts|212|12|0|10|@/lib/api/client,@/lib/pricing
src/lib/api/payments.ts|341|16|1|14|@/lib/api/client,@/lib/currency
src/lib/auth/session.ts|274|14|1|13|@/lib/storage,@/lib/api/client
src/lib/auth/permissions.ts|96|6|0|2|@/lib/auth/session
server/index.ts|81|3|0|3|./routes/products,./routes/orders,./routes/payments,./routes/auth,./db
server/db.ts|119|6|1|4|
server/routes/products.ts|188|9|0|6|../db,../middleware/auth
server/routes/orders.ts|734|29|0|22|../db,../middleware/auth,../services/inventory,../services/mailer
server/routes/payments.ts|402|17|0|17|../db,../middleware/auth,../services/gateway
server/routes/auth.ts|226|10|0|5|../db,../services/mailer
server/middleware/auth.ts|91|4|0|3|../db
server/services/inventory.ts|263|13|1|9|../db
server/services/mailer.ts|142|7|1|2|
server/services/gateway.ts|318|14|2|11|
`;

export const DEMO_SCHEMA_SQL = `
CREATE SCHEMA shop;
CREATE SCHEMA auth;

CREATE TABLE auth.users (
  id BIGSERIAL PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name VARCHAR(120),
  phone VARCHAR(30),
  locale VARCHAR(10) DEFAULT 'ar',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE auth.sessions (
  id UUID PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES auth.users(id),
  expires_at TIMESTAMPTZ NOT NULL,
  user_agent TEXT
);

CREATE TABLE auth.roles (
  id SERIAL PRIMARY KEY,
  name VARCHAR(50) NOT NULL UNIQUE
);

CREATE TABLE auth.user_roles (
  user_id BIGINT NOT NULL REFERENCES auth.users(id),
  role_id INT NOT NULL REFERENCES auth.roles(id),
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE shop.categories (
  id SERIAL PRIMARY KEY,
  parent_id INT REFERENCES shop.categories(id),
  name_ar VARCHAR(120) NOT NULL,
  name_en VARCHAR(120),
  slug VARCHAR(140) NOT NULL UNIQUE
);

CREATE TABLE shop.products (
  id BIGSERIAL PRIMARY KEY,
  category_id INT NOT NULL REFERENCES shop.categories(id),
  sku VARCHAR(64) NOT NULL UNIQUE,
  name_ar VARCHAR(200) NOT NULL,
  name_en VARCHAR(200),
  description_ar TEXT,
  description_en TEXT,
  price NUMERIC(12, 2) NOT NULL CHECK (price >= 0),
  sale_price NUMERIC(12, 2),
  currency CHAR(3) NOT NULL DEFAULT 'JOD',
  stock INT NOT NULL DEFAULT 0,
  weight_grams INT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ
);
CREATE INDEX products_category_idx ON shop.products (category_id);

CREATE TABLE shop.product_images (
  id BIGSERIAL PRIMARY KEY,
  product_id BIGINT NOT NULL REFERENCES shop.products(id),
  url TEXT NOT NULL,
  position SMALLINT NOT NULL DEFAULT 0
);

CREATE TABLE shop.reviews (
  id BIGSERIAL PRIMARY KEY,
  product_id BIGINT NOT NULL REFERENCES shop.products(id),
  user_id BIGINT NOT NULL REFERENCES auth.users(id),
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX reviews_product_idx ON shop.reviews (product_id);

CREATE TABLE shop.addresses (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES auth.users(id),
  city VARCHAR(80) NOT NULL,
  street TEXT NOT NULL,
  building VARCHAR(40),
  notes TEXT
);

CREATE TABLE shop.orders (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES auth.users(id),
  address_id BIGINT REFERENCES shop.addresses(id),
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  subtotal NUMERIC(12, 2) NOT NULL,
  shipping NUMERIC(12, 2) NOT NULL DEFAULT 0,
  discount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  tax NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total NUMERIC(12, 2) NOT NULL,
  currency CHAR(3) NOT NULL,
  coupon_code VARCHAR(40),
  payment_method VARCHAR(20),
  payment_status VARCHAR(20),
  gateway_ref VARCHAR(120),
  shipped_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  cancel_reason TEXT,
  invoice_number VARCHAR(40),
  invoice_pdf_url TEXT,
  customer_note TEXT,
  admin_note TEXT,
  utm_source VARCHAR(60),
  utm_campaign VARCHAR(60),
  ip_address INET,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ,
  legacy_id INT,
  legacy_payload JSONB,
  CHECK (total >= 0)
);
CREATE INDEX orders_user_idx ON shop.orders (user_id);
CREATE INDEX orders_status_idx ON shop.orders (status);

CREATE TABLE shop.order_items (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES shop.orders(id),
  product_id BIGINT NOT NULL REFERENCES shop.products(id),
  quantity INT NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12, 2) NOT NULL
);
CREATE INDEX order_items_order_idx ON shop.order_items (order_id);

CREATE TABLE shop.payments (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES shop.orders(id),
  amount NUMERIC(12, 2) NOT NULL,
  gateway VARCHAR(30) NOT NULL,
  status VARCHAR(20) NOT NULL,
  raw_response JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE shop.coupons (
  code VARCHAR(40),
  percent_off SMALLINT,
  expires_at TIMESTAMPTZ
);
`;

function demoMetrics(): { metrics: FileMetrics[]; churn: Record<string, number> } {
  const metrics: FileMetrics[] = [];
  const churn: Record<string, number> = {};
  for (const row of DEMO_FILES.trim().split("\n")) {
    const [path, loc, fns, classes, ch, imports] = row.split("|");
    metrics.push({
      path,
      lang: "ts",
      loc: +loc,
      functions: +fns,
      classes: +classes,
      imports: imports ? imports.split(",") : [],
      approximate: false,
    });
    churn[path] = +ch;
  }
  return { metrics, churn };
}

export function demoCodeCity(): CityModel {
  const { metrics, churn } = demoMetrics();
  return buildCodeCity({ name: "souq (مشروع تجريبي)", metrics, churn });
}

export function demoSchemaCity(): CityModel {
  return buildSchemaCity("souq schema (تجريبي)", DEMO_SCHEMA_SQL).city;
}
