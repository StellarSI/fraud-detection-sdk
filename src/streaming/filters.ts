/**
 * Composable stream filters (issue #56).
 *
 * The README's streaming example filters by assets (`README.md:65`). This
 * module makes filtering extensible: each filter is a small object with an
 * id and a `matches(operation)` predicate, and filters compose with `all`
 * (AND), `any` (OR) and `not` (negation).
 *
 * Filtering happens before scoring (issue #55), so composed filters can be
 * evaluated cheaply on raw operations. Invalid filter input is rejected at
 * construction with a clear `ValidationError`.
 */

import { ValidationError } from "../errors.js";

/** Minimal operation shape needed by the built-in filters. */
export interface FilterableOperation {
  readonly asset?: string;
  readonly from?: string;
  readonly to?: string;
  readonly id?: string;
}

/** A composable stream filter. */
export interface StreamFilter {
  /** Stable id used in error messages and composition. */
  readonly id: string;
  /** Returns true when the operation should be scored. */
  matches(operation: FilterableOperation): boolean;
}

function nonEmptyString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ValidationError(`${label} must be a non-empty string`);
  }
  return value.trim();
}

function assetList(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ValidationError(`${label} must be a non-empty array of canonical asset ids`);
  }
  return value.map((entry, index) => {
    const asset = nonEmptyString(entry, `${label}[${index}]`);
    if (asset !== "XLM" && asset.split(":").length !== 2) {
      throw new ValidationError(
        `${label}[${index}] must be XLM or a CODE:ISSUER asset id, got ${asset}`
      );
    }
    return asset;
  });
}

function accountList(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ValidationError(`${label} must be a non-empty array of account ids`);
  }
  return value.map((entry, index) => nonEmptyString(entry, `${label}[${index}]`));
}

/** Matches canonical asset ids from the README example. */
export function assetFilter(assets: readonly string[]): StreamFilter {
  const allowed = assetList(assets, "assets");
  return {
    id: `assets:${allowed.join(",")}`,
    matches: (operation) =>
      typeof operation.asset === "string" && allowed.includes(operation.asset),
  };
}

/** Matches operations involving any of the allowed accounts. */
export function accountFilter(accounts: readonly string[]): StreamFilter {
  const allowed = accountList(accounts, "accounts");
  return {
    id: `accounts:${allowed.join(",")}`,
    matches: (operation) =>
      [operation.from, operation.to].some(
        (party): party is string => typeof party === "string" && allowed.includes(party)
      ),
  };
}

/** Filter by operation id — useful for replaying a known set. */
export function idFilter(ids: readonly string[]): StreamFilter {
  const allowed = accountList(ids, "ids");
  return {
    id: `ids:${allowed.join(",")}`,
    matches: (operation) =>
      typeof operation.id === "string" && allowed.includes(operation.id),
  };
}

/** Composes filters with AND. Empty input matches everything. */
export function allOf(filters: readonly StreamFilter[]): StreamFilter {
  const parts = validateFilters(filters, "allOf");
  return {
    id: `all(${parts.map((filter) => filter.id).join(" & ")})`,
    matches: (operation) => parts.every((filter) => filter.matches(operation)),
  };
}

/** Composes filters with OR. Empty input matches nothing. */
export function anyOf(filters: readonly StreamFilter[]): StreamFilter {
  const parts = validateFilters(filters, "anyOf");
  return {
    id: `any(${parts.map((filter) => filter.id).join(" | ")})`,
    matches: (operation) => parts.some((filter) => filter.matches(operation)),
  };
}

/** Negates a filter. */
export function not(filter: StreamFilter): StreamFilter {
  if (!filter || typeof filter.matches !== "function") {
    throw new ValidationError("not() requires a StreamFilter");
  }
  return {
    id: `not(${filter.id})`,
    matches: (operation) => !filter.matches(operation),
  };
}

function validateFilters(filters: unknown, label: string): StreamFilter[] {
  if (!Array.isArray(filters)) {
    throw new ValidationError(`${label} requires an array of filters`);
  }
  return filters.map((filter, index) => {
    if (!filter || typeof filter.matches !== "function" || typeof filter.id !== "string") {
      throw new ValidationError(`${label}[${index}] must be a StreamFilter`);
    }
    return filter as StreamFilter;
  });
}

/**
 * Builds the README-style filter shape from composable filters, returning
 * a single predicate that can be used before scoring.
 */
export function composeFilters(filters: readonly StreamFilter[]): StreamFilter {
  return allOf(filters);
}

/** Validates a raw filter object (`{ assets, accounts }`) into filters. */
export function filtersFromConfig(config: {
  readonly assets?: readonly string[];
  readonly accounts?: readonly string[];
}): StreamFilter[] {
  if (!config || typeof config !== "object") {
    throw new ValidationError("filter config must be an object");
  }
  const result: StreamFilter[] = [];
  if (config.assets !== undefined) result.push(assetFilter(config.assets));
  if (config.accounts !== undefined) result.push(accountFilter(config.accounts));
  return result;
}

export default composeFilters;
