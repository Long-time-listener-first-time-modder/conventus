// SPDX-License-Identifier: MIT
// Tournament hub constants - the logic lives in the Rust core (rust-server/core/src/hub/tourney.rs).
export const TN_CALL_MS = 120_000;
export const TN_RECONNECT_MS = 120_000;
export const ORGANIZER_OPTIONS = ['Manual seeding', 'Kick player', 'Edit result', 'Private / invite only', 'Custom rules',
  'Rated tournament', 'Multi-day tournament'];
export const ORGANIZER_LIVE = 4;   // the first four work (tournament roles)
export const tournamentMethods = {};
