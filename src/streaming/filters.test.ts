/** Unit tests for composable stream filters (issue #56). */

import { describe, expect, it } from "vitest";
import {
  accountFilter,
  allOf,
  anyOf,
  assetFilter,
  composeFilters,
  filtersFromConfig,
  idFilter,
  not,
} from "./filters.js";

const operation = {
  id: "op-1",
  asset: "USDC:GISSUER",
  from: "GSENDER",
  to: "GRECIPIENT",
};

describe("composable stream filters (issue #56)", () => {
  it("matches the README asset example", () => {
    const filter = assetFilter(["USDC:GISSUER"]);
    expect(filter.matches(operation)).toBe(true);
    expect(filter.matches({ ...operation, asset: "XLM" })).toBe(false);
    expect(filter.id).toContain("USDC:GISSUER");
  });

  it("builds filters from the README config shape", () => {
    const filters = filtersFromConfig({
      assets: ["USDC:GISSUER"],
      accounts: ["GRECIPIENT"],
    });
    expect(filters).toHaveLength(2);
    expect(composeFilters(filters).matches(operation)).toBe(true);
    expect(composeFilters(filters).matches({ ...operation, to: "OTHER" })).toBe(false);
  });

  it("composes with AND, OR and negation", () => {
    const asset = assetFilter(["USDC:GISSUER"]);
    const account = accountFilter(["GRECIPIENT"]);
    const otherAccount = accountFilter(["GUNRELATED"]);

    expect(allOf([asset, account]).matches(operation)).toBe(true);
    expect(allOf([asset, otherAccount]).matches(operation)).toBe(false);
    expect(anyOf([otherAccount, account]).matches(operation)).toBe(true);
    expect(not(asset).matches(operation)).toBe(false);
    expect(not(asset).matches({ ...operation, asset: "XLM" })).toBe(true);
    expect(allOf([]).matches(operation)).toBe(true);
    expect(anyOf([]).matches(operation)).toBe(false);
  });

  it("supports id filters and extensibility", () => {
    expect(idFilter(["op-1"]).matches(operation)).toBe(true);
    expect(idFilter(["op-2"]).matches(operation)).toBe(false);
    const custom = { id: "always", matches: () => true };
    expect(composeFilters([custom]).matches(operation)).toBe(true);
  });

  it("rejects invalid filter input clearly", () => {
    expect(() => assetFilter([])).toThrow();
    expect(() => assetFilter(["USDC"])).toThrow(/CODE:ISSUER/);
    expect(() => accountFilter([" "])).toThrow();
    expect(() => allOf([{} as never])).toThrow();
    expect(() => not({} as never)).toThrow();
    expect(() => filtersFromConfig("bad" as never)).toThrow();
  });
});
