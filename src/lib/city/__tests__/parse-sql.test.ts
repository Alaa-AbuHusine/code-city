import { describe, expect, it } from "vitest";
import { isForeignKeyIndexed, parseSql, resolveForeignKeys, splitStatements } from "../parse-sql";

describe("splitStatements", () => {
  it("ignores semicolons in strings, comments and $$ bodies", () => {
    const s = splitStatements(`
      -- a; comment
      CREATE TABLE a (x text DEFAULT 'a;b'); /* ; */
      CREATE FUNCTION f() RETURNS void AS $$ BEGIN; END; $$ LANGUAGE plpgsql;
      SELECT 1
    `);
    expect(s).toHaveLength(3);
    expect(s[0]).toContain("'a;b'");
  });
});

describe("parseSql", () => {
  it("parses PostgreSQL tables, inline and table-level constraints", () => {
    const { tables, warnings } = parseSql(`
      CREATE TABLE IF NOT EXISTS public.users (
        id bigserial PRIMARY KEY,
        email character varying(255) NOT NULL UNIQUE,
        price numeric(10, 2) DEFAULT 0 CHECK (price >= 0),
        created_at timestamp with time zone DEFAULT now()
      );
      CREATE TABLE orders (
        id int,
        user_id bigint NOT NULL,
        note text DEFAULT 'a, b',
        CONSTRAINT orders_pk PRIMARY KEY (id),
        CONSTRAINT orders_user_fk FOREIGN KEY (user_id) REFERENCES public.users (id) ON DELETE CASCADE
      );
      CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS orders_note_idx ON public.orders USING btree (note);
    `);
    expect(warnings).toEqual([]);
    const users = tables.find((t) => t.name === "users")!;
    expect(users.schema).toBe("public");
    expect(users.columns.map((c) => [c.name, c.type, c.nullable, c.primaryKey])).toEqual([
      ["id", "bigserial", false, true],
      ["email", "character varying(255)", false, false],
      ["price", "numeric(10, 2)", true, false],
      ["created_at", "timestamp with time zone", true, false],
    ]);
    expect(users.constraints).toBe(3); // PK, UNIQUE, CHECK

    const orders = tables.find((t) => t.name === "orders")!;
    expect(orders.columns).toHaveLength(3);
    expect(orders.primaryKey).toEqual(["id"]);
    expect(orders.columns[0].primaryKey).toBe(true);
    expect(orders.foreignKeys).toEqual([{ columns: ["user_id"], refSchema: "public", refTable: "users", refColumns: ["id"] }]);
    expect(orders.indexes).toBe(1);
  });

  it("parses MySQL backticks and inline KEY definitions", () => {
    const { tables } = parseSql(`
      CREATE TABLE \`shop\`.\`items\` (
        \`id\` INT NOT NULL AUTO_INCREMENT,
        \`cart_id\` INT NOT NULL,
        \`name\` VARCHAR(100) CHARACTER SET utf8mb4 NOT NULL,
        PRIMARY KEY (\`id\`),
        KEY \`cart_idx\` (\`cart_id\`),
        CONSTRAINT \`fk_cart\` FOREIGN KEY (\`cart_id\`) REFERENCES \`carts\` (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `);
    const t = tables[0];
    expect(t.schema).toBe("shop");
    expect(t.columns.map((c) => c.type)).toEqual(["INT", "INT", "VARCHAR(100)"]);
    expect(t.indexes).toBe(1);
    expect(isForeignKeyIndexed(t, t.foreignKeys[0])).toBe(true);
  });

  it("parses SQL Server brackets and GO separators", () => {
    const { tables } = parseSql(`
      CREATE TABLE [dbo].[Customers] (
        [Id] INT IDENTITY(1,1) NOT NULL,
        [Name] NVARCHAR(200) NULL,
        CONSTRAINT [PK_Customers] PRIMARY KEY CLUSTERED ([Id] ASC)
      )
      GO
      CREATE NONCLUSTERED INDEX [IX_Name] ON [dbo].[Customers] ([Name])
      GO
    `);
    expect(tables[0].schema).toBe("dbo");
    expect(tables[0].columns.map((c) => [c.name, c.type])).toEqual([["Id", "INT"], ["Name", "NVARCHAR(200)"]]);
    expect(tables[0].primaryKey).toEqual(["Id"]);
    expect(tables[0].indexes).toBe(1);
  });

  it("applies pg_dump style ALTER TABLE constraints", () => {
    const { tables } = parseSql(`
      CREATE TABLE public.a (id integer NOT NULL, b_id integer);
      CREATE TABLE public.b (id integer NOT NULL);
      ALTER TABLE ONLY public.a ADD CONSTRAINT a_pkey PRIMARY KEY (id);
      ALTER TABLE ONLY public.b ADD CONSTRAINT b_pkey PRIMARY KEY (id);
      ALTER TABLE ONLY public.a ADD CONSTRAINT a_b_fk FOREIGN KEY (b_id) REFERENCES public.b(id);
      ALTER TABLE public.a ADD COLUMN extra text;
      ALTER TABLE ONLY public.a OWNER TO postgres;
    `);
    const a = tables.find((t) => t.name === "a")!;
    expect(a.primaryKey).toEqual(["id"]);
    expect(a.columns.map((c) => c.name)).toEqual(["id", "b_id", "extra"]);
    expect(a.foreignKeys).toHaveLength(1);
    expect(isForeignKeyIndexed(a, a.foreignKeys[0])).toBe(false);
    expect(resolveForeignKeys(tables)).toEqual([{ from: "public.a", to: "public.b", kind: "fk" }]);
  });

  it("resolves unqualified FK targets and drops self references", () => {
    const { tables } = parseSql(`
      CREATE TABLE s1.parent (id int PRIMARY KEY);
      CREATE TABLE s2.child (id int PRIMARY KEY, p int REFERENCES parent(id), up int REFERENCES s2.child(id));
    `);
    expect(resolveForeignKeys(tables)).toEqual([{ from: "s2.child", to: "s1.parent", kind: "fk" }]);
  });

  it("ignores stray prose before a statement (text pasted from a PDF report)", () => {
    const { tables } = parseSql(`
      DROP TABLE cells CASCADE CONSTRAINTS PURGE;
      5.2 Table creation (DDL)
      Parent tables are created first.
      -- 1. CELLS
      CREATE TABLE cells (cell_id NUMBER(4) PRIMARY KEY, block_code CHAR(1) NOT NULL);
      CREATE TABLE prisoners (prisoner_id NUMBER(6) PRIMARY KEY, cell_id NUMBER(4),
        CONSTRAINT fk_prisoner_cell FOREIGN KEY (cell_id) REFERENCES cells(cell_id));
    `);
    expect(tables.map((t) => t.name)).toEqual(["cells", "prisoners"]);
    expect(resolveForeignKeys(tables)).toEqual([{ from: "public.prisoners", to: "public.cells", kind: "fk" }]);
  });
});
