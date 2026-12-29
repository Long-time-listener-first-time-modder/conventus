// SPDX-License-Identifier: MIT
// Ranked search filters - facade over the Rust core (rust-server/core/src/filters.rs).
import { native } from './addon.js';
export const DEFAULT_FILTERS = Object.freeze(native.defaultFilters());
export const normalizeFilters = raw => native.normalizeFilters(raw ?? null);
export const barsFor = (pingMs, stalls) => native.barsFor(pingMs, !!stalls);
export const staticPass = (a, b) => native.staticPass(a, b);
export const linkPass = (a, b, link) => native.linkPass(a, b, link);
export const pingLowerBound = (a, b) => native.pingLowerBound(a, b);
