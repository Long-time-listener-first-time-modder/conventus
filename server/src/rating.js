// SPDX-License-Identifier: MIT
// Elo rating + tiers - facade over the Rust core (rust-server/core/src/rating.rs).
import { native } from './addon.js';
export const TIERS = native.tiers();
export const RANKS = native.ranks();
export const tierFor = rating => TIERS.find(t => t.name === native.tierFor(rating).name);
export const rankFor = rating => RANKS[native.rankFor(rating).index];
export const expectedScore = (ra, rb) => native.expectedScore(ra, rb);
export const kFactor = g => native.kFactor(g);
export const rateMatch = (ra, rb, aWon, gamesA = 99, gamesB = 99) => native.rateMatch(ra, rb, !!aWon, gamesA, gamesB);
