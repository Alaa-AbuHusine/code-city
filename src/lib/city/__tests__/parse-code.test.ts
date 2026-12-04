import { describe, expect, it } from "vitest";
import { analyzeFile, countLoc, resolveImports } from "../parse-code";
import type { SourceFile } from "../types";

const f = (path: string, content: string): SourceFile => ({ path, content });

describe("analyzeFile — JS/TS", () => {
  it("counts functions, classes and imports with Babel", () => {
    const m = analyzeFile(
      f(
        "src/a.tsx",
        `import React from "react";
import { b } from "./b";
import type { T } from "@/types";
export * from "./c";
const lazy = () => import("./d");
const x = require("./e");

export function A(props: { t: T }) { return <div>{[1, 2].map((n) => n * 2)}</div>; }
const helper = async (x: number) => x + 1;
class Store { get() { return 1; } #priv() {} }
const obj = { method() {}, arrow: () => 1 };
`,
      ),
    )!;
    expect(m.lang).toBe("ts");
    expect(m.approximate).toBe(false);
    expect(m.imports.sort()).toEqual(["./b", "./c", "./d", "./e", "@/types", "react"]);
    // A, lazy, helper, get, #priv, method, arrow  — the inline .map callback is not counted
    expect(m.functions).toBe(7);
    expect(m.classes).toBe(1);
  });

  it("survives syntax errors", () => {
    const m = analyzeFile(f("src/broken.ts", "import x from './x';\nfunction ok() {}\nconst = = ;\n"))!;
    expect(m.imports).toContain("./x");
    expect(m.functions).toBeGreaterThanOrEqual(1);
  });

  it("counts non-blank lines", () => {
    expect(countLoc("a\n\n  \nb\r\nc\n")).toBe(3);
  });
});

describe("analyzeFile — regex languages", () => {
  it("python", () => {
    const m = analyzeFile(
      f(
        "app/models/user.py",
        `"""
def not_a_function():
"""
import os, sys as system
from app.db import session
from . import utils, helpers as h
from ..core import config

class User:
    def save(self): pass
    async def load(self): pass

def top(): pass  # def fake()
`,
      ),
    )!;
    expect(m.approximate).toBe(true);
    expect(m.functions).toBe(3);
    expect(m.classes).toBe(1);
    expect(m.imports.sort()).toEqual(["..core", ".helpers", ".utils", "app.db", "os", "sys"]);
  });

  it("java", () => {
    const m = analyzeFile(
      f(
        "src/main/java/com/shop/OrderService.java",
        `package com.shop;
import com.shop.repo.OrderRepo;
import java.util.*;
// public void commented() {
public class OrderService {
  private final OrderRepo repo;
  public OrderService(OrderRepo repo) { this.repo = repo; }
  @Override
  public List<Order> findAll() throws IOException {
    if (x) { return null; }
    for (int i = 0; i < 3; i++) {}
    return repo.all();
  }
  private static <T> T id(T t) { return t; }
}
`,
      ),
    )!;
    expect(m.namespace).toBe("com.shop");
    expect(m.imports).toEqual(["com.shop.repo.OrderRepo", "java.util.*"]);
    expect(m.functions).toBe(3);
    expect(m.classes).toBe(1);
  });

  it("csharp", () => {
    const m = analyzeFile(
      f(
        "Shop/Services/Cart.cs",
        `using System;
using Shop.Models;
namespace Shop.Services
{
    public class Cart
    {
        public decimal Total() { return 0; }
        public async Task<bool> SaveAsync(int id) => true;
        private void Clear() { if (x) { } }
    }
}
`,
      ),
    )!;
    expect(m.namespace).toBe("Shop.Services");
    expect(m.imports).toEqual(["System", "Shop.Models"]);
    expect(m.functions).toBe(3);
  });
});

describe("resolveImports", () => {
  it("resolves relative, alias, index, .js→.ts and skips packages", () => {
    const files = [
      f("src/app.ts", `import "./lib"; import a from "@/util/a"; import "react"; import "./b.js"; import "./missing";`),
      f("src/lib/index.ts", ""),
      f("src/util/a.tsx", `import "../app";`),
      f("src/b.ts", ""),
    ];
    const edges = resolveImports(files.map((x) => analyzeFile(x)!));
    const pairs = edges.map((e) => `${e.from} -> ${e.to}`).sort();
    expect(pairs).toEqual([
      "src/app.ts -> src/b.ts",
      "src/app.ts -> src/lib/index.ts",
      "src/app.ts -> src/util/a.tsx",
      "src/util/a.tsx -> src/app.ts",
    ]);
  });

  it("resolves python and java", () => {
    const files = [
      f("pkg/app/main.py", "from app.db import x\nfrom . import utils\nimport app.models"),
      f("pkg/app/db.py", ""),
      f("pkg/app/utils.py", ""),
      f("pkg/app/models/__init__.py", ""),
      f("src/com/a/A.java", "package com.a;\nimport com.b.B;\nimport com.c.*;"),
      f("src/com/b/B.java", "package com.b;"),
      f("src/com/c/C1.java", "package com.c;"),
      f("src/com/c/C2.java", "package com.c;"),
    ];
    const pairs = resolveImports(files.map((x) => analyzeFile(x)!)).map((e) => `${e.from} -> ${e.to}`).sort();
    expect(pairs).toEqual([
      "pkg/app/main.py -> pkg/app/db.py",
      "pkg/app/main.py -> pkg/app/models/__init__.py",
      "pkg/app/main.py -> pkg/app/utils.py",
      "src/com/a/A.java -> src/com/b/B.java",
      "src/com/a/A.java -> src/com/c/C1.java",
      "src/com/a/A.java -> src/com/c/C2.java",
    ]);
  });
});
