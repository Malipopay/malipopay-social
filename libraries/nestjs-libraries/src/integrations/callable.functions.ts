/**
 * The only provider methods a caller may run by name through
 * POST /integrations/function. Everything else on a provider, its own helpers
 * and the inherited ones included, is internal and stays out of reach.
 *
 * Adding a screen that calls a new method? Add its name here. The test next to
 * this file fails when the frontend uses a name that is missing.
 */
const PROVIDER_FUNCTIONS = new Set([
  'boards',
  'channels',
  'companies',
  'company',
  'experiences',
  'groups',
  'label',
  'list',
  'organizations',
  'pages',
  'postTypes',
  'publications',
  'restrictions',
  'subreddits',
  'tags',
  'teams',
  'templates',
]);

/** The same, for POST /third-party/function/:id/:functionName. */
const THIRD_PARTY_FUNCTIONS = new Set([
  'avatars',
  'generateVoice',
  'listMedia',
  'voices',
]);

export const isCallableProviderFunction = (name: unknown) =>
  typeof name === 'string' && PROVIDER_FUNCTIONS.has(name);

export const isCallableThirdPartyFunction = (name: unknown) =>
  typeof name === 'string' && THIRD_PARTY_FUNCTIONS.has(name);
