import { guardedDispatcher } from './outbound.guard';

// For fetches of an address a caller chose. Takes no exceptions, and refuses
// internal addresses on every redirect too (see GHSA-f7jj-p389-4w45).
export const ssrfSafeDispatcher = guardedDispatcher();
